import crypto from 'crypto';
import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';
import { HmacTicketSigner, TicketPayload } from '../../domain/ticket/hmac-signer.js';
import { appendOutboxEvent } from '../outbox.js';
import { ENV } from '../../config/env.js';

export interface IssuedTicketResult {
  ticketId: string;
  orderId: string;
  seatId: string;
  rescueCode: string;
  qrCodeSignature: string;
  status: string;
}

/**
 * Consumidor de payments.events: emite um ingresso assinado por assento do pedido pago.
 */
export class TicketIssuanceUseCase {
  constructor(private readonly signer: HmacTicketSigner = new HmacTicketSigner(ENV.HMAC_TICKET_SECRET)) {}

  public async handle(event: CloudEvent, tx: IDatabaseClient): Promise<void> {
    if (event.type !== 'com.pulsepass.payment.approved') return;
    const data = event.data || {};
    await this.issueForOrder(tx, data.order_id, data.user_id, data.seat_ids || []);
  }

  public async issueForOrder(tx: IDatabaseClient, orderId: string, userId: string, seatIds: string[]): Promise<IssuedTicketResult[]> {
    // Segunda proteção além de processed_events: um pedido nunca recebe ingressos duas vezes.
    const { rows: existing } = await tx.query('SELECT id FROM ingressos WHERE pedido_id = $1 LIMIT 1', [orderId]);
    if (existing.length > 0) return [];

    const results: IssuedTicketResult[] = [];

    for (const seatId of seatIds) {
      const ticketId = crypto.randomUUID();
      const rescueCode = crypto.randomBytes(4).toString('hex').toUpperCase();

      const payload: TicketPayload = { ticketId, orderId, seatId, userId, rescueCode, issuedAt: Date.now() };
      const qrCodeSignature = this.signer.generateQrCodePayload(payload);

      await tx.query(
        `INSERT INTO ingressos (id, pedido_id, assento_id, usuario_id, codigo_resgate, qr_code_signature, pdf_url, status, emitido_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'VALIDO', NOW())`,
        [ticketId, orderId, seatId, userId, rescueCode, qrCodeSignature, `/api/v1/tickets/${ticketId}/pdf`]
      );

      await appendOutboxEvent(tx, 'Ticket', ticketId, 'com.pulsepass.ticket.issued', {
        ticket_id: ticketId,
        order_id: orderId,
        user_id: userId,
        seat_id: seatId,
        rescue_code: rescueCode,
      });

      results.push({ ticketId, orderId, seatId, rescueCode, qrCodeSignature, status: 'VALIDO' });
    }

    return results;
  }
}
