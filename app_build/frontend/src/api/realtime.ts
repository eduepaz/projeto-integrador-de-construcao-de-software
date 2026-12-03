export interface RealtimeMessage {
  type: string;
  payload: any;
  timestamp: string;
}

type Listener = (message: RealtimeMessage) => void;
type StatusListener = (connected: boolean) => void;

/**
 * Conexão WebSocket com o realtime-service. Reconecta sozinha com espera crescente
 * e troca de identidade quando o usuário entra ou sai.
 */
class RealtimeConnection {
  private socket: WebSocket | null = null;
  private token: string | null = null;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  public connected = false;

  connect(token: string | null): void {
    this.token = token;
    this.retry = 0;
    this.open();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private open(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
    }

    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const query = this.token ? `?token=${encodeURIComponent(this.token)}` : '';
    const socket = new WebSocket(`${protocol}://${location.host}/ws${query}`);
    this.socket = socket;

    socket.onopen = () => {
      this.retry = 0;
      this.setStatus(true);
    };
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as RealtimeMessage;
        this.listeners.forEach((l) => l(message));
      } catch {
        // mensagem malformada é ignorada
      }
    };
    socket.onclose = () => {
      this.setStatus(false);
      const wait = Math.min(30000, 1000 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.open(), wait);
    };
  }

  private setStatus(connected: boolean): void {
    this.connected = connected;
    this.statusListeners.forEach((l) => l(connected));
  }
}

export const realtime = new RealtimeConnection();
