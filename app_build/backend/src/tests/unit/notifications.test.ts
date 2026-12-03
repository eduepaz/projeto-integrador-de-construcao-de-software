import { describe, it, expect, vi } from 'vitest';
import { FakeDb } from './helpers/fakes.js';
import { NotificationDispatcher, EmailMessage } from '../../application/use-cases/notification-dispatcher.js';
import { renderTicketPdf } from '../../infrastructure/pdf/ticket-pdf.js';
import { HmacTicketSigner } from '../../domain/ticket/hmac-signer.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';

function event(type: string, data: any): CloudEvent {
  return { specversion: '1.0', id: 'evt', source: '/test', type, datacontenttype: 'application/json', time: '', correlation_id: 'c', data };
}

const ticket = {
  id: 't-1', pedido_id: 'ord-1', assento_id: 'seat-a', usuario_id: 'u-1', codigo_resgate: 'ABCD1234',
  qr_code_signature: new HmacTicketSigner('chave-de-teste-com-mais-de-16').generateQrCodePayload({
    ticketId: 't-1', orderId: 'ord-1', seatId: 'seat-a', userId: 'u-1', rescueCode: 'ABCD1234', issuedAt: 1,
  }),
  pdf_url: '', status: 'VALIDO', emitido_em: new Date('2026-11-20T13:00:00Z'), setor: 'Camarote Central', linha: 'B', numero: 4,
  evento_id: 'e-1', evento_titulo: 'Festival Pulse Sound 2026', evento_local: 'Estádio Beira-Rio', banner_url: '',
  sessao_inicio: new Date('2026-12-20T22:00:00Z'), titular_nome: 'Lucas Oliveira', titular_email: 'lucas@cliente.com',
};

function setup() {
  const sent: EmailMessage[] = [];
  const sender = { send: vi.fn(async (m: EmailMessage) => { sent.push(m); }) };
  const renderPdf = vi.fn(async () => Buffer.from('%PDF-fake'));
  return { sent, sender, renderPdf, dispatcher: new NotificationDispatcher(sender, renderPdf) };
}

describe('NotificationDispatcher (disparo de comprovantes)', () => {
  it('deve enviar comprovante de pagamento e registrar a notificacao', async () => {
    const { sent, dispatcher } = setup();
    const db = new FakeDb().on('from usuarios', [{ nome: 'Lucas', email: 'lucas@cliente.com' }]);

    await dispatcher.handle(event('com.pulsepass.payment.approved', { user_id: 'u-1', order_id: 'ord-1', valor: 350, metodo_pagamento: 'PIX' }), db);

    expect(sent[0].to).toBe('lucas@cliente.com');
    expect(sent[0].text).toContain('R$');
    expect(db.executed('insert into notificacoes')[0].params[2]).toBe('COMPROVANTE_PAGAMENTO');
  });

  it('deve enviar o ingresso em PDF anexo', async () => {
    const { sent, renderPdf, dispatcher } = setup();
    const db = new FakeDb().on('from ingressos i', [ticket]);

    await dispatcher.handle(event('com.pulsepass.ticket.issued', { ticket_id: 't-1' }), db);

    expect(renderPdf).toHaveBeenCalled();
    expect(sent[0].attachments?.[0].filename).toBe('ingresso-ABCD1234.pdf');
    expect(db.executed('insert into notificacoes')[0].params[2]).toBe('INGRESSO_EMITIDO');
  });

  it('deve propagar falha de envio para o Kafka reentregar o evento', async () => {
    const { dispatcher, sender } = setup();
    sender.send.mockRejectedValueOnce(new Error('SMTP fora do ar'));
    const db = new FakeDb().on('from usuarios', [{ nome: 'Lucas', email: 'lucas@cliente.com' }]);

    await expect(
      dispatcher.handle(event('com.pulsepass.payment.approved', { user_id: 'u-1', order_id: 'ord-1', valor: 1 }), db)
    ).rejects.toThrow('SMTP');
    expect(db.executed('insert into notificacoes')).toHaveLength(0);
  });

  it('deve ignorar eventos sem destinatario ou de outros tipos', async () => {
    const { sent, dispatcher } = setup();
    await dispatcher.handle(event('com.pulsepass.payment.approved', { user_id: 'sumiu' }), new FakeDb());
    await dispatcher.handle(event('com.pulsepass.ticket.issued', { ticket_id: 'sumiu' }), new FakeDb());
    await dispatcher.handle(event('com.pulsepass.order.created', {}), new FakeDb());
    expect(sent).toHaveLength(0);
  });
});

describe('renderTicketPdf', () => {
  it('deve gerar um PDF valido com o QR Code do ingresso', async () => {
    const pdf = await renderTicketPdf(ticket);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
