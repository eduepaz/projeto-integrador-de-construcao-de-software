import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { OrderStateMachine, InvalidStateTransitionError } from '../../domain/order/order-fsm.js';
import { appendOutboxEvent } from '../outbox.js';
import { NotFoundError, ValidationError } from '../errors.js';

export interface PaymentWebhookInput {
  paymentId: string;
  orderId: string;
  gatewayTransactionId: string;
  status: 'APROVADO' | 'RECUSADO';
  valor: number;
}

export interface PaymentWebhookOutput {
  paymentId: string;
  paymentStatus: string;
  orderStatus: string;
  duplicate: boolean;
}

export class PaymentWebhookUseCase {
  constructor(private readonly db: IDatabaseClient) {}

  public async execute(input: PaymentWebhookInput): Promise<PaymentWebhookOutput> {
    if (input.status !== 'APROVADO' && input.status !== 'RECUSADO') {
      throw new ValidationError('Status de pagamento desconhecido.');
    }

    return await this.db.transaction(async (tx) => {
      const { rows: payments } = await tx.query(
        'SELECT id, pedido_id, status, metodo_pagamento, valor FROM pagamentos WHERE id = $1 AND pedido_id = $2 FOR UPDATE',
        [input.paymentId, input.orderId]
      );
      const payment = payments[0];
      if (!payment) throw new NotFoundError('Pagamento não encontrado.');

      const { rows: orders } = await tx.query(
        'SELECT id, usuario_id, status, valor_total, expires_at FROM pedidos WHERE id = $1 FOR UPDATE',
        [input.orderId]
      );
      const order = orders[0];

      // O gateway pode reenviar o mesmo webhook; o segundo aviso não muda nada.
      if (payment.status !== 'PENDENTE') {
        return { paymentId: payment.id, paymentStatus: payment.status, orderStatus: order.status, duplicate: true };
      }

      const basePayload = {
        payment_id: payment.id,
        order_id: order.id,
        user_id: order.usuario_id,
        metodo_pagamento: payment.metodo_pagamento,
        valor: Number(payment.valor),
        gateway_transaction_id: input.gatewayTransactionId,
      };

      const valueMatches = Math.abs(Number(input.valor) - Number(order.valor_total)) < 0.01;
      if (input.status === 'RECUSADO' || !valueMatches) {
        await this.updatePayment(tx, payment.id, 'RECUSADO', input.gatewayTransactionId);
        await appendOutboxEvent(tx, 'Payment', order.id, 'com.pulsepass.payment.declined', {
          ...basePayload,
          reason: valueMatches ? 'RECUSADO_PELO_GATEWAY' : 'VALOR_DIVERGENTE',
        });
        return { paymentId: payment.id, paymentStatus: 'RECUSADO', orderStatus: order.status, duplicate: false };
      }

      const fsm = new OrderStateMachine(order.status, new Date(order.expires_at));
      try {
        fsm.markAsPaid('Pagamento liquidado via webhook do gateway');
      } catch (err) {
        if (!(err instanceof InvalidStateTransitionError)) throw err;
        // Pagamento aprovado depois da expiração ou do cancelamento: o valor é devolvido ao cliente.
        await this.updatePayment(tx, payment.id, 'ESTORNADO', input.gatewayTransactionId);
        await appendOutboxEvent(tx, 'Payment', order.id, 'com.pulsepass.payment.refunded', {
          ...basePayload,
          reason: err.message,
        });
        return { paymentId: payment.id, paymentStatus: 'ESTORNADO', orderStatus: order.status, duplicate: false };
      }

      await tx.query('UPDATE pedidos SET status = $1, atualizado_em = NOW() WHERE id = $2', [fsm.status, order.id]);
      await this.updatePayment(tx, payment.id, 'APROVADO', input.gatewayTransactionId);

      const { rows: items } = await tx.query('SELECT assento_id FROM itens_pedido WHERE pedido_id = $1', [order.id]);
      await appendOutboxEvent(tx, 'Payment', order.id, 'com.pulsepass.payment.approved', {
        ...basePayload,
        seat_ids: items.map((i: any) => i.assento_id),
      });

      return { paymentId: payment.id, paymentStatus: 'APROVADO', orderStatus: fsm.status, duplicate: false };
    });
  }

  private async updatePayment(tx: IDatabaseClient, paymentId: string, status: string, gatewayTransactionId: string): Promise<void> {
    await tx.query(
      'UPDATE pagamentos SET status = $1, gateway_transaction_id = $2, processado_em = NOW() WHERE id = $3',
      [status, gatewayTransactionId, paymentId]
    );
  }
}
