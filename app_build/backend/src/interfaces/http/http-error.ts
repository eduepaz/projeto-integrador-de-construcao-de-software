import { Response } from 'express';
import { AppError } from '../../application/errors.js';

export function sendError(res: Response, err: unknown): void {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  console.error('Erro inesperado:', err);
  res.status(500).json({ error: 'Erro interno ao processar a requisição.', code: 'ERRO_INTERNO' });
}
