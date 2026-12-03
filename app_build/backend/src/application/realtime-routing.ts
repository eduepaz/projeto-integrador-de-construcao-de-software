import { CloudEvent } from '../infrastructure/messaging/kafka-client.js';

export type Audience =
  | { kind: 'all' }
  | { kind: 'user'; userId: string }
  | { kind: 'roles'; roles: string[] };

export interface RealtimeDelivery {
  audience: Audience;
  type: string;
  payload: Record<string, unknown>;
}

const STAFF = ['ADMIN', 'OPERATOR', 'ORGANIZER'];

/**
 * Traduz um evento de domínio do Kafka nas mensagens WebSocket e em quem deve recebê-las.
 * Mapa de assentos é público; pedido, pagamento e ingresso só vão para o dono.
 */
export function mapEventToDeliveries(event: CloudEvent): RealtimeDelivery[] {
  const data = event.data || {};
  const deliveries: RealtimeDelivery[] = [];
  const toUser = (type: string, payload: Record<string, unknown>) => {
    if (data.user_id) deliveries.push({ audience: { kind: 'user', userId: data.user_id }, type, payload });
  };
  const seat = (seatId: string, status: string, extra: Record<string, unknown> = {}) =>
    deliveries.push({ audience: { kind: 'all' }, type: 'SEAT_UPDATED', payload: { seatId, sessionId: data.session_id, status, ...extra } });

  switch (event.type) {
    case 'com.pulsepass.reservation.created':
      seat(data.seat_id, 'HELD', { heldUntil: data.held_until });
      break;
    case 'com.pulsepass.reservation.released':
      seat(data.seat_id, 'AVAILABLE');
      break;
    case 'com.pulsepass.reservation.expired':
      seat(data.seat_id, 'AVAILABLE');
      toUser('RESERVATION_EXPIRED', { seatId: data.seat_id });
      break;
    case 'com.pulsepass.order.created':
    case 'com.pulsepass.order.cancelled':
    case 'com.pulsepass.order.expired':
      toUser('ORDER_UPDATED', { orderId: data.order_id, status: data.status, expiresAt: data.expires_at });
      break;
    case 'com.pulsepass.payment.approved':
      for (const seatId of data.seat_ids || []) seat(seatId, 'SOLD');
      toUser('PAYMENT_UPDATED', { orderId: data.order_id, paymentId: data.payment_id, status: 'APROVADO' });
      break;
    case 'com.pulsepass.payment.declined':
      toUser('PAYMENT_UPDATED', { orderId: data.order_id, paymentId: data.payment_id, status: 'RECUSADO', reason: data.reason });
      break;
    case 'com.pulsepass.payment.refunded':
      toUser('PAYMENT_UPDATED', { orderId: data.order_id, paymentId: data.payment_id, status: 'ESTORNADO', reason: data.reason });
      break;
    case 'com.pulsepass.ticket.issued':
      toUser('TICKET_ISSUED', { ticketId: data.ticket_id, orderId: data.order_id });
      break;
    case 'com.pulsepass.ticket.checked_in':
      deliveries.push({ audience: { kind: 'roles', roles: ['OPERATOR', 'ADMIN'] }, type: 'CHECKIN', payload: { ticketId: data.ticket_id, deviceId: data.device_id } });
      break;
    default:
      break;
  }

  deliveries.push({
    audience: { kind: 'roles', roles: STAFF },
    type: 'ACTIVITY',
    payload: { eventType: event.type, eventId: event.id, time: event.time, data: summarize(data) },
  });

  return deliveries;
}

function summarize(data: Record<string, any>): Record<string, unknown> {
  const { order_id, seat_id, ticket_id, payment_id, status, valor, reason, setor, linha, numero } = data;
  return Object.fromEntries(
    Object.entries({ order_id, seat_id, ticket_id, payment_id, status, valor, reason, setor, linha, numero }).filter(([, v]) => v !== undefined)
  );
}
