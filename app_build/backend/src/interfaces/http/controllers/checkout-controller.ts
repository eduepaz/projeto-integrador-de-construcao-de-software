import { Request, Response } from 'express';
import { db } from '../../../infrastructure/database/db-client.js';
import { CheckoutUseCase } from '../../../application/use-cases/checkout-use-case.js';
import { PaymentWebhookUseCase } from '../../../application/use-cases/payment-webhook-use-case.js';
import { TicketIssuanceUseCase } from '../../../application/use-cases/ticket-issuance-use-case.js';
import { CancelOrderUseCase } from '../../../application/use-cases/cancel-order-use-case.js';
import { sendError } from '../http-error.js';

export class CheckoutController {
  private checkoutUseCase = new CheckoutUseCase(db);
  private ticketIssuer = new TicketIssuanceUseCase(db);
  private paymentWebhookUseCase = new PaymentWebhookUseCase(db, this.ticketIssuer);
  private cancelOrderUseCase = new CancelOrderUseCase(db);

  public async checkout(req: Request, res: Response): Promise<void> {
    const idempotencyKey = req.headers['idempotency-key'] as string;
    const seatIds: string[] = req.body.seatIds || (req.body.items || []).map((i: any) => i.seatId);

    try {
      const result = await this.checkoutUseCase.execute({ userId: req.user!.id, idempotencyKey, seatIds });
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  }

  public async cancelOrder(req: Request, res: Response): Promise<void> {
    try {
      res.json(await this.cancelOrderUseCase.execute(req.params.id, req.user!.id));
    } catch (err) {
      sendError(res, err);
    }
  }

  public async listMyOrders(req: Request, res: Response): Promise<void> {
    const { rows } = await db.query(
      `SELECT p.id, p.status, p.valor_total, p.expires_at, p.criado_em, p.atualizado_em,
              COALESCE(json_agg(json_build_object(
                'seatId', a.id, 'setor', a.setor, 'linha', a.linha, 'numero', a.numero, 'preco', i.preco_unitario
              ) ORDER BY a.setor, a.linha, a.numero) FILTER (WHERE a.id IS NOT NULL), '[]') AS itens,
              MIN(e.titulo) AS evento_titulo, MIN(e.local) AS evento_local, MIN(s.data_inicio) AS sessao_inicio
       FROM pedidos p
       LEFT JOIN itens_pedido i ON i.pedido_id = p.id
       LEFT JOIN assentos a ON a.id = i.assento_id
       LEFT JOIN sessoes s ON s.id = a.sessao_id
       LEFT JOIN eventos e ON e.id = s.evento_id
       WHERE p.usuario_id = $1
       GROUP BY p.id
       ORDER BY p.criado_em DESC`,
      [req.user!.id]
    );
    res.json({ data: rows });
  }

  public async getOrder(req: Request, res: Response): Promise<void> {
    const { id } = req.params;
    const { rows } = await db.query(
      `SELECT p.*, MIN(e.titulo) AS evento_titulo, MIN(e.local) AS evento_local, MIN(s.data_inicio) AS sessao_inicio
       FROM pedidos p
       LEFT JOIN itens_pedido i ON i.pedido_id = p.id
       LEFT JOIN assentos a ON a.id = i.assento_id
       LEFT JOIN sessoes s ON s.id = a.sessao_id
       LEFT JOIN eventos e ON e.id = s.evento_id
       WHERE p.id = $1
       GROUP BY p.id`,
      [id]
    );

    if (!rows.length) {
      res.status(404).json({ error: 'Pedido não encontrado.' });
      return;
    }

    const order = rows[0];
    const isStaff = req.user!.role === 'ADMIN' || req.user!.role === 'OPERATOR';
    if (order.usuario_id !== req.user!.id && !isStaff) {
      res.status(403).json({ error: 'Este pedido pertence a outro usuário.' });
      return;
    }

    const { rows: itens } = await db.query(
      `SELECT a.id AS "seatId", a.setor, a.linha, a.numero, i.preco_unitario AS preco
       FROM itens_pedido i JOIN assentos a ON a.id = i.assento_id
       WHERE i.pedido_id = $1 ORDER BY a.setor, a.linha, a.numero`,
      [id]
    );
    const { rows: pagamentos } = await db.query(
      'SELECT id, metodo_pagamento, valor, status, processado_em FROM pagamentos WHERE pedido_id = $1 ORDER BY processado_em',
      [id]
    );
    const { rows: ingressos } = await db.query(
      'SELECT id, assento_id, codigo_resgate, status, emitido_em FROM ingressos WHERE pedido_id = $1',
      [id]
    );

    res.json({ data: { ...order, itens, pagamentos, ingressos } });
  }

  public async paymentWebhook(req: Request, res: Response): Promise<void> {
    const { orderId, gatewayTransactionId, metodoPagamento, valor } = req.body;

    try {
      const result = await this.paymentWebhookUseCase.execute({
        orderId,
        gatewayTransactionId: gatewayTransactionId || `GW-${Date.now()}`,
        metodoPagamento: metodoPagamento || 'PIX',
        valor: Number(valor) || 350.00,
      });

      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Falha ao processar liquidação.' });
    }
  }
}
