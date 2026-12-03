const API_BASE = '/api/v1';
const SESSION_KEY = 'pulsepass.session';

export type Role = 'CLIENT' | 'ORGANIZER' | 'OPERATOR' | 'ADMIN';

export interface AuthUser {
  id: string;
  email: string;
  nome: string;
  role: Role;
}

export interface LoginResult {
  accessToken: string;
  expiresIn: number;
  sessionId: string;
  user: AuthUser;
}

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// O access token fica só em memória; o id de sessão (o refresh token real está no Redis do backend) sobrevive ao recarregamento.
let accessToken: string | null = null;
let currentUser: AuthUser | null = null;
let refreshing: Promise<boolean> | null = null;
const authListeners = new Set<(user: AuthUser | null) => void>();

function storedSession(): { sessionId: string; user: AuthUser } | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function applyLogin(result: LoginResult): AuthUser {
  accessToken = result.accessToken;
  currentUser = result.user;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ sessionId: result.sessionId, user: result.user }));
  } catch {
    // Sem localStorage o login vale só até recarregar a página.
  }
  authListeners.forEach((l) => l(currentUser));
  return result.user;
}

function clearSession(): void {
  accessToken = null;
  currentUser = null;
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
  authListeners.forEach((l) => l(null));
}

async function refreshAccessToken(): Promise<boolean> {
  const session = storedSession();
  if (!session) return false;
  if (!refreshing) {
    refreshing = fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.sessionId }),
    })
      .then(async (res) => {
        if (!res.ok) {
          clearSession();
          return false;
        }
        applyLogin(await res.json());
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return await refreshing;
}

interface RequestOptions {
  body?: unknown;
  idempotencyKey?: string;
  auth?: boolean;
}

async function request<T>(method: string, path: string, options: RequestOptions = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, 'SEM_CONEXAO', 'Não foi possível falar com o servidor. Verifique sua conexão.');
  }

  if (res.status === 401 && !retried && options.auth !== false && (await refreshAccessToken())) {
    return await request<T>(method, path, options, true);
  }
  if (res.status === 204) return undefined as T;

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, body.code || 'ERRO', body.error || `Erro ${res.status}`);
  }
  return body as T;
}

const get = <T>(path: string) => request<T>('GET', path);
const post = <T>(path: string, body?: unknown, idempotencyKey?: string) => request<T>('POST', path, { body: body ?? {}, idempotencyKey });
const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, { body });
const data = async <T>(promise: Promise<{ data: T }>) => (await promise).data;

export const auth = {
  get user() {
    return currentUser;
  },
  get token() {
    return accessToken;
  },
  onChange(listener: (user: AuthUser | null) => void) {
    authListeners.add(listener);
    return () => authListeners.delete(listener);
  },
  /** Restaura a sessão salva trocando o id de sessão por um novo access token. */
  async restore(): Promise<AuthUser | null> {
    if (!storedSession()) return null;
    return (await refreshAccessToken()) ? currentUser : null;
  },
  async login(email: string, password: string) {
    return applyLogin(await request<LoginResult>('POST', '/auth/login', { body: { email, password }, auth: false }));
  },
  async register(nome: string, email: string, senha: string) {
    return applyLogin(await request<LoginResult>('POST', '/auth/register', { body: { nome, email, senha }, auth: false }));
  },
  async logout() {
    const session = storedSession();
    try {
      if (session && accessToken) await post('/auth/logout', { sessionId: session.sessionId });
    } finally {
      clearSession();
    }
  },
};

export const api = {
  events: () => data<any[]>(get('/catalog/events')),
  event: (id: string) => data<any>(get(`/catalog/events/${id}`)),
  seats: (sessionId: string) => data<any[]>(get(`/catalog/sessions/${sessionId}/seats`)),
  reserveSeat: (seatId: string) => post<{ seatId: string; heldUntil: string }>('/seats/reserve', { seatId }),
  releaseSeat: (seatId: string) => post('/seats/release', { seatId }),

  checkout: (seatIds: string[], idempotencyKey: string) => post<any>('/orders/checkout', { seatIds }, idempotencyKey),
  pay: (orderId: string, metodoPagamento: 'PIX' | 'CARTAO_CREDITO', cartaoFinal: string | undefined, idempotencyKey: string) =>
    post<any>(`/orders/${orderId}/pay`, { metodoPagamento, cartaoFinal }, idempotencyKey),
  cancelOrder: (orderId: string) => post<any>(`/orders/${orderId}/cancel`),
  orders: () => data<any[]>(get('/orders')),
  order: (id: string) => data<any>(get(`/orders/${id}`)),

  tickets: () => data<any[]>(get('/tickets')),
  ticket: (id: string) => data<any>(get(`/tickets/${id}`)),
  checkin: (qrCode: string, dispositivoId: string) => post<any>('/tickets/checkin', { qrCode, dispositivoId }),
  async downloadTicketPdf(id: string, filename: string) {
    const doFetch = () => fetch(`${API_BASE}/tickets/${id}/pdf`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} });
    let res = await doFetch();
    if (res.status === 401 && (await refreshAccessToken())) res = await doFetch();
    if (!res.ok) throw new ApiError(res.status, 'PDF', 'Não foi possível gerar o PDF do ingresso.');
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  dashboard: () => data<any>(get('/analytics/dashboard')),
  telemetry(eventName: string, payload: Record<string, unknown> = {}) {
    // Telemetria é melhor esforço: falha aqui nunca atrapalha a navegação.
    request('POST', '/analytics/telemetry', { body: { eventName, sessionId: browserSessionId(), payload } }).catch(() => undefined);
  },

  organizerEvents: () => data<any[]>(get('/organizer/events')),
  eventSales: (id: string) => data<any>(get(`/organizer/events/${id}/sales`)),
  createEvent: (body: Record<string, unknown>) => data<any>(post('/organizer/events', body)),
  setEventStatus: (id: string, status: string) => data<any>(patch(`/organizer/events/${id}/status`, { status })),
  createSession: (eventId: string, body: Record<string, unknown>) => data<any>(post(`/organizer/events/${eventId}/sessions`, body)),
  createLot: (sessionId: string, body: Record<string, unknown>) => data<any>(post(`/organizer/sessions/${sessionId}/lots`, body)),
  createSeatMap: (lotId: string, body: Record<string, unknown>) => data<any>(post(`/organizer/lots/${lotId}/seat-map`, body)),
  setSeatBlocked: (seatId: string, blocked: boolean) => data<any>(patch(`/organizer/seats/${seatId}/block`, { blocked })),

  users: () => data<any[]>(get('/admin/users')),
  createUser: (body: Record<string, unknown>) => data<any>(post('/admin/users', body)),
  setUserStatus: (id: string, ativo: boolean) => data<any>(patch(`/admin/users/${id}/status`, { ativo })),
  audit: () => data<any[]>(get('/admin/audit')),

  async serviceHealth(service: string): Promise<boolean> {
    try {
      const res = await fetch(`/health/${service}`);
      return res.ok;
    } catch {
      return false;
    }
  },
};

function browserSessionId(): string {
  try {
    let id = sessionStorage.getItem('pulsepass.browser');
    if (!id) {
      id = generateUUID();
      sessionStorage.setItem('pulsepass.browser', id);
    }
    return id;
  } catch {
    return 'anon';
  }
}
