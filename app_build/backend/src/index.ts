import { runService } from './services/bootstrap.js';
import { createApiRouter } from './interfaces/http/routes.js';
import {
  analyticsConsumer,
  inventoryConsumer,
  notificationConsumer,
  ordersConsumer,
  outboxPublisher,
  realtimeBridge,
  seatHoldExpiryJob,
  ticketingConsumer,
} from './services/components.js';

/**
 * Modo de desenvolvimento: todos os serviços num único processo e porta.
 * No docker-compose cada serviço roda no próprio contêiner (src/services/*-service.ts).
 */
runService({
  name: 'pulsepass-all-in-one',
  router: createApiRouter(),
  websocket: true,
  components: [
    outboxPublisher(['Reservation', 'Order', 'Payment', 'Ticket']),
    seatHoldExpiryJob(),
    inventoryConsumer(),
    ordersConsumer(),
    ticketingConsumer(),
    notificationConsumer(),
    analyticsConsumer(),
    realtimeBridge(),
  ],
});
