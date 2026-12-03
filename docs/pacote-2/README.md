# Pacote 2 – Arquitetura e Infraestrutura de Desenvolvimento
**Projeto Integrador de Construção de Software – 2026/2**  
**PUCRS – Escola Politécnica**  
**Plataforma PulsePass: Bilhetagem, Reserva e Acesso para Megaeventos**  

Este diretório contém o índice temático e o registro dos entregáveis correspondentes ao **Pacote 2**, em estrita conformidade com o enunciado oficial da disciplina:

---

## Estrutura dos Entregáveis do Pacote 2

A especificação técnica integral, diagramas C4 (Níveis 1, 2 e 3), modelagem de dados relacional (DER), topologia e schemas do Kafka, desenho esquemático da pipeline CI/CD e processo de GCS estão detalhados em:

👉 **[`production_artifacts/Technical_Specification.md`](../../production_artifacts/Technical_Specification.md)**

Abaixo está o sumário temático de cada um dos cinco tópicos obrigatórios exigidos no Pacote 2:

### 1. Descrição da Arquitetura no Modelo C4
- **C4 Nível 1 – Diagrama de Contexto de Sistema:** Fronteiras da plataforma PulsePass, 4 personas de usuários (Comprador, Organizador, Operador de Portaria e Administrador) e sistemas externos integrados (Gateway de Pagamentos, Serviço de Mensageria/E-mails e Provedor OIDC/Keycloak).
- **C4 Nível 2 – Diagrama de Contêineres:** Microsserviços `iam-service`, `catalog-service`, `orders-service`, `ticketing-service`, `analytics-service` e `realtime-service` (WebSocket), SPA servida pelo Nginx que também é o API gateway, Keycloak, PostgreSQL compartilhado com dono por tabela, Redis, Kafka KRaft, simulador de gateway de pagamento e Mailhog. Atualizado no Pacote 4 para refletir o `docker-compose.yml` real.
- **C4 Nível 3 – Diagrama de Componentes:** Componentes internos do **orders-service** (controller, middlewares de autenticação, idempotência e assinatura, casos de uso, FSM, consumidor de reservas e worker do outbox), do **catalog-service** (lock Redis, worker de expiração, consumidor do inventário, cache) e do **ticketing-service** (emissão, check-in, PDF e notificações).
- **Detalhamento:** **[Seção 2 da Especificação Técnica](../../production_artifacts/Technical_Specification.md#2-arquitetura-de-software-no-modelo-c4)**.

### 2. Modelo de Dados Conceitual e Físico
- **Diagrama Entidade-Relacionamento (DER):** Tabelas `usuarios`, `auditoria_logs`, `eventos`, `sessoes`, `lotes`, `assentos`, `reservas` (projeção), `pedidos`, `itens_pedido`, `pagamentos`, `outbox_events`, `ingressos`, `checkin_logs`, `notificacoes`, `metricas_diarias` e `processed_events`, com o serviço dono de cada uma.
- **Integridade Referencial e Tipagem Estrita:** Uso de UUIDs v4, carimbos `timestamptz` UTC, chaves estrangeiras indexadas, restrições de unicidade (`UNIQUE(idempotency_key)`) e payload JSONB para eventos de domínio.
- **Detalhamento:** **[Seção 3 da Especificação Técnica](../../production_artifacts/Technical_Specification.md#3-modelo-de-dados-conceitual-e-físico)**.

### 3. Estrutura de Mensageria e Streaming com Apache Kafka
- **Topologia de Tópicos e Partições:** Definição dos tópicos centrais (`reservations.events`, `orders.events`, `payments.events`, `tickets.events`, `telemetry.events`), fatores de partição (6 a 12 partições), retenção e chaves de particionamento baseadas em chaves de agregados (`order_id`, `seat_id`, `ticket_id`).
- **Mitigação do Dual-Write Dilemma:** Aplicação mandatória do padrão **Transactional Outbox**, onde a alteração de estado do pedido e o registro na tabela `outbox_events` ocorrem na mesma transação ACID no PostgreSQL, sendo despachados pelo worker assíncrono com `acks=all`.
- **Consumo Idempotente:** Mecanismo de desduplicação através da tabela relacional `processed_events`.
- **Schemas Estruturados:** Definição com payloads JSON baseados no padrão CloudEvents.
- **Detalhamento:** **[Seção 4 da Especificação Técnica](../../production_artifacts/Technical_Specification.md#4-estrutura-de-mensageria-e-streaming-com-apache-kafka)**.

### 4. Descrição Esquemática da Pipeline de Desenvolvimento (CI/CD)
- **Fluxo Automatizado (GitHub Actions / GitLab CI):** Esteira dividida em 5 estágios:
  1. *Lint e Type-Checking* (ESLint e TypeScript).
  2. *Testes Unitários* (Vitest, limite de 70% de cobertura em domínio e aplicação).
  3. *Testes de Integração com Testcontainers* (PostgreSQL, Kafka e Redis reais em contêineres descartáveis).
  4. *Build de Imagens OCI e Scan de Segurança* (multi-stage e Trivy bloqueando CVE alta/crítica).
  5. *Validação do `docker-compose.yml`*.
- **Detalhamento:** **[Seção 5 da Especificação Técnica](../../production_artifacts/Technical_Specification.md#5-pipeline-de-desenvolvimento-e-automação-cicd)**.

### 5. Processo de Gerenciamento da Configuração de Software (GCS)
- **Estratégia de Ramificação (Gitflow Adaptado):** Branches estruturadas (`main`, `develop`, `feature/*`, `bugfix/*`, `hotfix/*`).
- **Políticas de Pull Request e Branch Protection:** Bloqueio de commits diretos nas branches protegidas, revisão de código (Peer Review) obrigatória e bloqueio de merge sem aprovação dos testes automatizados.
- **Padrão de Commits e Versionamento:** Adesão integral ao *Conventional Commits* e *Semantic Versioning 2.0.0* (SemVer).
- **Detalhamento:** **[Seção 6 da Especificação Técnica](../../production_artifacts/Technical_Specification.md#6-processo-de-gerenciamento-da-configuração-de-software-gcs)**.

---

## Validação e Conformidade da Implementação (atualizado no Pacote 4)

- **Testes unitários:** 114 testes em 16 arquivos (`npm run test:coverage` no backend).
- **Cobertura de domínio e aplicação:** 96,2% das linhas; `order-fsm.ts` com 100% de linhas e branches (meta do enunciado: 70%).
- **Testes de integração:** `src/tests/integration` com Testcontainers de PostgreSQL 16, Redis 7 e Kafka KRaft (`npm run test:integration`).
- **Lint e tipos:** ESLint e `tsc --noEmit` sem erros no backend e no frontend.
- **Compose:** 16 serviços em `app_build/docker-compose.yml`, validados com `docker compose config`.
- **CI/CD:** `.github/workflows/ci.yml` com os 5 estágios acima.
