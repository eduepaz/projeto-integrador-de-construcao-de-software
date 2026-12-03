import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { ForbiddenError, NotFoundError } from '../errors.js';
import { closeOrder } from './order-lifecycle.js';

export class CancelOrderUseCase {
  constructor(private readonly db: IDatabaseClient) {}

  public async execute(orderId: string, userId: string): Promise<{ orderId: string; status: string }> {
    const status = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query(
        'SELECT id, usuario_id, status, expires_at FROM pedidos WHERE id = $1 FOR UPDATE',
        [orderId]
      );
      if (!rows.length) throw new NotFoundError('Pedido não encontrado.');
      if (rows[0].usuario_id !== userId) throw new ForbiddenError('Este pedido pertence a outro usuário.');
      return await closeOrder(tx, rows[0], 'CANCELADO', 'Cancelado pelo cliente');
    });
    return { orderId, status };
  }
}
