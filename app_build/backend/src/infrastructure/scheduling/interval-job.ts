/**
 * Executa uma tarefa periódica sem sobreposição: o próximo ciclo só é agendado depois que o atual termina.
 */
export class IntervalJob {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly name: string,
    private readonly task: () => Promise<unknown>,
    private readonly intervalMs: number
  ) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule();
    console.log(`[Job] ${this.name} iniciado (intervalo ${this.intervalMs} ms).`);
  }

  public stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (!this.running) return;
    this.timer = setTimeout(async () => {
      try {
        await this.task();
      } catch (err) {
        console.error(`[Job] Erro em ${this.name}:`, err);
      } finally {
        this.schedule();
      }
    }, this.intervalMs);
  }
}
