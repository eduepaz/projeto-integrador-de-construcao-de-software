import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage, Server } from 'http';
import { Audience, RealtimeDelivery } from '../../application/realtime-routing.js';

export interface WsMessage {
  type: string;
  payload: any;
  timestamp: string;
}

export interface RealtimeIdentity {
  id: string;
  role: string;
}

export type TokenVerifier = (token: string) => Promise<RealtimeIdentity>;

export class RealtimeWsGateway {
  private wss: WebSocketServer | null = null;
  private clients = new Map<WebSocket, RealtimeIdentity | null>();

  /**
   * Conexão anônima recebe só o mapa de assentos. Com ?token=<access token> recebe também
   * as mensagens do próprio usuário e, para equipe, o feed de atividades.
   */
  public initialize(server: Server, verify: TokenVerifier): void {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', async (ws: WebSocket, req: IncomingMessage) => {
      const token = new URL(req.url || '/', 'http://localhost').searchParams.get('token');
      let identity: RealtimeIdentity | null = null;

      if (token) {
        try {
          identity = await verify(token);
        } catch {
          ws.close(4401, 'Token inválido ou expirado');
          return;
        }
      }

      this.clients.set(ws, identity);
      this.send(ws, 'SYSTEM_CONNECTED', { authenticated: identity !== null, role: identity?.role ?? null });

      ws.on('close', () => this.clients.delete(ws));
      ws.on('error', (err) => console.error('Erro na conexão WebSocket:', err));
    });
  }

  public deliver(delivery: RealtimeDelivery): void {
    for (const [ws, identity] of this.clients) {
      if (this.matches(delivery.audience, identity)) {
        this.send(ws, delivery.type, delivery.payload);
      }
    }
  }

  public getActiveClientsCount(): number {
    return this.clients.size;
  }

  private matches(audience: Audience, identity: RealtimeIdentity | null): boolean {
    if (audience.kind === 'all') return true;
    if (!identity) return false;
    if (audience.kind === 'user') return identity.id === audience.userId;
    return audience.roles.includes(identity.role);
  }

  private send(ws: WebSocket, type: string, payload: any): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const message: WsMessage = { type, payload, timestamp: new Date().toISOString() };
    ws.send(JSON.stringify(message));
  }
}

export const wsGateway = new RealtimeWsGateway();
