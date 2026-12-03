import { runService } from './bootstrap.js';
import { createOrdersRouter } from '../interfaces/http/routes.js';
import { ordersConsumer, outboxPublisher } from './components.js';

runService({
  name: 'orders-service',
  router: createOrdersRouter(),
  components: [outboxPublisher(['Order', 'Payment']), ordersConsumer()],
});
