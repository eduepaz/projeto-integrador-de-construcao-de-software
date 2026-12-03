import { describe, it, expect } from 'vitest';
import { FakeDb } from './helpers/fakes.js';
import { HmacTicketSigner } from '../../domain/ticket/hmac-signer.js';
import { TicketIssuanceUseCase } from '../../application/use-cases/ticket-issuance-use-case.js';
import { CheckinValidationUseCase } from '../../application/use-cases/checkin-validation-use-case.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';

const signer = new HmacTicketSigner('chave-de-teste-com-mais-de-16');
const ALICE = 'user-alice';

function paymentApproved(data: any): CloudEvent {
  return { specversion: '1.0', id: 'evt', source: '/test', type: 'com.pulsepass.payment.approved', datacontenttype: 'application/json', time: '', correlation_id: 'c', data };
}

function issuedQr(ticketId = 't-1') {
  return signer.generateQrCodePayload({ ticketId, orderId: 'ord-1', seatId: 'seat-a', userId: ALICE, rescueCode: 'ABCD1234', issuedAt: 1 });
}

const checkinInput = (qrCode: string) => ({ qrCode, operadorId: 'op-1', dispositivoId: 'CATRACA_1' });

describe('TicketIssuanceUseCase (consumidor de payments.events)', () => {
  it('deve emitir um ingresso assinado por assento e publicar ticket.issued', async () => {
    const db = new FakeDb();
    const issuer = new TicketIssuanceUseCase(signer);

    await issuer.handle(paymentApproved({ order_id: 'ord-1', user_id: ALICE, seat_ids: ['seat-a', 'seat-b'] }), db);

    const inserts = db.executed('insert into ingressos');
    expect(inserts).toHaveLength(2);
    expect(signer.verifyQrCode(inserts[0].params[5]).valid).toBe(true);

    const events = db.outboxEvents();
    expect(events.map((e) => e.type)).toEqual(['com.pulsepass.ticket.issued', 'com.pulsepass.ticket.issued']);
    expect(events[0].payload.user_id).toBe(ALICE);
  });

  it('nao deve emitir de novo para um pedido que ja tem ingressos', async () => {
    const db = new FakeDb();
    db.on('from ingressos where pedido_id', [{ id: 't-existente' }]);

    const issued = await new TicketIssuanceUseCase(signer).issueForOrder(db, 'ord-1', ALICE, ['seat-a']);

    expect(issued).toHaveLength(0);
    expect(db.executed('insert into ingressos')).toHaveLength(0);
  });

  it('deve ignorar eventos que nao sao de pagamento aprovado', async () => {
    const db = new FakeDb();
    await new TicketIssuanceUseCase(signer).handle({ ...paymentApproved({}), type: 'com.pulsepass.payment.declined' }, db);
    expect(db.calls).toHaveLength(0);
  });
});

describe('CheckinValidationUseCase (portaria)', () => {
  it('deve liberar ingresso valido, registrar log e publicar ticket.checked_in', async () => {
    const db = new FakeDb();
    db.on('from ingressos where id', [{ id: 't-1', pedido_id: 'ord-1', assento_id: 'seat-a', status: 'VALIDO' }]);
    db.on("update ingressos set status = 'utilizado'", { rows: [], rowCount: 1 });

    const result = await new CheckinValidationUseCase(db, signer).execute(checkinInput(issuedQr()));

    expect(result.status).toBe('SUCESSO');
    expect(result.tempoProcessamentoMs).toBeLessThan(300);
    expect(db.executed('insert into checkin_logs')[0].params[3]).toBe('SUCESSO');
    expect(db.outboxEvents()[0].type).toBe('com.pulsepass.ticket.checked_in');
  });

  it('deve negar segunda leitura quando o UPDATE condicional nao altera linha', async () => {
    const db = new FakeDb();
    db.on('from ingressos where id', [{ id: 't-1', status: 'VALIDO' }]);
    db.on("update ingressos set status = 'utilizado'", { rows: [], rowCount: 0 });

    const result = await new CheckinValidationUseCase(db, signer).execute(checkinInput(issuedQr()));

    expect(result.status).toBe('INGRESSO_JA_UTILIZADO');
    expect(db.outboxEvents()).toHaveLength(0);
  });

  it('deve negar ingresso cancelado', async () => {
    const db = new FakeDb();
    db.on('from ingressos where id', [{ id: 't-1', status: 'CANCELADO' }]);

    const result = await new CheckinValidationUseCase(db, signer).execute(checkinInput(issuedQr()));

    expect(result.status).toBe('INGRESSO_CANCELADO');
  });

  it('deve recusar QR Code adulterado', async () => {
    const db = new FakeDb();
    const tampered = issuedQr().replace(/.$/, (c) => (c === '0' ? '1' : '0'));

    const result = await new CheckinValidationUseCase(db, signer).execute(checkinInput(tampered));

    expect(result.status).toBe('ASSINATURA_INVALIDA');
    expect(db.executed('update ingressos')).toHaveLength(0);
  });

  it('deve recusar ingresso assinado que nao existe na base', async () => {
    const result = await new CheckinValidationUseCase(new FakeDb(), signer).execute(checkinInput(issuedQr('fantasma')));
    expect(result.status).toBe('ASSINATURA_INVALIDA');
  });

  it('deve aceitar o codigo de resgate digitado pelo operador', async () => {
    const db = new FakeDb();
    db.on('where codigo_resgate = $1', [{ qr_code_signature: issuedQr() }]);
    db.on('from ingressos where id', [{ id: 't-1', status: 'VALIDO' }]);
    db.on("update ingressos set status = 'utilizado'", { rows: [], rowCount: 1 });

    const result = await new CheckinValidationUseCase(db, signer).execute(checkinInput('abcd1234'));

    expect(result.status).toBe('SUCESSO');
    expect(db.executed('where codigo_resgate')[0].params).toEqual(['ABCD1234']);
  });
});
