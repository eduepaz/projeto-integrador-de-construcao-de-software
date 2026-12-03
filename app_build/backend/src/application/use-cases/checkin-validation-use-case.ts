import crypto from 'crypto';
import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { HmacTicketSigner } from '../../domain/ticket/hmac-signer.js';
import { wsGateway } from '../../infrastructure/websocket/ws-server.js';
import { appendOutboxEvent } from '../outbox.js';
import { ENV } from '../../config/env.js';

export interface CheckinInput {
  qrCode: string;
  operadorId: string;
  dispositivoId: string;
}

export type CheckinStatus = 'SUCESSO' | 'INGRESSO_JA_UTILIZADO' | 'ASSINATURA_INVALIDA' | 'INGRESSO_CANCELADO';

export interface CheckinResult {
  sucesso: boolean;
  mensagem: string;
  status: CheckinStatus;
  ticketId?: string;
  detalhes?: any;
  tempoProcessamentoMs: number;
}

const RESCUE_CODE_PATTERN = /^[0-9A-F]{8}$/;

export class CheckinValidationUseCase {
  constructor(
    private readonly db: IDatabaseClient,
    private readonly signer: HmacTicketSigner = new HmacTicketSigner(ENV.HMAC_TICKET_SECRET)
  ) {}

  public async execute(input: CheckinInput): Promise<CheckinResult> {
    const startTime = performance.now();
    const elapsed = () => Math.round(performance.now() - startTime);

    const qrCode = await this.resolveQrCode(input.qrCode.trim());

    // 1. Validação criptográfica HMAC-SHA256
    const verification = this.signer.verifyQrCode(qrCode);
    if (!verification.valid || !verification.payload) {
      return {
        sucesso: false,
        status: 'ASSINATURA_INVALIDA',
        mensagem: verification.error || 'QR Code inválido ou assinatura corrompida.',
        tempoProcessamentoMs: elapsed(),
      };
    }

    const { ticketId } = verification.payload;

    return await this.db.transaction(async (tx) => {
      const { rows } = await tx.query(
        'SELECT id, pedido_id, assento_id, status FROM ingressos WHERE id = $1',
        [ticketId]
      );
      const ticket = rows[0];

      if (!ticket) {
        return {
          sucesso: false,
          status: 'ASSINATURA_INVALIDA' as const,
          mensagem: 'Ingresso não cadastrado na base de dados.',
          tempoProcessamentoMs: elapsed(),
        };
      }

      if (ticket.status === 'CANCELADO') {
        await this.log(tx, ticketId, input, 'INGRESSO_CANCELADO');
        return {
          sucesso: false,
          status: 'INGRESSO_CANCELADO' as const,
          mensagem: 'Acesso negado: ingresso cancelado ou estornado.',
          ticketId,
          tempoProcessamentoMs: elapsed(),
        };
      }

      // UPDATE condicional: duas catracas lendo o mesmo ingresso ao mesmo tempo, só uma libera a entrada.
      const updated = await tx.query(
        "UPDATE ingressos SET status = 'UTILIZADO' WHERE id = $1 AND status = 'VALIDO'",
        [ticketId]
      );

      if (updated.rowCount === 0) {
        await this.log(tx, ticketId, input, 'INGRESSO_JA_UTILIZADO');
        return {
          sucesso: false,
          status: 'INGRESSO_JA_UTILIZADO' as const,
          mensagem: 'Acesso negado: este ingresso já realizou check-in anteriormente.',
          ticketId,
          tempoProcessamentoMs: elapsed(),
        };
      }

      await this.log(tx, ticketId, input, 'SUCESSO');
      await appendOutboxEvent(tx, 'Ticket', ticketId, 'com.pulsepass.ticket.checked_in', {
        ticket_id: ticketId,
        order_id: ticket.pedido_id,
        seat_id: ticket.assento_id,
        operator_id: input.operadorId,
        device_id: input.dispositivoId,
      });

      wsGateway.broadcast('CHECKIN_SUCCESS', {
        ticketId,
        dispositivoId: input.dispositivoId,
        lidoEm: new Date().toISOString(),
      });

      return {
        sucesso: true,
        status: 'SUCESSO' as const,
        mensagem: 'Acesso liberado.',
        ticketId,
        detalhes: { assentoId: ticket.assento_id, orderId: ticket.pedido_id },
        tempoProcessamentoMs: elapsed(),
      };
    });
  }

  /**
   * Aceita o conteúdo do QR Code ou o código de resgate de 8 caracteres digitado pelo operador.
   */
  private async resolveQrCode(value: string): Promise<string> {
    if (!RESCUE_CODE_PATTERN.test(value.toUpperCase())) return value;
    const { rows } = await this.db.query('SELECT qr_code_signature FROM ingressos WHERE codigo_resgate = $1', [value.toUpperCase()]);
    return rows[0]?.qr_code_signature || value;
  }

  private async log(tx: IDatabaseClient, ticketId: string, input: CheckinInput, resultado: CheckinStatus): Promise<void> {
    await tx.query(
      `INSERT INTO checkin_logs (id, ingresso_id, operador_id, resultado, dispositivo_id, lido_em)
       VALUES ($1, $2, $3, $4, $5, NOW())`,
      [crypto.randomUUID(), ticketId, input.operadorId, resultado, input.dispositivoId]
    );
  }
}
