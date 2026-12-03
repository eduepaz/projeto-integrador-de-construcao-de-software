import { runService } from './bootstrap.js';
import { createTicketingRouter } from '../interfaces/http/routes.js';
import { notificationConsumer, outboxPublisher, ticketingConsumer } from './components.js';

runService({
  name: 'ticketing-service',
  router: createTicketingRouter(),
  components: [outboxPublisher(['Ticket']), ticketingConsumer(), notificationConsumer()],
});
