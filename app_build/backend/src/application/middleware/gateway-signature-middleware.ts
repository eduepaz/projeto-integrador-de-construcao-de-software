import { Request, Response, NextFunction } from 'express';
import { verifyWebhookSignature } from '../../infrastructure/payment/webhook-signature.js';
import { ENV } from '../../config/env.js';

export function gatewaySignatureMiddleware(req: Request, res: Response, next: NextFunction): void {
  const signature = req.headers['x-gateway-signature'] as string | undefined;
  if (!verifyWebhookSignature(req.rawBody || '', signature, ENV.GATEWAY_WEBHOOK_SECRET)) {
    res.status(401).json({ error: 'Assinatura do gateway inválida.', code: 'ASSINATURA_INVALIDA' });
    return;
  }
  next();
}
