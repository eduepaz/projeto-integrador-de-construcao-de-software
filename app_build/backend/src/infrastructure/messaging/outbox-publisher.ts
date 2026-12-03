import { IDatabaseClient } from '../database/db-client.js';
import { IEventPublisher, TOPICS, CloudEvent } from './kafka-client.js';

export interface OutboxRecord {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: any;
  processed: boolean;
  criado_em: Date;
}

export class OutboxPublisherWorker {
  private isRunning = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: IDatabaseClient,
    private readonly broker: IEventPublisher,
    private readonly pollIntervalMs: number = 2000,
    private readonly aggregateTypes: string[] = ['Reservation', 'Order', 'Payment', 'Ticket']
  ) {}

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.scheduleNextPoll();
    console.log('🚀 [OutboxWorker] OutboxPublisherWorker iniciado (SELECT FOR UPDATE SKIP LOCKED).');
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNextPoll(): void {
    if (!this.isRunning) return;
    this.timer = setTimeout(async () => {
      try {
        await this.processPendingEvents();
      } catch (err) {
        console.error('Erro no ciclo de processamento do Outbox:', err);
      } finally {
        this.scheduleNextPoll();
      }
    }, this.pollIntervalMs);
  }

  /**
   * Trava um lote de eventos pendentes com SKIP LOCKED, publica no Kafka e marca como processados
   * na mesma transação. Outra réplica do worker pula as linhas travadas, então nenhum evento sai duas vezes.
   * Se o Kafka falhar, o lote para ali e os eventos restantes continuam pendentes, preservando a ordem.
   */
  public async processPendingEvents(): Promise<number> {
    return await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<OutboxRecord>(`
        SELECT id, aggregate_type, aggregate_id, event_type, payload, processed, criado_em
        FROM outbox_events
        WHERE processed = false AND aggregate_type = ANY($1)
        ORDER BY criado_em ASC
        LIMIT 50
        FOR UPDATE SKIP LOCKED
      `, [this.aggregateTypes]);

      let processedCount = 0;

      for (const record of rows) {
        const cloudEvent: CloudEvent = {
          specversion: '1.0',
          id: record.id,
          source: `/pulsepass/${record.aggregate_type.toLowerCase()}-service`,
          type: record.event_type,
          datacontenttype: 'application/json',
          time: new Date(record.criado_em).toISOString(),
          correlation_id: record.payload?.correlation_id || `outbox-${record.id.slice(0, 8)}`,
          data: record.payload,
        };

        try {
          await this.broker.publish(this.resolveTopic(record.aggregate_type), String(record.aggregate_id), cloudEvent);
        } catch (err) {
          console.error(`Erro ao despachar evento outbox ${record.id}:`, err);
          break;
        }

        await tx.query(
          'UPDATE outbox_events SET processed = true, processado_em = NOW() WHERE id = $1',
          [record.id]
        );
        processedCount++;
      }

      return processedCount;
    });
  }

  private resolveTopic(aggregateType: string): string {
    if (aggregateType === 'Order') return TOPICS.ORDERS;
    if (aggregateType === 'Payment') return TOPICS.PAYMENTS;
    if (aggregateType === 'Ticket') return TOPICS.TICKETS;
    return TOPICS.RESERVATIONS;
  }
}
