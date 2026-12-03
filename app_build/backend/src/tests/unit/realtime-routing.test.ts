import { describe, it, expect } from 'vitest';
import { mapEventToDeliveries } from '../../application/realtime-routing.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';

function event(type: string, data: any): CloudEvent {
  return { specversion: '1.0', id: 'evt-1', source: '/test', type, datacontenttype: 'application/json', time: '2026-12-02T00:00:00Z', correlation_id: 'c', data };
}

describe('mapEventToDeliveries (roteamento do WebSocket)', () => {
  it('deve publicar mudanca de assento para todos', () => {
    const [first] = mapEventToDeliveries(event('com.pulsepass.reservation.created', { seat_id: 's1', session_id: 'sess', user_id: 'u1', held_until: 'x' }));
    expect(first).toEqual({ audience: { kind: 'all' }, type: 'SEAT_UPDATED', payload: { seatId: 's1', sessionId: 'sess', status: 'HELD', heldUntil: 'x' } });
  });

  it('deve avisar so o dono quando a reserva expira', () => {
    const deliveries = mapEventToDeliveries(event('com.pulsepass.reservation.expired', { seat_id: 's1', user_id: 'u1' }));
    expect(deliveries.map((d) => d.type)).toEqual(['SEAT_UPDATED', 'RESERVATION_EXPIRED', 'ACTIVITY']);
    expect(deliveries[1].audience).toEqual({ kind: 'user', userId: 'u1' });
  });

  it('deve marcar assentos vendidos e notificar o comprador no pagamento aprovado', () => {
    const deliveries = mapEventToDeliveries(event('com.pulsepass.payment.approved', { seat_ids: ['s1', 's2'], user_id: 'u1', order_id: 'o1' }));
    expect(deliveries.filter((d) => d.type === 'SEAT_UPDATED')).toHaveLength(2);
    expect(deliveries.find((d) => d.type === 'PAYMENT_UPDATED')?.payload.status).toBe('APROVADO');
  });

  it('deve mapear recusa, estorno, pedido e ingresso para o usuario', () => {
    const types = [
      ['com.pulsepass.payment.declined', 'PAYMENT_UPDATED'],
      ['com.pulsepass.payment.refunded', 'PAYMENT_UPDATED'],
      ['com.pulsepass.order.expired', 'ORDER_UPDATED'],
      ['com.pulsepass.ticket.issued', 'TICKET_ISSUED'],
    ];
    for (const [type, expected] of types) {
      const [first] = mapEventToDeliveries(event(type, { user_id: 'u1', order_id: 'o1' }));
      expect(first.type).toBe(expected);
      expect(first.audience).toEqual({ kind: 'user', userId: 'u1' });
    }
  });

  it('deve enviar check-in apenas para operacao e admin', () => {
    const [first] = mapEventToDeliveries(event('com.pulsepass.ticket.checked_in', { ticket_id: 't1', device_id: 'CATRACA' }));
    expect(first.audience).toEqual({ kind: 'roles', roles: ['OPERATOR', 'ADMIN'] });
  });

  it('deve incluir o feed de atividade para a equipe em todo evento, sem dados pessoais extras', () => {
    const deliveries = mapEventToDeliveries(event('com.pulsepass.payment.requested', { order_id: 'o1', user_id: 'u1', valor: 350 }));
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].type).toBe('ACTIVITY');
    expect(deliveries[0].payload.data).toEqual({ order_id: 'o1', valor: 350 });
  });
});
