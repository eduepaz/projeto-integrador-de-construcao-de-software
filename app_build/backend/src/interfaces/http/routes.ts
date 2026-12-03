import { Router } from 'express';
import { AuthController } from './controllers/auth-controller.js';
import { CatalogController } from './controllers/catalog-controller.js';
import { CheckoutController } from './controllers/checkout-controller.js';
import { TicketController } from './controllers/ticket-controller.js';
import { AnalyticsController } from './controllers/analytics-controller.js';
import { OrganizerController } from './controllers/organizer-controller.js';
import { AdminController } from './controllers/admin-controller.js';
import { authMiddleware, optionalAuthMiddleware, requireRole } from '../../application/middleware/auth-middleware.js';
import { idempotencyMiddleware } from '../../application/middleware/idempotency-middleware.js';
import { gatewaySignatureMiddleware } from '../../application/middleware/gateway-signature-middleware.js';

/**
 * Rotas do IAM Service: autenticação, gestão cadastral e auditoria.
 */
export function createIamRouter(): Router {
  const router = Router();
  const authCtrl = new AuthController();
  const adminCtrl = new AdminController();

  router.post('/auth/login', authCtrl.login.bind(authCtrl));
  router.post('/auth/register', authCtrl.register.bind(authCtrl));
  router.post('/auth/refresh', authCtrl.refresh.bind(authCtrl));
  router.post('/auth/logout', authMiddleware, authCtrl.logout.bind(authCtrl));
  router.get('/auth/me', authMiddleware, authCtrl.me.bind(authCtrl));

  const adminOnly = [authMiddleware, requireRole('ADMIN')];
  router.get('/admin/users', ...adminOnly, adminCtrl.listUsers.bind(adminCtrl));
  router.post('/admin/users', ...adminOnly, adminCtrl.createUser.bind(adminCtrl));
  router.patch('/admin/users/:id/status', ...adminOnly, adminCtrl.setUserStatus.bind(adminCtrl));
  router.get('/admin/audit', ...adminOnly, adminCtrl.listAudit.bind(adminCtrl));

  return router;
}

/**
 * Rotas do Catalog & Inventory Service: catálogo, reservas de assentos e gestão do organizador.
 */
export function createCatalogRouter(): Router {
  const router = Router();
  const catalogCtrl = new CatalogController();
  const organizerCtrl = new OrganizerController();

  router.get('/catalog/events', catalogCtrl.getEvents.bind(catalogCtrl));
  router.get('/catalog/events/:id', catalogCtrl.getEvent.bind(catalogCtrl));
  router.get('/catalog/sessions/:sessionId/seats', catalogCtrl.getSeats.bind(catalogCtrl));
  router.post('/seats/reserve', authMiddleware, catalogCtrl.reserveSeat.bind(catalogCtrl));
  router.post('/seats/release', authMiddleware, catalogCtrl.releaseSeat.bind(catalogCtrl));

  const organizerOnly = [authMiddleware, requireRole('ORGANIZER', 'ADMIN')];
  router.get('/organizer/events', ...organizerOnly, organizerCtrl.listEvents.bind(organizerCtrl));
  router.post('/organizer/events', ...organizerOnly, organizerCtrl.createEvent.bind(organizerCtrl));
  router.patch('/organizer/events/:id/status', ...organizerOnly, organizerCtrl.updateEventStatus.bind(organizerCtrl));
  router.get('/organizer/events/:id/sales', ...organizerOnly, organizerCtrl.eventSales.bind(organizerCtrl));
  router.post('/organizer/events/:id/sessions', ...organizerOnly, organizerCtrl.createSession.bind(organizerCtrl));
  router.post('/organizer/sessions/:id/lots', ...organizerOnly, organizerCtrl.createLot.bind(organizerCtrl));
  router.post('/organizer/lots/:id/seat-map', ...organizerOnly, organizerCtrl.createSeatMap.bind(organizerCtrl));
  router.patch('/organizer/seats/:id/block', ...organizerOnly, organizerCtrl.setSeatBlocked.bind(organizerCtrl));

  return router;
}

/**
 * Rotas do Orders & Checkout Service: pedidos, pagamento e webhook do gateway.
 */
export function createOrdersRouter(): Router {
  const router = Router();
  const checkoutCtrl = new CheckoutController();

  router.post('/orders/checkout', authMiddleware, idempotencyMiddleware, checkoutCtrl.checkout.bind(checkoutCtrl));
  router.get('/orders', authMiddleware, checkoutCtrl.listMyOrders.bind(checkoutCtrl));
  router.get('/orders/:id', authMiddleware, checkoutCtrl.getOrder.bind(checkoutCtrl));
  router.post('/orders/:id/cancel', authMiddleware, checkoutCtrl.cancelOrder.bind(checkoutCtrl));
  router.post('/orders/:id/pay', authMiddleware, idempotencyMiddleware, checkoutCtrl.startPayment.bind(checkoutCtrl));
  router.post('/payments/webhook', gatewaySignatureMiddleware, checkoutCtrl.paymentWebhook.bind(checkoutCtrl));

  return router;
}

/**
 * Rotas do Ticketing & Dispatch Service: ingressos, PDF e check-in de portaria.
 */
export function createTicketingRouter(): Router {
  const router = Router();
  const ticketCtrl = new TicketController();

  router.get('/tickets', authMiddleware, ticketCtrl.getMyTickets.bind(ticketCtrl));
  router.post('/tickets/checkin', authMiddleware, requireRole('OPERATOR', 'ADMIN'), ticketCtrl.checkin.bind(ticketCtrl));
  router.get('/tickets/:id', authMiddleware, ticketCtrl.getTicketById.bind(ticketCtrl));
  router.get('/tickets/:id/pdf', authMiddleware, ticketCtrl.downloadPdf.bind(ticketCtrl));

  return router;
}

/**
 * Rotas do Analytics Service: ingestão de telemetria e painel.
 */
export function createAnalyticsRouter(): Router {
  const router = Router();
  const analyticsCtrl = new AnalyticsController();

  router.get('/analytics/dashboard', authMiddleware, requireRole('ADMIN', 'OPERATOR', 'ORGANIZER'), analyticsCtrl.getDashboard.bind(analyticsCtrl));
  router.post('/analytics/telemetry', optionalAuthMiddleware, analyticsCtrl.recordTelemetry.bind(analyticsCtrl));

  return router;
}

/**
 * Todas as rotas num único processo, usado no modo de desenvolvimento (src/index.ts).
 */
export function createApiRouter(): Router {
  const router = Router();
  router.use(createIamRouter());
  router.use(createCatalogRouter());
  router.use(createOrdersRouter());
  router.use(createTicketingRouter());
  router.use(createAnalyticsRouter());
  return router;
}
