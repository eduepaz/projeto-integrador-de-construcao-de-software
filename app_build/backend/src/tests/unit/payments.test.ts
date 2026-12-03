import { describe, it, expect, vi } from 'vitest';
import { FakeDb } from './helpers/fakes.js';
import { StartPaymentUseCase } from '../../application/use-cases/start-payment-use-case.js';
import { PaymentWebhookUseCase } from '../../application/use-cases/payment-webhook-use-case.js';
import { IPaymentGateway } from '../../application/payment-gateway.js';
import { ForbiddenError } from '../../application/errors.js';
import { signWebhook, verifyWebhookSignature } from '../../infrastructure/payment/webhook-signature.js';

const ALICE = 'user-alice';
const future = () => new Date(Date.now() + 5 * 60 * 1000);
const past = () => new Date(Date.now() - 60 * 1000);

function gateway(fail = false): IPaymentGateway & { charge: ReturnType<typeof vi.fn> } {
  return {
    charge: vi.fn(async () => {
      if (fail) throw new Error('timeout');
      return { gatewayTransactionId: 'GW-1' };
    }),
  };
}

function orderRow(overrides: any = {}) {
  return { id: 'ord-1', usuario_id: ALICE, status: 'RESERVADO', valor_total: '350.00', expires_at: future(), ...overrides };
}

describe('StartPaymentUseCase', () => {
  it('deve levar o pedido para AGUARDANDO_PAGAMENTO, registrar pagamento pendente e acionar o gateway', async () => {
    const db = new FakeDb();
    db.on('from pedidos where id = $1 for update', [orderRow()]);
    const gw = gateway();

    const result = await new StartPaymentUseCase(db, gw).execute({ orderId: 'ord-1', userId: ALICE, metodoPagamento: 'PIX' });

    expect(result.status).toBe('AGUARDANDO_PAGAMENTO');
    expect(result.gatewayTransactionId).toBe('GW-1');
    expect(db.executed('update pedidos set status')[0].params[0]).toBe('AGUARDANDO_PAGAMENTO');
    expect(db.executed("insert into pagamentos")).toHaveLength(1);
    expect(gw.charge).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'ord-1', valor: 350 }));
    expect(db.outboxEvents()[0].type).toBe('com.pulsepass.payment.requested');
  });

  it('nao deve cobrar de novo quando ja existe pagamento pendente', async () => {
    const db = new FakeDb();
    db.on('from pedidos where id = $1 for update', [orderRow({ status: 'AGUARDANDO_PAGAMENTO' })]);
    db.on("from pagamentos where pedido_id = $1 and status = 'pendente'", [{ id: 'pay-1', gateway_transaction_id: 'GW-0' }]);
    const gw = gateway();

    const result = await new StartPaymentUseCase(db, gw).execute({ orderId: 'ord-1', userId: ALICE, metodoPagamento: 'PIX' });

    expect(result.paymentId).toBe('pay-1');
    expect(gw.charge).not.toHaveBeenCalled();
  });

  it('deve marcar o pagamento como recusado e responder 502 quando o gateway falha', async () => {
    const db = new FakeDb();
    db.on('from pedidos where id = $1 for update', [orderRow()]);

    await expect(
      new StartPaymentUseCase(db, gateway(true)).execute({ orderId: 'ord-1', userId: ALICE, metodoPagamento: 'CARTAO_CREDITO' })
    ).rejects.toMatchObject({ status: 502 });
    expect(db.executed("update pagamentos set status = 'recusado'")).toHaveLength(1);
  });

  it('deve recusar pedido expirado ou de outro usuario', async () => {
    const expiredDb = new FakeDb();
    expiredDb.on('from pedidos where id = $1 for update', [orderRow({ expires_at: past() })]);
    await expect(
      new StartPaymentUseCase(expiredDb, gateway()).execute({ orderId: 'ord-1', userId: ALICE, metodoPagamento: 'PIX' })
    ).rejects.toMatchObject({ code: 'TRANSICAO_INVALIDA' });

    const otherDb = new FakeDb();
    otherDb.on('from pedidos where id = $1 for update', [orderRow({ usuario_id: 'outro' })]);
    await expect(
      new StartPaymentUseCase(otherDb, gateway()).execute({ orderId: 'ord-1', userId: ALICE, metodoPagamento: 'PIX' })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('deve validar o metodo de pagamento', async () => {
    await expect(
      new StartPaymentUseCase(new FakeDb(), gateway()).execute({ orderId: 'ord-1', userId: ALICE, metodoPagamento: 'BOLETO' as any })
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('PaymentWebhookUseCase', () => {
  function webhookDb(order: any, paymentStatus = 'PENDENTE') {
    const db = new FakeDb();
    db.on('from pagamentos where id = $1', [{ id: 'pay-1', pedido_id: 'ord-1', status: paymentStatus, metodo_pagamento: 'PIX', valor: '350.00' }]);
    db.on('from pedidos where id = $1 for update', [order]);
    db.on('from itens_pedido', [{ assento_id: 'seat-a' }]);
    return db;
  }

  const approved = { paymentId: 'pay-1', orderId: 'ord-1', gatewayTransactionId: 'GW-1', status: 'APROVADO' as const, valor: 350 };

  it('deve marcar o pedido como PAGO e publicar payment.approved com os assentos', async () => {
    const db = webhookDb(orderRow({ status: 'AGUARDANDO_PAGAMENTO' }));

    const result = await new PaymentWebhookUseCase(db).execute(approved);

    expect(result.orderStatus).toBe('PAGO');
    const [evt] = db.outboxEvents();
    expect(evt.type).toBe('com.pulsepass.payment.approved');
    expect(evt.payload.seat_ids).toEqual(['seat-a']);
  });

  it('deve ignorar o reenvio de um webhook ja processado', async () => {
    const db = webhookDb(orderRow({ status: 'PAGO' }), 'APROVADO');

    const result = await new PaymentWebhookUseCase(db).execute(approved);

    expect(result.duplicate).toBe(true);
    expect(db.outboxEvents()).toHaveLength(0);
  });

  it('deve registrar recusa do gateway sem mudar o pedido', async () => {
    const db = webhookDb(orderRow({ status: 'AGUARDANDO_PAGAMENTO' }));

    const result = await new PaymentWebhookUseCase(db).execute({ ...approved, status: 'RECUSADO' });

    expect(result.paymentStatus).toBe('RECUSADO');
    expect(db.executed('update pedidos')).toHaveLength(0);
    expect(db.outboxEvents()[0].type).toBe('com.pulsepass.payment.declined');
  });

  it('deve recusar quando o valor confirmado diverge do pedido', async () => {
    const db = webhookDb(orderRow({ status: 'AGUARDANDO_PAGAMENTO' }));

    const result = await new PaymentWebhookUseCase(db).execute({ ...approved, valor: 1 });

    expect(result.paymentStatus).toBe('RECUSADO');
    expect(db.outboxEvents()[0].payload.reason).toBe('VALOR_DIVERGENTE');
  });

  it('deve estornar pagamento aprovado depois da expiracao do pedido', async () => {
    const db = webhookDb(orderRow({ status: 'AGUARDANDO_PAGAMENTO', expires_at: past() }));

    const result = await new PaymentWebhookUseCase(db).execute(approved);

    expect(result.paymentStatus).toBe('ESTORNADO');
    expect(db.outboxEvents()[0].type).toBe('com.pulsepass.payment.refunded');
  });
});

describe('Assinatura do webhook do gateway', () => {
  it('deve aceitar corpo assinado com o segredo correto e recusar o resto', () => {
    const body = JSON.stringify({ paymentId: 'pay-1', status: 'APROVADO' });
    const signature = signWebhook(body, 'segredo');

    expect(verifyWebhookSignature(body, signature, 'segredo')).toBe(true);
    expect(verifyWebhookSignature(body, signature, 'outro-segredo')).toBe(false);
    expect(verifyWebhookSignature(body.replace('APROVADO', 'RECUSADO'), signature, 'segredo')).toBe(false);
    expect(verifyWebhookSignature(body, undefined, 'segredo')).toBe(false);
  });
});
