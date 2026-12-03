import { runService } from './bootstrap.js';
import { createCatalogRouter } from '../interfaces/http/routes.js';
import { inventoryConsumer, outboxPublisher, seatHoldExpiryJob } from './components.js';

runService({
  name: 'catalog-service',
  router: createCatalogRouter(),
  components: [outboxPublisher(['Reservation']), seatHoldExpiryJob(), inventoryConsumer()],
});
