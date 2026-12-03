import { IEventPublisher, TOPICS } from '../../infrastructure/messaging/kafka-client.js';
import crypto from 'crypto';
import { ValidationError } from '../errors.js';

export const TELEMETRY_EVENTS = ['page_view', 'event_viewed', 'seat_selected', 'checkout_started'] as const;

export interface TelemetryInput {
  eventName: string;
  sessionId: string;
  userId?: string | null;
  payload?: Record<string, unknown>;
}

/**
 * Ingestão de eventos de navegação. Vai direto para o Kafka: telemetria não altera estado no banco,
 * então não existe escrita dupla a proteger com outbox.
 */
export class TelemetryUseCase {
  constructor(private readonly publisher: IEventPublisher) {}

  public async record(input: TelemetryInput): Promise<{ eventId: string }> {
    if (!(TELEMETRY_EVENTS as readonly string[]).includes(input.eventName)) {
      throw new ValidationError(`eventName deve ser um de: ${TELEMETRY_EVENTS.join(', ')}.`);
    }
    if (!input.sessionId || String(input.sessionId).length > 100) {
      throw new ValidationError('sessionId é obrigatório (até 100 caracteres).');
    }

    const eventId = crypto.randomUUID();
    await this.publisher.publish(TOPICS.TELEMETRY, input.sessionId, {
      specversion: '1.0',
      id: eventId,
      source: '/pulsepass/spa',
      type: `com.pulsepass.telemetry.${input.eventName}`,
      datacontenttype: 'application/json',
      time: new Date().toISOString(),
      correlation_id: input.sessionId,
      data: { session_id: input.sessionId, user_id: input.userId || null, ...(input.payload || {}) },
    });
    return { eventId };
  }
}
