import { describe, it, expect } from 'vitest';
import { FakeDb } from './helpers/fakes.js';
import { AnalyticsEventHandler } from '../../application/use-cases/analytics-event-handler.js';
import { TelemetryUseCase } from '../../application/use-cases/telemetry-use-case.js';
import { CloudEvent, IEventPublisher } from '../../infrastructure/messaging/kafka-client.js';
import { ValidationError } from '../../application/errors.js';

function event(type: string, data: any = {}): CloudEvent {
  return { specversion: '1.0', id: 'evt', source: '/test', type, datacontenttype: 'application/json', time: '2026-12-02T15:00:00Z', correlation_id: 'c', data };
}

describe('AnalyticsEventHandler (agregacao continua)', () => {
  it('deve somar 1 na metrica do tipo do evento, no dia do evento', async () => {
    const db = new FakeDb();
    await new AnalyticsEventHandler().handle(event('com.pulsepass.telemetry.page_view'), db);

    const [upsert] = db.executed('insert into metricas_diarias');
    expect(upsert.params).toEqual(['telemetry.page_view', '2026-12-02', 1]);
    expect(upsert.sql).toContain('on conflict (metrica, dia) do update');
  });

  it('deve acumular a receita no pagamento aprovado e contar ingressos emitidos', async () => {
    const db = new FakeDb();
    const handler = new AnalyticsEventHandler();
    await handler.handle(event('com.pulsepass.payment.approved', { valor: 700 }), db);
    await handler.handle(event('com.pulsepass.ticket.issued'), db);

    const metrics = db.executed('insert into metricas_diarias').map((c) => [c.params[0], c.params[2]]);
    expect(metrics).toEqual([['payment.approved', 1], ['receita', 700], ['ticket.issued', 1], ['ingressos', 1]]);
  });

  it('deve ignorar eventos de fora do dominio', async () => {
    const db = new FakeDb();
    await new AnalyticsEventHandler().handle(event('outro.sistema.evento'), db);
    expect(db.calls).toHaveLength(0);
  });
});

describe('TelemetryUseCase (ingestao de navegacao)', () => {
  function publisher() {
    const sent: { topic: string; key: string; event: CloudEvent }[] = [];
    const p: IEventPublisher = { publish: async (topic, key, evt) => { sent.push({ topic, key, event: evt as CloudEvent }); } };
    return { sent, p };
  }

  it('deve publicar no topico telemetry.events usando a sessao como chave', async () => {
    const { sent, p } = publisher();
    await new TelemetryUseCase(p).record({ eventName: 'seat_selected', sessionId: 'sess-1', userId: 'u1', payload: { seatId: 's1' } });

    expect(sent[0].topic).toBe('telemetry.events');
    expect(sent[0].key).toBe('sess-1');
    expect(sent[0].event.type).toBe('com.pulsepass.telemetry.seat_selected');
    expect(sent[0].event.data).toMatchObject({ user_id: 'u1', seatId: 's1' });
  });

  it('deve recusar evento desconhecido ou sem sessao', async () => {
    const { p } = publisher();
    await expect(new TelemetryUseCase(p).record({ eventName: 'hack', sessionId: 's' })).rejects.toBeInstanceOf(ValidationError);
    await expect(new TelemetryUseCase(p).record({ eventName: 'page_view', sessionId: '' })).rejects.toBeInstanceOf(ValidationError);
  });
});
