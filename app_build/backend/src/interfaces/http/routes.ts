import { Router } from 'express';
import { AuthController } from './controllers/auth-controller.js';
import { CatalogController } from './controllers/catalog-controller.js';
import { CheckoutController } from './controllers/checkout-controller.js';
import { TicketController } from './controllers/ticket-controller.js';
import { AnalyticsController } from './controllers/analytics-controller.js';
import { OrganizerController } from './controllers/organizer-controller.js';
import { authMiddleware, optionalAuthMiddleware, requireRole } from '../../application/middleware/auth-middleware.js';
import { AdminController } from './controllers/admin-controller.js';
import { idempotencyMiddleware } from '../../application/middleware/idempotency-middleware.js';
import { gatewaySignatureMiddleware } from '../../application/middleware/gateway-signature-middleware.js';

export function createApiRouter(): Router {
  const router = Router();

  const authCtrl = new AuthController();
  const catalogCtrl = new CatalogController();
  const checkoutCtrl = new CheckoutController();
  const ticketCtrl = new TicketController();
  const analyticsCtrl = new AnalyticsController();
  const organizerCtrl = new OrganizerController();
  const adminCtrl = new AdminController();

  // Rotas de Autenticação
  router.post('/auth/login', authCtrl.login.bind(authCtrl));
  router.post('/auth/register', authCtrl.register.bind(authCtrl));
  router.post('/auth/refresh', authCtrl.refresh.bind(authCtrl));
  router.post('/auth/logout', authMiddleware, authCtrl.logout.bind(authCtrl));
  router.get('/auth/me', authMiddleware, authCtrl.me.bind(authCtrl));

  // Rotas de Administração (gestão cadastral e auditoria de credenciais)
  const adminOnly = [authMiddleware, requireRole('ADMIN')];
  router.get('/admin/users', ...adminOnly, adminCtrl.listUsers.bind(adminCtrl));
  router.post('/admin/users', ...adminOnly, adminCtrl.createUser.bind(adminCtrl));
  router.patch('/admin/users/:id/status', ...adminOnly, adminCtrl.setUserStatus.bind(adminCtrl));
  router.get('/admin/audit', ...adminOnly, adminCtrl.listAudit.bind(adminCtrl));

  // Rotas do Catálogo & Concorrência de Assentos
  router.get('/catalog/events', catalogCtrl.getEvents.bind(catalogCtrl));
  router.get('/catalog/events/:id', catalogCtrl.getEvent.bind(catalogCtrl));
  router.get('/catalog/sessions/:sessionId/seats', catalogCtrl.getSeats.bind(catalogCtrl));
  router.post('/seats/reserve', authMiddleware, catalogCtrl.reserveSeat.bind(catalogCtrl));
  router.post('/seats/release', authMiddleware, catalogCtrl.releaseSeat.bind(catalogCtrl));

  // Rotas do Organizador (gestão de eventos, lotes e mapas de assentos)
  const organizerOnly = [authMiddleware, requireRole('ORGANIZER', 'ADMIN')];
  router.get('/organizer/events', ...organizerOnly, organizerCtrl.listEvents.bind(organizerCtrl));
  router.post('/organizer/events', ...organizerOnly, organizerCtrl.createEvent.bind(organizerCtrl));
  router.patch('/organizer/events/:id/status', ...organizerOnly, organizerCtrl.updateEventStatus.bind(organizerCtrl));
  router.get('/organizer/events/:id/sales', ...organizerOnly, organizerCtrl.eventSales.bind(organizerCtrl));
  router.post('/organizer/events/:id/sessions', ...organizerOnly, organizerCtrl.createSession.bind(organizerCtrl));
  router.post('/organizer/sessions/:id/lots', ...organizerOnly, organizerCtrl.createLot.bind(organizerCtrl));
  router.post('/organizer/lots/:id/seat-map', ...organizerOnly, organizerCtrl.createSeatMap.bind(organizerCtrl));
  router.patch('/organizer/seats/:id/block', ...organizerOnly, organizerCtrl.setSeatBlocked.bind(organizerCtrl));

  // Rotas de Checkout & Pedidos (Idempotência RFC 7231 obrigatória no Checkout)
  router.post(
    '/orders/checkout',
    authMiddleware,
    idempotencyMiddleware,
    checkoutCtrl.checkout.bind(checkoutCtrl)
  );
  router.get('/orders', authMiddleware, checkoutCtrl.listMyOrders.bind(checkoutCtrl));
  router.get('/orders/:id', authMiddleware, checkoutCtrl.getOrder.bind(checkoutCtrl));
  router.post('/orders/:id/cancel', authMiddleware, checkoutCtrl.cancelOrder.bind(checkoutCtrl));
  router.post('/orders/:id/pay', authMiddleware, idempotencyMiddleware, checkoutCtrl.startPayment.bind(checkoutCtrl));
  router.post('/payments/webhook', gatewaySignatureMiddleware, checkoutCtrl.paymentWebhook.bind(checkoutCtrl));

  // Rotas de Ingressos & Validação de Portaria (< 300ms)
  router.get('/tickets', authMiddleware, ticketCtrl.getMyTickets.bind(ticketCtrl));
  router.get('/tickets/:id', authMiddleware, ticketCtrl.getTicketById.bind(ticketCtrl));
  router.get('/tickets/:id/pdf', authMiddleware, ticketCtrl.downloadPdf.bind(ticketCtrl));
  router.post(
    '/tickets/checkin',
    authMiddleware,
    requireRole('OPERATOR', 'ADMIN'),
    ticketCtrl.checkin.bind(ticketCtrl)
  );

  // Rotas de Telemetria & Analytics
  router.get('/analytics/dashboard', authMiddleware, requireRole('ADMIN', 'OPERATOR', 'ORGANIZER'), analyticsCtrl.getDashboard.bind(analyticsCtrl));
  router.post('/analytics/telemetry', optionalAuthMiddleware, analyticsCtrl.recordTelemetry.bind(analyticsCtrl));

  return router;
}
