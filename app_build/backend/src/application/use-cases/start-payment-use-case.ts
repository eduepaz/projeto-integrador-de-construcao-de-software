import crypto from 'crypto';
import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { OrderStateMachine, InvalidStateTransitionError } from '../../domain/order/order-fsm.js';
import { IPaymentGateway, PaymentMethod } from '../payment-gateway.js';
import { appendOutboxEvent } from '../outbox.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.js';

export interface StartPaymentInput {
  orderId: string;
  userId: string;
  metodoPagamento: PaymentMethod;
  cartaoFinal?: string;
}

export interface StartPaymentOutput {
  paymentId: string;
  orderId: string;
  status: string;
  gatewayTransactionId: string | null;
}

export class StartPaymentUseCase {
  constructor(
    private readonly db: IDatabaseClient,
    private readonly gateway: IPaymentGateway
  ) {}

  public async execute(input: StartPaymentInput): Promise<StartPaymentOutput> {
    if (input.metodoPagamento !== 'PIX' && input.metodoPagamento !== 'CARTAO_CREDITO') {
      throw new ValidationError("metodoPagamento deve ser 'PIX' ou 'CARTAO_CREDITO'.");
    }

    const started = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query(
        'SELECT id, usuario_id, status, valor_total, expires_at FROM pedidos WHERE id = $1 FOR UPDATE',
        [input.orderId]
      );
      const order = rows[0];
      if (!order) throw new NotFoundError('Pedido não encontrado.');
      if (order.usuario_id !== input.userId) throw new ForbiddenError('Este pedido pertence a outro usuário.');

      const { rows: pending } = await tx.query(
        "SELECT id, gateway_transaction_id FROM pagamentos WHERE pedido_id = $1 AND status = 'PENDENTE'",
        [input.orderId]
      );
      if (pending.length > 0) {
        return { paymentId: pending[0].id, gatewayTransactionId: pending[0].gateway_transaction_id, alreadyPending: true, valor: 0 };
      }

      const fsm = new OrderStateMachine(order.status, new Date(order.expires_at));
      try {
        if (fsm.status === 'RESERVADO') {
          fsm.awaitPayment('Cliente iniciou o pagamento');
        } else if (fsm.status !== 'AGUARDANDO_PAGAMENTO' || fsm.isExpired()) {
          throw new InvalidStateTransitionError(fsm.status, 'AGUARDANDO_PAGAMENTO');
        }
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw new ConflictError('TRANSICAO_INVALIDA', `Não é possível pagar um pedido com status '${order.status}' ou já expirado.`);
        }
        throw err;
      }

      const paymentId = crypto.randomUUID();
      const valor = Number(order.valor_total);

      await tx.query('UPDATE pedidos SET status = $1, atualizado_em = NOW() WHERE id = $2', [fsm.status, input.orderId]);
      await tx.query(
        `INSERT INTO pagamentos (id, pedido_id, metodo_pagamento, valor, status, processado_em)
         VALUES ($1, $2, $3, $4, 'PENDENTE', NOW())`,
        [paymentId, input.orderId, input.metodoPagamento, valor]
      );
      await appendOutboxEvent(tx, 'Payment', input.orderId, 'com.pulsepass.payment.requested', {
        payment_id: paymentId,
        order_id: input.orderId,
        user_id: input.userId,
        metodo_pagamento: input.metodoPagamento,
        valor,
      });

      return { paymentId, gatewayTransactionId: null, alreadyPending: false, valor };
    });

    if (started.alreadyPending) {
      return { paymentId: started.paymentId, orderId: input.orderId, status: 'AGUARDANDO_PAGAMENTO', gatewayTransactionId: started.gatewayTransactionId };
    }

    try {
      const { gatewayTransactionId } = await this.gateway.charge({
        paymentId: started.paymentId,
        orderId: input.orderId,
        valor: started.valor,
        metodoPagamento: input.metodoPagamento,
        cartaoFinal: input.cartaoFinal,
      });
      await this.db.query('UPDATE pagamentos SET gateway_transaction_id = $1 WHERE id = $2', [gatewayTransactionId, started.paymentId]);
      return { paymentId: started.paymentId, orderId: input.orderId, status: 'AGUARDANDO_PAGAMENTO', gatewayTransactionId };
    } catch (err) {
      console.error('Falha ao acionar o gateway de pagamento:', err);
      // Pagamento marcado como recusado libera o cliente para tentar de novo enquanto a reserva vale.
      await this.db.query("UPDATE pagamentos SET status = 'RECUSADO', processado_em = NOW() WHERE id = $1", [started.paymentId]);
      throw new AppError(502, 'GATEWAY_INDISPONIVEL', 'O gateway de pagamento não respondeu. Tente novamente.');
    }
  }
}
