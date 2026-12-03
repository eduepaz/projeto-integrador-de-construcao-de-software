import { IDatabaseClient } from '../database/db-client.js';

export class IdempotentConsumer {
  constructor(private readonly db: IDatabaseClient) {}

  /**
   * Registra o evento em processed_events e executa o efeito na mesma transação.
   * Se o evento já foi processado por este grupo, nada é executado e retorna false.
   * Se o efeito falhar, o rollback desfaz também o registro, e o Kafka reentrega a mensagem.
   */
  public async processOnce(
    eventId: string,
    consumerGroup: string,
    effect: (tx: IDatabaseClient) => Promise<void>
  ): Promise<boolean> {
    return await this.db.transaction(async (tx) => {
      const result = await tx.query(
        `INSERT INTO processed_events (event_id, consumer_group, processed_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (event_id, consumer_group) DO NOTHING`,
        [eventId, consumerGroup]
      );
      if (result.rowCount === 0) return false;
      await effect(tx);
      return true;
    });
  }

  /**
   * Variante sem efeito transacional, mantida para a emissão síncrona legada.
   */
  public async tryProcessEvent(eventId: string, consumerGroup: string): Promise<boolean> {
    const result = await this.db.query(
      `INSERT INTO processed_events (event_id, consumer_group, processed_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (event_id, consumer_group) DO NOTHING`,
      [eventId, consumerGroup]
    );
    return result.rowCount > 0;
  }
}
