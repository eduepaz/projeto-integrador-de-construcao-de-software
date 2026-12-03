# PulsePass: Guia de Arquitetura e Execução (Pacote 4)

## 1. Visão geral

O backend é um único projeto TypeScript (`backend/`) que gera uma imagem Docker com seis entrypoints, um por microsserviço. Cada serviço roda no próprio contêiner, expõe só as rotas da sua frente e publica pelo outbox apenas os eventos dos seus agregados.

| Serviço | Entrypoint | Rotas | Trabalho em segundo plano |
| :--- | :--- | :--- | :--- |
| iam-service | `src/services/iam-service.ts` | `/auth/*`, `/admin/*` | - |
| catalog-service | `src/services/catalog-service.ts` | `/catalog/*`, `/seats/*`, `/organizer/*` | outbox (Reservation), expiração de reservas, consumidor `inventory-group` |
| orders-service | `src/services/orders-service.ts` | `/orders/*`, `/payments/webhook` | outbox (Order, Payment), consumidor `orders-group` |
| ticketing-service | `src/services/ticketing-service.ts` | `/tickets/*` | outbox (Ticket), consumidores `ticketing-group` e `notification-group` |
| analytics-service | `src/services/analytics-service.ts` | `/analytics/*` | consumidor `analytics-group` |
| realtime-service | `src/services/realtime-service.ts` | `/ws` | consumidor `realtime-<host>` |

`src/index.ts` sobe tudo num único processo e é usado só em desenvolvimento (`npm run dev`).

## 2. Camadas do código (`backend/src`)

- `domain/`: `OrderStateMachine`, `SeatLockManager` (SET NX PX no Redis) e `HmacTicketSigner`.
- `application/`: casos de uso, consumidores de eventos, middlewares (autenticação, idempotência, assinatura do gateway), outbox e erros de aplicação.
- `infrastructure/`: PostgreSQL, Redis, Kafka (produtor, consumidor, worker do outbox), Keycloak, gateway de pagamento, PDF, e-mail e WebSocket.
- `interfaces/http/`: controllers e roteadores por serviço.
- `services/`: composição de cada microsserviço.
- `gateway-simulator/`: simulador do adquirente externo.

## 3. Fluxo de compra

1. `POST /seats/reserve`: lock no Redis e `UPDATE assentos ... WHERE status = 'AVAILABLE'` com `reservation.created` no outbox.
2. O orders-service consome `reservations.events` e grava a reserva na projeção `reservas`.
3. `POST /orders/checkout` (Idempotency-Key): valida a reserva na projeção, cria o pedido `RESERVADO` com o preço do inventário.
4. `POST /orders/:id/pay` (Idempotency-Key): pedido em `AGUARDANDO_PAGAMENTO`, cobrança no gateway simulado.
5. O gateway chama `POST /payments/webhook` com HMAC; o pedido vai a `PAGO` e `payment.approved` entra no outbox.
6. O ticketing emite os ingressos, o inventário marca os assentos como `SOLD`, as notificações enviam os e-mails e o realtime avisa o navegador.
7. Sem pagamento em 10 minutos, o worker de expiração devolve o assento e publica `reservation.expired`; o orders-service leva o pedido a `EXPIRADO`.

## 4. Execução

### Ambiente completo (Docker Compose)
```bash
cd app_build
docker compose up -d --build
```
- SPA e API gateway: http://localhost:5173
- Keycloak: http://localhost:8085 (admin / admin)
- Kafka UI: http://localhost:8080
- Mailhog: http://localhost:8025
- Gateway de pagamento simulado: http://localhost:4000

Contas de demonstração (senha `pulsepass123`): `lucas@cliente.com`, `organizador@arenapoa.com.br`, `portaria@arenapoa.com.br`, `admin@pulsepass.com`.

### Desenvolvimento local
```bash
cd app_build
cp .env.example .env
docker compose up -d postgres redis kafka kafka-init-topics keycloak mailhog
npm install
npm run dev --workspace=backend          # todos os serviços em um processo, porta 3000
npm run dev:gateway --workspace=backend  # simulador do gateway, porta 4000
npm run dev --workspace=frontend         # Vite em http://localhost:5173 (proxy para a porta 3000)
```

### Testes
```bash
npm run lint
npm run test:coverage --workspace=backend     # unitários, limite de 70%
npm run test:integration --workspace=backend  # Testcontainers (precisa de Docker)
npm run load:test                             # k6, com o compose no ar
```
