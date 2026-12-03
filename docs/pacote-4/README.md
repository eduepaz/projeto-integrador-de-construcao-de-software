# Pacote 4 – Produto Completo
**Projeto Integrador de Construção de Software – 2026/2**  
**PUCRS – Escola Politécnica**  
**Plataforma PulsePass: Bilhetagem, Reserva e Acesso para Megaeventos**

Este diretório reúne o índice do Pacote 4. O enunciado pede o link do repositório com o produto completo e a documentação dos Pacotes 1 e 2 atualizada.

- **Repositório:** https://github.com/eduepaz/projeto-integrador-de-construcao-de-software
- **Código do produto:** [`app_build/`](../../app_build/)
- **Guia de arquitetura e execução:** [`app_build/docs/ARCHITECTURE.md`](../../app_build/docs/ARCHITECTURE.md)
- **Documentação atualizada:** [Pacote 1](../pacote-1/README.md) e [Pacote 2](../pacote-2/README.md); a especificação técnica tem uma seção nova, [11. Pacote 4](../../production_artifacts/Technical_Specification.md#11-pacote-4-produto-completo-e-mudanças-em-relação-ao-pacote-2), com as mudanças de desenho e o motivo de cada uma.

## Requisitos do enunciado e onde estão

### Frentes funcionais

| Frente | Requisito | Implementação |
| :--- | :--- | :--- |
| Identidade e Governança | JWT com refresh tokens em chave-valor | Keycloak emite tokens RS256; o refresh token fica no Redis sob um id de sessão (`auth-use-case.ts`) |
| | RBAC (Cliente, Organizador, Operador, Admin) | Papéis do realm validados em cada serviço (`auth-middleware.ts`) |
| | Auditoria de credenciais e gestão de organizadores | `auditoria_logs`, telas Usuários e Auditoria (`user-admin-use-case.ts`) |
| Inventário e Concorrência | Lotes e mapas de assentos | Área do organizador e `organizer-use-case.ts` |
| | Catálogo de alta leitura | Cache-aside no Redis (`catalog-query-use-case.ts`) |
| | Alocação e devolução atômicas | Lock Redis + `UPDATE` condicional; worker de expiração publica `reservation.expired` (`seat-reservation-use-case.ts`) |
| Transações e Checkout | FSM (Criado, Reservado, Aguardando, Pago, Expirado) | `order-fsm.ts`, usada em checkout, pagamento, webhook e expiração |
| | Idempotency-Key | Redis com janela de 24h no checkout e no pagamento (`idempotency-middleware.ts`) |
| | Transactional Outbox + simulador de gateway | `outbox.ts`, `outbox-publisher.ts` (SKIP LOCKED), contêiner `payment-gateway` |
| Mensageria e Despacho | Consumo de pagamentos confirmados | Consumidor `ticketing-group` (`ticket-issuance-use-case.ts`) |
| | PDF com carimbo de tempo e QR Code | `GET /tickets/:id/pdf` (`ticket-pdf.ts`) |
| | Disparo multicanal e tela em tempo real | E-mail com PDF (`notification-dispatcher.ts`, Mailhog) e WebSocket por usuário (`realtime-service`) |
| Análise e Operações | Ingestão e agregação contínua | `telemetry.events` + consumidor `analytics-group` (`metricas_diarias`) |
| | Painel de métricas em tempo real | Telas de Operação e Admin, atualizadas pelo feed do WebSocket |
| | CI/CD e Docker Compose | `.github/workflows/ci.yml` e `app_build/docker-compose.yml` |

### Arquitetura e testes

| Aspecto | Implementação |
| :--- | :--- |
| Microsserviços | `iam`, `catalog`, `orders`, `ticketing`, `analytics`, `realtime`, cada um em seu contêiner |
| Provedor de identidade | Keycloak 24 com realm importado (`app_build/infrastructure/keycloak/`) |
| Kafka | 5 tópicos, produtor idempotente com `acks=all`, chave por agregado |
| Escrita dupla e idempotência no consumo | Outbox na mesma transação; `processed_events` gravado na mesma transação do efeito |
| C4 níveis 1, 2 e 3 | Especificação técnica, Seção 2 |
| Testes unitários (>= 70% de domínio) | 114 testes, 96,2% de linhas; FSM 100% |
| Integração com Testcontainers | PostgreSQL, Kafka e Redis reais (`src/tests/integration`) |
| Teste de carga (bônus) | `app_build/load-tests/flash-crowd.js` (k6) |
| GCS | Especificação técnica, Seção 6; Pacote 4 desenvolvido em `feature/pacote-4-produto-completo` |

## Como executar

```bash
cd app_build
docker compose up -d --build
# SPA em http://localhost:5173 (contas de demonstração na tela de login, senha pulsepass123)

npm ci
npm run lint
npm run test:coverage --workspace=backend
npm run test:integration --workspace=backend   # requer Docker
npm run load:test                              # requer o compose no ar
```

## Roteiro de demonstração

1. Entrar como `lucas@cliente.com`, abrir a Final Libertadores, selecionar dois assentos e reservar. Em outra janela anônima, o mapa mostra os assentos como reservados na hora.
2. Continuar para o checkout, pagar com PIX e acompanhar a tela de processamento até o ingresso. O comprovante e o PDF chegam em http://localhost:8025.
3. Repetir com cartão de final 0002 para ver a recusa e a nova tentativa.
4. Entrar como `portaria@arenapoa.com.br`, colar o código de resgate do ingresso no painel de portaria: a primeira leitura libera, a segunda é negada.
5. Entrar como `organizador@arenapoa.com.br`, criar um evento com lote e mapa e publicar; ele aparece no catálogo.
6. Entrar como `admin@pulsepass.com` para ver métricas, usuários e a auditoria dos logins feitos acima.
7. Em http://localhost:8080 (Kafka UI), conferir as mensagens de cada tópico e os grupos consumidores.
