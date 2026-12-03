import crypto from 'crypto';
import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';
import { loadTicketDetails, TicketDetails } from '../ticket-details.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

export interface IEmailSender {
  send(message: EmailMessage): Promise<void>;
}

export type PdfRenderer = (ticket: TicketDetails) => Promise<Buffer>;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Consumidor de payments.events e tickets.events que envia os comprovantes por e-mail.
 * Se o envio falha, a exceção desfaz a transação e o Kafka reentrega o evento.
 */
export class NotificationDispatcher {
  constructor(
    private readonly email: IEmailSender,
    private readonly renderPdf: PdfRenderer
  ) {}

  public async handle(event: CloudEvent, tx: IDatabaseClient): Promise<void> {
    const data = event.data || {};

    if (event.type === 'com.pulsepass.payment.approved') {
      const user = await this.loadUser(tx, data.user_id);
      if (!user) return;
      await this.email.send({
        to: user.email,
        subject: `Pagamento confirmado · pedido ${String(data.order_id).slice(0, 8).toUpperCase()}`,
        text: [
          `Olá, ${user.nome}.`,
          '',
          `Recebemos o pagamento de ${brl.format(Number(data.valor))} via ${data.metodo_pagamento === 'PIX' ? 'PIX' : 'cartão de crédito'}.`,
          `Pedido: ${data.order_id}`,
          `Transação no gateway: ${data.gateway_transaction_id}`,
          '',
          'Seus ingressos chegam em seguida, em mensagens separadas.',
        ].join('\n'),
      });
      await this.record(tx, data.user_id, 'COMPROVANTE_PAGAMENTO', user.email, data.order_id);
      return;
    }

    if (event.type === 'com.pulsepass.ticket.issued') {
      const ticket = await loadTicketDetails(tx, data.ticket_id);
      if (!ticket || !ticket.titular_email) return;
      const pdf = await this.renderPdf(ticket);
      await this.email.send({
        to: ticket.titular_email,
        subject: `Seu ingresso: ${ticket.evento_titulo}`,
        text: [
          `Olá, ${ticket.titular_nome}.`,
          '',
          `Seu ingresso para ${ticket.evento_titulo} está em anexo.`,
          `Setor ${ticket.setor}, fileira ${ticket.linha}, assento ${ticket.numero}.`,
          `Código de resgate: ${ticket.codigo_resgate}`,
        ].join('\n'),
        attachments: [{ filename: `ingresso-${ticket.codigo_resgate}.pdf`, content: pdf, contentType: 'application/pdf' }],
      });
      await this.record(tx, ticket.usuario_id, 'INGRESSO_EMITIDO', ticket.titular_email, ticket.id);
    }
  }

  private async loadUser(tx: IDatabaseClient, userId: string): Promise<{ nome: string; email: string } | null> {
    const { rows } = await tx.query('SELECT nome, email FROM usuarios WHERE id = $1', [userId]);
    return rows[0] || null;
  }

  private async record(tx: IDatabaseClient, userId: string, tipo: string, destinatario: string, referenciaId: string): Promise<void> {
    await tx.query(
      `INSERT INTO notificacoes (id, usuario_id, canal, tipo, destinatario, referencia_id, status, criado_em)
       VALUES ($1, $2, 'EMAIL', $3, $4, $5, 'ENVIADO', NOW())`,
      [crypto.randomUUID(), userId, tipo, destinatario, referenciaId]
    );
  }
}
