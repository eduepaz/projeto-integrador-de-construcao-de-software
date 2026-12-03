import crypto from 'crypto';
import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { OrderStateMachine } from '../../domain/order/order-fsm.js';
import { wsGateway } from '../../infrastructure/websocket/ws-server.js';
import { appendOutboxEvent } from '../outbox.js';
import { ConflictError, ValidationError } from '../errors.js';

export const OPEN_ORDER_STATUSES = ['CRIADO', 'RESERVADO', 'AGUARDANDO_PAGAMENTO'];

export interface CheckoutInput {
  userId: string;
  idempotencyKey: string;
  seatIds: string[];
}

export interface CheckoutOutput {
  orderId: string;
  userId: string;
  valorTotal: number;
  status: string;
  expiresAt: string;
  itemsCount: number;
  message: string;
}

export class CheckoutUseCase {
  constructor(private readonly db: IDatabaseClient) {}

  public async execute(input: CheckoutInput): Promise<CheckoutOutput> {
    const seatIds = [...new Set(input.seatIds || [])];
    if (seatIds.length === 0) {
      throw new ValidationError('Nenhum assento selecionado para o pedido.');
    }

    const { rows: existing } = await this.db.query(
      'SELECT id, usuario_id, valor_total, status, expires_at FROM pedidos WHERE idempotency_key = $1',
      [input.idempotencyKey]
    );
    if (existing.length > 0) {
      const order = existing[0];
      if (order.usuario_id !== input.userId) {
        throw new ConflictError('CHAVE_IDEMPOTENCIA_EM_USO', 'Esta Idempotency-Key já foi usada por outro usuário.');
      }
      return {
        orderId: order.id,
        userId: order.usuario_id,
        valorTotal: Number(order.valor_total),
        status: order.status,
        expiresAt: new Date(order.expires_at).toISOString(),
        itemsCount: seatIds.length,
        message: 'Pedido recuperado com sucesso via Idempotency-Key.',
      };
    }

    const orderId = crypto.randomUUID();

    let result: { valorTotal: number; expiresAt: Date; status: string };
    try {
      result = await this.createOrder(orderId, input.userId, input.idempotencyKey, seatIds);
    } catch (err: any) {
      // Duas requisições simultâneas com a mesma chave: a segunda esbarra no UNIQUE e devolve o pedido da primeira.
      if (err?.code === '23505' && String(err?.constraint || '').includes('idempotency')) {
        return await this.execute(input);
      }
      throw err;
    }

    wsGateway.broadcast('ORDER_CREATED', {
      orderId,
      userId: input.userId,
      status: result.status,
      expiresAt: result.expiresAt.toISOString(),
    });

    return {
      orderId,
      userId: input.userId,
      valorTotal: result.valorTotal,
      status: result.status,
      expiresAt: result.expiresAt.toISOString(),
      itemsCount: seatIds.length,
      message: 'Pedido criado. A reserva expira 10 minutos após a seleção dos assentos.',
    };
  }

  private async createOrder(orderId: string, userId: string, idempotencyKey: string, seatIds: string[]) {
    return await this.db.transaction(async (tx) => {
      // Reservas vêm da projeção alimentada por reservations.events; o preço é o do inventário, não o do cliente.
      const { rows: reservations } = await tx.query(
        `SELECT assento_id, preco, held_until
         FROM reservas
         WHERE assento_id = ANY($1) AND usuario_id = $2 AND status = 'ATIVA' AND held_until > NOW()
         FOR UPDATE`,
        [seatIds, userId]
      );
      if (reservations.length !== seatIds.length) {
        throw new ConflictError(
          'RESERVA_NAO_ENCONTRADA',
          'Uma ou mais reservas não foram encontradas ou já expiraram. Se você acabou de reservar, aguarde alguns segundos e tente novamente.'
        );
      }

      const { rows: busy } = await tx.query(
        `SELECT i.assento_id FROM itens_pedido i
         JOIN pedidos p ON p.id = i.pedido_id
         WHERE i.assento_id = ANY($1) AND p.status = ANY($2)`,
        [seatIds, OPEN_ORDER_STATUSES]
      );
      if (busy.length > 0) {
        throw new ConflictError('PEDIDO_EM_ANDAMENTO', 'Já existe um pedido em andamento para um destes assentos.');
      }

      const expiresAt = new Date(Math.min(...reservations.map((r: any) => new Date(r.held_until).getTime())));
      const fsm = new OrderStateMachine('CRIADO', expiresAt);
      fsm.reserve('Assentos confirmados pela projeção de reservas do inventário');

      const valorTotal = Math.round(reservations.reduce((acc: number, r: any) => acc + Number(r.preco), 0) * 100) / 100;

      await tx.query(
        `INSERT INTO pedidos (id, usuario_id, idempotency_key, valor_total, status, expires_at, criado_em, atualizado_em)
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`,
        [orderId, userId, idempotencyKey, valorTotal, fsm.status, expiresAt]
      );

      for (const reservation of reservations) {
        await tx.query(
          `INSERT INTO itens_pedido (id, pedido_id, assento_id, preco_unitario) VALUES ($1, $2, $3, $4)`,
          [crypto.randomUUID(), orderId, reservation.assento_id, reservation.preco]
        );
      }

      await appendOutboxEvent(tx, 'Order', orderId, 'com.pulsepass.order.created', {
        order_id: orderId,
        user_id: userId,
        status: fsm.status,
        valor_total: valorTotal,
        expires_at: expiresAt.toISOString(),
        seat_ids: seatIds,
      });

      return { valorTotal, expiresAt, status: fsm.status };
    });
  }
}
