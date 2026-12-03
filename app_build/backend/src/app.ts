import express, { Express, Request, Response, Router } from 'express';
import cors from 'cors';
import { correlationIdMiddleware } from './application/middleware/correlation-id-middleware.js';
import { db } from './infrastructure/database/db-client.js';

export function createApp(serviceName: string, router?: Router): Express {
  const app = express();

  // Atrás do API gateway (nginx): req.ip passa a ser o IP do cliente, usado na auditoria.
  app.set('trust proxy', true);
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({
    // Guarda o corpo original para conferir a assinatura HMAC do webhook do gateway.
    verify: (req, _res, buf) => {
      (req as Request).rawBody = buf.toString('utf-8');
    },
  }));
  app.use(correlationIdMiddleware);

  app.get('/health', async (_req: Request, res: Response) => {
    const dbHealthy = await db.isHealthy();
    res.status(dbHealthy ? 200 : 503).json({
      status: dbHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      service: serviceName,
      version: '3.0.0',
      checks: { database: dbHealthy ? 'up' : 'down' },
    });
  });

  if (router) app.use('/api/v1', router);

  return app;
}
