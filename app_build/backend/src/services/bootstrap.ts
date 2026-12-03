import http from 'http';
import { Router } from 'express';
import { createApp } from '../app.js';
import { ENV } from '../config/env.js';
import { db } from '../infrastructure/database/db-client.js';
import { redis } from '../infrastructure/cache/redis-client.js';
import { eventBroker } from '../infrastructure/messaging/kafka-client.js';
import { wsGateway } from '../infrastructure/websocket/ws-server.js';
import { verifyAccessToken } from '../application/middleware/auth-middleware.js';
import { Component } from './components.js';

export interface ServiceDefinition {
  name: string;
  router?: Router;
  components?: Component[];
  websocket?: boolean;
}

/**
 * Sobe um microsserviço: API HTTP (com /health), componentes de segundo plano e desligamento limpo.
 */
export function runService(definition: ServiceDefinition): void {
  const components = definition.components || [];
  const app = createApp(definition.name, definition.router);
  const server = http.createServer(app);

  if (definition.websocket) {
    wsGateway.initialize(server, verifyAccessToken);
  }

  server.listen(ENV.PORT, () => {
    console.log(`[${definition.name}] ouvindo na porta ${ENV.PORT} (${ENV.NODE_ENV})`);
  });

  for (const component of components) {
    component.start().catch((err) => console.error(`[${definition.name}] Componente ${component.name} não iniciou:`, err));
  }

  const shutdown = async (signal: string) => {
    console.log(`[${definition.name}] Encerrando (${signal})...`);
    for (const component of components) {
      await component.stop().catch(() => undefined);
    }
    await eventBroker.disconnect().catch(() => undefined);
    await db.close().catch(() => undefined);
    redis.disconnect();
    server.close(() => process.exit(0));
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
