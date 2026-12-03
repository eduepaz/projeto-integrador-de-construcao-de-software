# Technical Specification: PulsePass (Pacote 2, atualizada no Pacote 4)
**Documento de Especificação Técnica e Entregáveis do Pacote 2: Arquitetura e Infraestrutura de Desenvolvimento, revisado para refletir o produto completo do Pacote 4**  
**Projeto Integrador de Construção de Software – 2026/2**  
**Pontifícia Universidade Católica do Rio Grande do Sul (PUCRS) – Escola Politécnica**  
**Autor:** The Autonomous Development Team (@pm - Product Manager & Lead Architect)  
**Status:** Aprovado pelo Usuário | Atualizado em 02/12/2026 para o Pacote 4 (produto completo). As mudanças em relação ao Pacote 2 estão resumidas na [Seção 11](#11-pacote-4-produto-completo-e-mudanças-em-relação-ao-pacote-2).  

---

## Sumário Executivo (Executive Summary)

O **PulsePass** é uma plataforma distribuída de alta disponibilidade e baixa latência concebida para gerenciar bilhetagem, reserva atômica concorrente e controle de acesso em tempo real para megaeventos esportivos e culturais (estádios, festivais e convenções). O desafio central do domínio reside na absorção de tráfego em rajadas súbitas (*flash crowd traffic*), com dezenas de milhares de usuários disputando simultaneamente um inventário limitado de assentos.

O presente documento consolida formalmente as especificações de engenharia e os entregáveis obrigatórios do **Pacote 2 – Arquitetura e Infraestrutura de Desenvolvimento**, fornecendo os alicerces estruturais para o ciclo de desenvolvimento:

1. **Arquitetura C4 (Níveis 1, 2 e 3):** Decomposição sistêmica formal abrangendo o diagrama de contexto de sistema (Nível 1), o diagrama de contêineres e topologia física (Nível 2) e o detalhamento de componentes internos dos microsserviços críticos de *Checkout* e *Inventário* (Nível 3).
2. **Modelo de Dados Conceitual e Físico (DER):** Modelagem relacional estrita no PostgreSQL com garantia de integridade referencial, isolamento multi-tenant por microsserviço (*Database-per-Service*), tipagem e índices para consultas de alta performance.
3. **Topologia de Mensageria e Streaming com Apache Kafka:** Estrutura particionada de tópicos, garantias de ordenação causal por chave agregada, mitigação rigorosa do *Dual-Write Dilemma* via padrão **Transactional Outbox** relacional e desduplicação de eventos (*Idempotent Consumer*).
4. **Pipeline Automatizada de CI/CD (GitHub Actions / GitLab CI):** Esteira automatizada de entrega contínua com validação estática (lint), suíte de testes unitários de máquinas de estados ($\ge 70\%$ de cobertura de domínio), testes de integração ponta a ponta com **Testcontainers** reais (PostgreSQL, Kafka e Redis) e auditoria de vulnerabilidades em contêineres.
5. **Processo de Gerenciamento da Configuração de Software (GCS):** Estratégia de ramificação com Gitflow adaptado, políticas de Pull Request com *Branch Protection*, convenção *Conventional Commits* e versionamento semântico (*SemVer*).

---

## 1. Requisitos do Sistema & Restrições de Engenharia

O sistema foi decomposto funcionalmente em cinco frentes autônomas, projetadas com baixo acoplamento e alta coesão:

| Foco Funcional | Módulo de Domínio | Responsabilidade Primária | Restrição de Engenharia |
| :--- | :--- | :--- | :--- |
| **Identidade e Governança** | **IAM Service** | Autenticação delegada ao **Keycloak** (OIDC). Access token RS256 validado em cada serviço pelo JWKS do realm; refresh token guardado no Redis sob um id de sessão opaco; RBAC (*Cliente*, *Organizador*, *Operador*, *Admin*); auditoria de credenciais e gestão cadastral de organizadores. | Tokens criptograficamente verificáveis de forma distribuída pelos gateways e serviços sem chamadas síncronas de validação. |
| **Inventário e Concorrência** | **Catalog & Inventory Service** | Gestão de eventos, sessões e assentos matriciais (setores numerados e pista). Alocação atômica de assentos via locks distribuídos e devolução automática pós-timeout. | **Zero Overselling:** Nenhuma poltrona pode ser vendida em duplicidade. Latência de leitura no catálogo p95 < 100ms sob 2.000 RPS. |
| **Transações e Checkout** | **Orders & Checkout Service** | Máquina de Estados Finitos (FSM) do pedido, suporte a `Idempotency-Key` (RFC 7231) e persistência transacional com **Transactional Outbox**. | **Atomicidade ACID:** O estado do pedido e o evento no Outbox são persistidos na mesma transação PostgreSQL (`COMMIT`). |
| **Emissão e Portaria** | **Ticketing & Dispatch Service** | Consumo assíncrono de pagamentos, geração de ingressos em PDF com QR Code assinado (HMAC-SHA256) e validação de catraca. | Validação de check-in na portaria com resposta em menos de 300ms, prevenindo fraudes e clonagem de ingressos. |
| **Telemetria e Operações** | **Analytics & Operations** | Ingestão e agregação contínua de eventos de navegação, funil de conversão e telemetria operacional com orquestração Docker Compose unificada. | Coleta assíncrona desacoplada do fluxo crítico do usuário via streaming em tópicos dedicados do Kafka. |

### Requisitos Não-Funcionais Críticos (RNF)
- **RNF-01 (Consistência Estrita):** Impossibilidade física de venda duplicada (*Zero Overselling*). Duas barreiras: lock atômico no Redis (`SET seat:{id}:lock {user_id} NX PX 600000`) e `UPDATE assentos ... WHERE status = 'AVAILABLE'` no PostgreSQL, na mesma transação que grava o evento no outbox.
- **RNF-02 (Expiração Rigorosa de Reservas):** TTL de exatamente 10 minutos (600 segundos) para confirmação de pagamento. Timeout com desfazimento atômico e reabertura imediata do assento.
- **RNF-03 (Desacoplamento e Resiliência Assíncrona):** Eliminação de gargalos transacionais HTTP entre checkout e emissão de ingressos através de mensageria assíncrona Kafka.
- **RNF-04 (Idempotência Ponta a Ponta):** Proteção contra retentativas de pagamento duplicadas causadas por instabilidades de rede via chave única enviada no header `Idempotency-Key`.
- **RNF-05 (Mitigação do Dual-Write Dilemma):** A publicação de eventos no Kafka depende estritamente do padrão *Transactional Outbox*, eliminando eventos fantasmas ou eventos perdidos.

---

## 2. Arquitetura de Software no Modelo C4

O modelo C4 documenta a arquitetura de software em diferentes níveis de abstração visual: Contexto de Sistema (Nível 1), Contêineres de Execução (Nível 2) e Componentes Internos (Nível 3).

### 2.1 C4 - Nível 1: Diagrama de Contexto de Sistema

O diagrama de contexto estabelece o escopo da Plataforma PulsePass, suas fronteiras de software, os diferentes perfis de usuários humanos e as integrações com entidades externas.

```mermaid
flowchart TD
    subgraph Usuarios["Usuários da Plataforma PulsePass"]
        U1["Comprador / Fã<br>[Pessoa]<br>Explora eventos, seleciona assentos, realiza pagamentos e exibe ingressos."]
        U2["Organizador do Evento<br>[Pessoa]<br>Cadastra eventos, define lotes, configura mapa de assentos e acompanha receita."]
        U3["Operador de Portaria<br>[Pessoa]<br>Opera dispositivos móveis e catracas para validação ultrarrápida de QR Codes."]
        U4["Administrador da Plataforma<br>[Pessoa]<br>Supervisiona métricas, gerencia permissões e audita logs de conformidade."]
    end

    subgraph FronteiraPulsePass["Fronteira da Plataforma PulsePass"]
        SYS["Plataforma PulsePass<br>[Sistema de Software Distribuído]<br>Orquestra reservas atômicas, pedidos com idempotência, streaming de eventos e validação de acesso em tempo real."]
    end

    subgraph SistemasExternos["Sistemas Externos Integrados"]
        EXT_PAY["Gateway de Pagamento / Adquirente<br>[Sistema Externo, simulado pelo contêiner payment-gateway]<br>Processa transações financeiras (Cartão de Crédito e PIX) e envia webhooks assinados (HMAC-SHA256)."]
        EXT_MAIL["Serviço Transacional de E-mail<br>[Sistema Externo / SMTP, Mailhog em desenvolvimento]<br>Entrega comprovantes de pagamento e ingressos digitais em PDF."]
        EXT_IDP["Provedor de Identidade OIDC<br>[Keycloak 24]<br>Guarda credenciais, emite tokens RS256 e mantém usuários e papéis do realm pulsepass."]
    end

    U1 -->|"1. Navega eventos, reserva poltronas e efetua checkout (HTTPS)"| SYS
    U2 -->|"2. Publica novos eventos e acompanha dashboards de vendas (HTTPS)"| SYS
    U3 -->|"3. Escaneia QR Codes de ingressos na portaria (< 300ms)"| SYS
    U4 -->|"4. Monitora telemetria, gerencia papéis e audita o sistema (HTTPS)"| SYS

    SYS -->|"5. Autentica e delega validação de tokens JWT (OIDC/OAuth2)"| EXT_IDP
    SYS -->|"6. Envia ordens de cobrança e recebe callbacks de liquidação (REST/Webhooks)"| EXT_PAY
    SYS -->|"7. Dispara e-mails transacionais com comprovantes e bilhetes (SMTP/API)"| EXT_MAIL
```

---

### 2.2 C4 - Nível 2: Diagrama de Contêineres

O diagrama de contêineres descreve a divisão física de responsabilidades, as tecnologias adotadas, as fronteiras de rede e a comunicação síncrona e assíncrona entre clientes, gateways, microsserviços e sistemas de persistência. Todos os contêineres abaixo existem no `app_build/docker-compose.yml`.

```mermaid
flowchart TB
    subgraph ClientLayer["Camada de Cliente"]
        SPA["PulsePass Web SPA<br>[React 19 / TypeScript / Vite]<br>Compra, mapa de assentos em tempo real, áreas de organizador, operação (check-in) e admin."]
    end

    subgraph IngressLayer["Borda e Roteamento"]
        GW["frontend (Nginx)<br>[API Gateway + arquivos estáticos]<br>Serve a SPA e roteia /api/v1/* por prefixo, /ws e /health/:servico."]
    end

    subgraph ServiceLayer["Microsserviços (mesma imagem Node.js 22 / TypeScript / Express, um contêiner por serviço)"]
        SVC_IAM["iam-service<br>Login, cadastro, renovação e logout via Keycloak; gestão de usuários; auditoria."]
        SVC_CAT["catalog-service<br>Catálogo com cache, mapa de assentos, reservas (lock Redis + HELD), gestão do organizador, worker de expiração."]
        SVC_ORD["orders-service<br>FSM do pedido, Idempotency-Key, pagamento, webhook do gateway, projeção de reservas."]
        SVC_TICK["ticketing-service<br>Emissão de ingressos HMAC, PDF, check-in de portaria, envio de e-mails."]
        SVC_ANL["analytics-service<br>Ingestão de telemetria e agregação contínua de métricas."]
        SVC_WS["realtime-service<br>[ws]<br>Repassa eventos do Kafka para o navegador por usuário e por papel."]
    end

    subgraph External["Sistemas de apoio"]
        IDP["keycloak<br>[Keycloak 24, realm importado]"]
        PAYGW["payment-gateway<br>[simulador do adquirente]"]
        MAIL["mailhog<br>[SMTP de desenvolvimento]"]
    end

    subgraph StorageLayer["Persistência e Streaming"]
        PG[("postgres<br>[PostgreSQL 16]<br>Banco compartilhado; cada tabela tem um serviço dono da escrita")]
        REDIS[("redis<br>[Redis 7]<br>Locks de assento, Idempotency-Key 24h, refresh tokens, cache do catálogo")]
        KAFKA{{"kafka<br>[Apache Kafka KRaft]<br>reservations, orders, payments, tickets, telemetry"}}
        KUI["kafka-ui"]
    end

    SPA -->|"HTTPS / REST"| GW
    SPA <-->|"WebSocket /ws?token="| GW
    GW -->|"/api/v1/auth, /admin"| SVC_IAM
    GW -->|"/api/v1/catalog, /seats, /organizer"| SVC_CAT
    GW -->|"/api/v1/orders, /payments"| SVC_ORD
    GW -->|"/api/v1/tickets"| SVC_TICK
    GW -->|"/api/v1/analytics"| SVC_ANL
    GW -->|"/ws"| SVC_WS

    SVC_IAM -->|"OIDC password grant, Admin REST"| IDP
    SVC_CAT & SVC_ORD & SVC_TICK & SVC_ANL & SVC_WS -.->|"JWKS (validação RS256)"| IDP

    SVC_ORD -->|"POST /charges"| PAYGW
    PAYGW -->|"Webhook assinado"| SVC_ORD
    SVC_TICK -->|"SMTP"| MAIL

    SVC_IAM & SVC_CAT & SVC_ORD & SVC_TICK & SVC_ANL --> PG
    SVC_IAM & SVC_CAT & SVC_ORD --> REDIS

    SVC_CAT -->|"Outbox: reservations.events"| KAFKA
    SVC_ORD -->|"Outbox: orders.events, payments.events"| KAFKA
    SVC_TICK -->|"Outbox: tickets.events"| KAFKA
    SVC_ANL -->|"telemetry.events"| KAFKA
    KAFKA -->|"payments, orders"| SVC_CAT
    KAFKA -->|"reservations"| SVC_ORD
    KAFKA -->|"payments, tickets"| SVC_TICK
    KAFKA -->|"todos os tópicos"| SVC_ANL
    KAFKA -->|"reservations, orders, payments, tickets"| SVC_WS
    KUI --> KAFKA
```

---

### 2.3 C4 - Nível 3: Diagrama de Componentes (Microsserviços Críticos)

Detalhamos os componentes internos dos três serviços com mais regras de concorrência, transação e mensageria: **orders-service**, **catalog-service** e **ticketing-service**. Os nomes correspondem às classes em `app_build/backend/src`.

#### Componentes: orders-service (Pedidos, Checkout e Pagamento)

```mermaid
flowchart TD
    subgraph OrdersService["orders-service"]
        AUTH["authMiddleware + requireRole<br>[Middleware]<br>Valida o access token RS256 pelo JWKS do Keycloak."]
        IDEM["idempotencyMiddleware<br>[Middleware + Redis]<br>Idempotency-Key obrigatória no checkout e no pagamento; janela de 24h; resposta repetida com Idempotent-Replayed."]
        SIG["gatewaySignatureMiddleware<br>[Middleware]<br>Confere o HMAC-SHA256 do corpo do webhook."]
        CTRL["CheckoutController<br>[REST Controller]<br>POST /orders/checkout, GET /orders, GET /orders/:id, POST /orders/:id/pay, /cancel, POST /payments/webhook"]

        UC_CHECKOUT["CheckoutUseCase<br>Valida reservas na projeção local, usa o preço do inventário, cria o pedido RESERVADO."]
        UC_PAY["StartPaymentUseCase<br>RESERVADO -> AGUARDANDO_PAGAMENTO, registra pagamento PENDENTE e aciona o gateway."]
        UC_WEBHOOK["PaymentWebhookUseCase<br>PAGO, recusa ou estorno (pagamento após expiração)."]
        UC_CANCEL["CancelOrderUseCase / closeOrder<br>Encerra pedidos em CANCELADO ou EXPIRADO."]
        FSM["OrderStateMachine<br>[Domínio]"]
        CONSUMER["OrdersEventHandler<br>[Consumidor orders-group]<br>reservations.events: mantém a tabela reservas e expira pedidos de reservas devolvidas."]
        OUTBOX_APPEND["appendOutboxEvent<br>[Repositório]<br>Grava o evento na mesma transação."]
        WORKER["OutboxPublisherWorker<br>[Worker]<br>SELECT ... FOR UPDATE SKIP LOCKED dos agregados Order e Payment; publica com acks=all."]
    end

    CTRL --> AUTH --> IDEM
    CTRL --> SIG
    CTRL --> UC_CHECKOUT & UC_PAY & UC_WEBHOOK & UC_CANCEL
    UC_CHECKOUT & UC_PAY & UC_WEBHOOK & UC_CANCEL & CONSUMER --> FSM
    UC_CHECKOUT & UC_PAY & UC_WEBHOOK & UC_CANCEL & CONSUMER --> OUTBOX_APPEND
    OUTBOX_APPEND --> DB[("PostgreSQL: pedidos, itens_pedido, pagamentos, reservas, outbox_events")]
    WORKER --> DB
    WORKER -->|"orders.events, payments.events"| KAFKA{{"Kafka"}}
    KAFKA -->|"reservations.events"| CONSUMER
    UC_PAY -->|"POST /charges"| GWSIM["payment-gateway"]
```

#### Componentes: catalog-service (Catálogo, Inventário e Lock Concorrente)

```mermaid
flowchart TD
    subgraph CatalogService["catalog-service"]
        CAT_CTRL["CatalogController<br>[REST Controller]<br>GET /catalog/events, /catalog/events/:id, /catalog/sessions/:id/seats; POST /seats/reserve, /seats/release"]
        ORG_CTRL["OrganizerController<br>[REST Controller]<br>Eventos, sessões, lotes, mapa de assentos, bloqueio e vendas."]
        QUERY["CatalogQueryUseCase<br>Cache-aside no Redis (TTL 30 s)."]
        ORG["OrganizerUseCase<br>Verifica dono do evento, capacidade do lote e invalida o cache."]
        RESERVE["SeatReservationUseCase<br>reserve / release / expireOverdueHolds"]
        LOCK["SeatLockManager<br>[Domínio + Redis]<br>SET seat:{id}:lock NX PX 600000; liberação com script Lua."]
        JOB["SeatHoldExpiryWorker<br>[IntervalJob, 5 s]<br>Devolve assentos HELD vencidos com SKIP LOCKED."]
        INV["InventoryEventHandler<br>[Consumidor inventory-group]<br>payment.approved -> SOLD; order.cancelled/expired -> AVAILABLE."]
        WORKER["OutboxPublisherWorker<br>Agregado Reservation."]
    end

    CAT_CTRL --> QUERY & RESERVE
    ORG_CTRL --> ORG
    RESERVE --> LOCK --> REDIS[("Redis")]
    QUERY --> REDIS
    JOB --> RESERVE
    RESERVE & ORG & INV --> DB[("PostgreSQL: eventos, sessoes, lotes, assentos, outbox_events")]
    WORKER --> DB
    WORKER -->|"reservation.created / released / expired"| KAFKA{{"Kafka"}}
    KAFKA -->|"payments.events, orders.events"| INV
```

#### Componentes: ticketing-service (Emissão, PDF, Portaria e Notificações)

```mermaid
flowchart TD
    subgraph TicketingService["ticketing-service"]
        T_CTRL["TicketController<br>GET /tickets, /tickets/:id (QR Code), /tickets/:id/pdf; POST /tickets/checkin"]
        ISSUE["TicketIssuanceUseCase<br>[Consumidor ticketing-group]<br>Um ingresso HMAC-SHA256 por assento do pedido pago."]
        CHECKIN["CheckinValidationUseCase<br>Verificação HMAC, código de resgate, UPDATE condicional contra leitura dupla, checkin_logs."]
        NOTIFY["NotificationDispatcher<br>[Consumidor notification-group]<br>E-mail de comprovante e de ingresso com PDF anexo; registra em notificacoes."]
        PDF["renderTicketPdf<br>[pdfkit + qrcode]"]
        WORKER["OutboxPublisherWorker<br>Agregado Ticket."]
    end

    KAFKA{{"Kafka"}} -->|"payments.events"| ISSUE
    KAFKA -->|"payments.events, tickets.events"| NOTIFY
    T_CTRL --> CHECKIN & PDF
    NOTIFY --> PDF
    NOTIFY -->|"SMTP"| MAIL["mailhog"]
    ISSUE & CHECKIN & NOTIFY --> DB[("PostgreSQL: ingressos, checkin_logs, notificacoes, outbox_events")]
    WORKER --> DB
    WORKER -->|"ticket.issued / checked_in"| KAFKA
```

---

## 3. Modelo de Dados Conceitual e Físico

Na implementação, os microsserviços compartilham uma instância PostgreSQL, mas cada tabela tem um único serviço dono da escrita. Leituras de exibição que cruzam fronteiras (por exemplo, o nome do evento na lista de pedidos) usam joins somente leitura. O dado que o serviço de pedidos precisa do inventário para decidir algo (a reserva) chega por evento e fica na projeção `reservas`, sem consulta à tabela de outro serviço. Separar em bancos distintos exige só trocar a `DATABASE_URL` de cada contêiner e substituir os joins de exibição por chamadas ou projeções.

| Serviço dono | Tabelas |
| :--- | :--- |
| iam-service | `usuarios` (cópia local do Keycloak, mesmo id), `auditoria_logs` |
| catalog-service | `eventos`, `sessoes`, `lotes`, `assentos` |
| orders-service | `pedidos`, `itens_pedido`, `pagamentos`, `reservas` (projeção de `reservations.events`) |
| ticketing-service | `ingressos`, `checkin_logs`, `notificacoes` |
| analytics-service | `metricas_diarias` |
| todos | `outbox_events` (cada serviço publica só os próprios agregados), `processed_events` (por grupo de consumidores) |

Chaves primárias UUID v4, chaves estrangeiras indexadas e colunas `timestamptz` em UTC. O script completo está em `app_build/infrastructure/postgres/init-schemas.sql`.

### 3.1 Diagrama Entidade-Relacionamento (DER)

```mermaid
erDiagram
    USUARIO ||--o{ EVENTO : organiza
    USUARIO ||--o{ PEDIDO : realiza
    USUARIO ||--o{ AUDITORIA_LOG : gera
    USUARIO ||--o{ NOTIFICACAO : recebe

    EVENTO ||--|{ SESSAO : possui
    SESSAO ||--|{ LOTE : divide
    SESSAO ||--|{ ASSENTO : mapeia
    LOTE ||--o{ ASSENTO : precifica

    PEDIDO ||--|{ ITEM_PEDIDO : contem
    ITEM_PEDIDO }|--|| ASSENTO : referencia
    PEDIDO ||--o{ PAGAMENTO : liquida
    PEDIDO ||--o{ INGRESSO : gera
    INGRESSO ||--o{ CHECKIN_LOG : valida

    USUARIO {
        uuid id PK "Mesmo id do usuário no Keycloak"
        string nome "Sincronizado a cada login"
        string email UK "E-mail único"
        string role "CLIENT, ORGANIZER, OPERATOR, ADMIN"
        boolean ativo "Espelha enabled do Keycloak"
        timestamp criado_em
        timestamp atualizado_em
    }

    AUDITORIA_LOG {
        uuid id PK
        uuid usuario_id FK "Quem executou (nulo em login com falha)"
        string email "E-mail informado"
        string acao "LOGIN_SUCESSO, LOGIN_FALHA, LOGOUT, CADASTRO_CLIENTE, USUARIO_CRIADO, USUARIO_ATIVADO, USUARIO_DESATIVADO"
        string recurso "Alvo da ação"
        string ip "IP de origem"
        boolean sucesso
        timestamp criado_em
    }

    EVENTO {
        uuid id PK
        uuid organizador_id FK
        string titulo
        string descricao
        string local
        string banner_url
        string categoria
        string status "RASCUNHO, PUBLICADO, ENCERRADO"
        timestamp criado_em
    }

    SESSAO {
        uuid id PK
        uuid evento_id FK
        timestamp data_inicio
        timestamp data_fim
    }

    LOTE {
        uuid id PK
        uuid sessao_id FK
        string nome
        decimal preco_base
        int capacidade_total "Limite de assentos do mapa"
        int ingressos_vendidos "Somado pelo consumidor do inventário"
        timestamp inicio_vendas
        timestamp fim_vendas
    }

    ASSENTO {
        uuid id PK
        uuid sessao_id FK
        uuid lote_id FK
        string setor
        string linha
        int numero
        decimal preco
        string status "AVAILABLE, HELD, SOLD, BLOCKED"
        timestamp held_ate "Fim da reserva de 10 min"
        uuid reserved_by_user_id FK
    }

    RESERVA {
        uuid assento_id PK "Projeção do orders-service"
        uuid usuario_id
        uuid sessao_id
        decimal preco "Preço vindo do inventário"
        timestamp held_until
        string status "ATIVA, LIBERADA, EXPIRADA"
    }

    PEDIDO {
        uuid id PK
        uuid usuario_id FK
        string idempotency_key UK
        decimal valor_total
        string status "CRIADO, RESERVADO, AGUARDANDO_PAGAMENTO, PAGO, EXPIRADO, CANCELADO"
        timestamp expires_at "Fim da reserva mais antiga do pedido"
        timestamp criado_em
        timestamp atualizado_em
    }

    ITEM_PEDIDO {
        uuid id PK
        uuid pedido_id FK
        uuid assento_id FK
        decimal preco_unitario
    }

    PAGAMENTO {
        uuid id PK
        uuid pedido_id FK
        string gateway_transaction_id
        string metodo_pagamento "PIX, CARTAO_CREDITO"
        decimal valor
        string status "PENDENTE, APROVADO, RECUSADO, ESTORNADO"
        timestamp processado_em
    }

    INGRESSO {
        uuid id PK
        uuid pedido_id FK
        uuid assento_id FK
        uuid usuario_id FK
        string codigo_resgate UK "8 caracteres hexadecimais"
        text qr_code_signature "base64url(payload).hmac_sha256"
        string pdf_url "/api/v1/tickets/{id}/pdf"
        string status "VALIDO, UTILIZADO, CANCELADO"
        timestamp emitido_em
    }

    CHECKIN_LOG {
        uuid id PK
        uuid ingresso_id FK
        uuid operador_id FK
        timestamp lido_em
        string resultado "SUCESSO, INGRESSO_JA_UTILIZADO, ASSINATURA_INVALIDA, INGRESSO_CANCELADO"
        string dispositivo_id
    }

    NOTIFICACAO {
        uuid id PK
        uuid usuario_id FK
        string canal "EMAIL, WEBSOCKET"
        string tipo "COMPROVANTE_PAGAMENTO, INGRESSO_EMITIDO"
        string destinatario
        uuid referencia_id
        string status "ENVIADO, FALHOU"
        timestamp criado_em
    }

    OUTBOX_EVENTS {
        uuid id PK "Vira o id do CloudEvent"
        string aggregate_type "Reservation, Order, Payment, Ticket"
        uuid aggregate_id "Chave de partição no Kafka"
        string event_type
        jsonb payload
        boolean processed
        timestamp criado_em
        timestamp processado_em
    }

    PROCESSED_EVENTS {
        string event_id PK
        string consumer_group PK
        timestamp processed_at
    }

    METRICA_DIARIA {
        string metrica PK "Ex.: payment.approved, receita, telemetry.page_view"
        date dia PK
        decimal valor
    }
```

---

## 4. Estrutura de Mensageria e Streaming com Apache Kafka

O Apache Kafka funciona como o barramento de eventos (*Event Backbone*) da plataforma, permitindo o desacoplamento temporal, resiliência assíncrona e ordenação causal estrita.

### 4.1 Topologia de Tópicos e Chaves de Particionamento

Para preservar a ordem das transições de cada agregado, a chave de partição é sempre o id do agregado. No `docker-compose.yml` o fator de replicação é 1 (um único broker); em produção o desenho prevê 3 réplicas com `min.insync.replicas=2`.

| Tópico | Partições | Retenção | Chave | Produtor | Grupos consumidores |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `reservations.events` | 6 | 7 dias | `seat_id` | catalog-service (outbox) | `orders-group`, `analytics-group`, `realtime-*` |
| `orders.events` | 6 | 7 dias | `order_id` | orders-service (outbox) | `inventory-group`, `analytics-group`, `realtime-*` |
| `payments.events` | 6 | 14 dias | `order_id` | orders-service (outbox) | `inventory-group`, `ticketing-group`, `notification-group`, `analytics-group`, `realtime-*` |
| `tickets.events` | 6 | 30 dias | `ticket_id` | ticketing-service (outbox) | `notification-group`, `analytics-group`, `realtime-*` |
| `telemetry.events` | 12 | 3 dias | `session_id` | analytics-service (direto, sem outbox) | `analytics-group` |

Tipos de evento publicados (campo `type` do CloudEvent, prefixo `com.pulsepass.`): `reservation.created`, `reservation.released`, `reservation.expired`, `order.created`, `order.cancelled`, `order.expired`, `payment.requested`, `payment.approved`, `payment.declined`, `payment.refunded`, `ticket.issued`, `ticket.checked_in` e `telemetry.<nome>`.

A telemetria vai direto ao Kafka porque não altera estado no banco: não há escrita dupla a proteger. Os grupos `realtime-<host>` são um por réplica do realtime-service e leem só mensagens novas, já que repassam eventos ao navegador e não guardam estado.

---

### 4.2 Mitigação do Dual-Write Dilemma (Transactional Outbox Pattern)

O problema clássico do Dual-Write ocorre quando um microsserviço precisa alterar dados em seu banco relacional e publicar uma mensagem no broker. Se a escrita no banco tiver sucesso mas o broker falhar, o evento é perdido. Se a mensagem for enviada primeiro e o banco falhar, o sistema emite eventos fantasmas.

**Solução Arquitetural Obrigatória:**
1. **Transação Relacional Atômica:** Quando um pedido é atualizado ou criado, a escrita na tabela `orders` e a inserção do evento correspondente na tabela `outbox_events` ocorrem na **mesma transação ACID (`BEGIN ... COMMIT`)**.
2. **Outbox Publisher Worker:** Um daemon em segundo plano lê registros pendentes (`processed = false`) utilizando a cláusula `SELECT ... FOR UPDATE SKIP LOCKED` para permitir paralelismo sem concorrência destrutiva entre réplicas.
3. **Publicação com `acks=all`:** O worker despacha a mensagem ao Kafka (produtor idempotente) e aguarda a confirmação. Cada serviço roda o próprio worker e publica apenas os agregados que ele grava.
4. **Confirmação Local:** Só depois do ACK o worker marca `processed = true` na mesma transação que travou as linhas. Se o Kafka falhar, o lote para ali e os eventos seguem pendentes, mantendo a ordem.
5. **Consumo idempotente transacional:** o consumidor grava `processed_events (event_id, consumer_group)` e aplica o efeito na mesma transação. Se o efeito falhar, o rollback desfaz também o registro e o Kafka reentrega a mensagem.

```mermaid
sequenceDiagram
    autonumber
    participant Client as Cliente SPA
    participant Controller as CheckoutController
    participant DB as PostgreSQL (orders_db)
    participant Worker as OutboxPublisherWorker
    participant Kafka as Apache Kafka Cluster
    participant Consumer as Ticketing Consumer

    Client->>Controller: POST /api/v1/orders/checkout (Idempotency-Key)
    Controller->>DB: BEGIN TRANSACTION
    Controller->>DB: INSERT INTO pedidos (id, usuario_id, status='RESERVADO', expires_at)
    Controller->>DB: INSERT INTO outbox_events (aggregate_id, event_type='OrderCreated', payload)
    Controller->>DB: COMMIT TRANSACTION
    Controller-->>Client: HTTP 201 Created {orderId, expiresAt: 10m}

    Note over Worker,DB: Processamento Assíncrono Desacoplado
    Worker->>DB: SELECT * FROM outbox_events WHERE processed = false FOR UPDATE SKIP LOCKED
    Worker->>Kafka: Produce 'orders.events' [Key=order_id, acks=all]
    Kafka-->>Worker: ACK (Offset persistido)
    Worker->>DB: UPDATE outbox_events SET processed = true, processado_em = NOW()

    Note over Kafka,Consumer: Consumo Idempotente
    Kafka->>Consumer: Evento 'PaymentApproved' {orderId, seatId, userId}
    Consumer->>DB: BEGIN; INSERT INTO processed_events (event_id, consumer_group) ON CONFLICT DO NOTHING
    alt Evento já processado (Deduplicação)
        Consumer-->>Consumer: Descarta processamento duplicado
    else Novo Evento
        Consumer->>DB: INSERT INTO ingressos (...) + INSERT INTO outbox_events (ticket.issued)
        Consumer->>DB: COMMIT
    end
```

---

### 4.3 Schemas Estruturados dos Eventos de Domínio

Os eventos transmitidos pelo Kafka seguem o formato estruturado padrão com metadados unificados para rastreabilidade (*CloudEvents / Envelope Pattern*):

#### Evento: `OrderCreated` (Tópico: `orders.events`)
```json
{
  "specversion": "1.0",
  "id": "e4b2d1c0-5a3d-4c8e-bf91-112233445566",
  "source": "/pulsepass/orders-service",
  "type": "com.pulsepass.order.created",
  "datacontenttype": "application/json",
  "time": "2026-10-26T21:40:00Z",
  "correlation_id": "corr-8f192b-4721",
  "data": {
    "order_id": "7f9c2d11-4432-4821-9921-001122334455",
    "user_id": "11223344-5566-7788-99aa-bbccddeeff00",
    "status": "RESERVADO",
    "valor_total": 450.00,
    "expires_at": "2026-10-26T21:50:00Z",
    "seat_ids": ["99887766-5544-3322-1100-aabbccddeeff"]
  }
}
```

#### Evento: `PaymentApproved` (Tópico: `payments.events`)
```json
{
  "specversion": "1.0",
  "id": "a9f8b7c6-d5e4-3c2b-1a0f-998877665544",
  "source": "/pulsepass/orders-service",
  "type": "com.pulsepass.payment.approved",
  "datacontenttype": "application/json",
  "time": "2026-10-26T21:42:30Z",
  "correlation_id": "corr-8f192b-4721",
  "data": {
    "payment_id": "55443322-1100-aabb-ccdd-eeff00112233",
    "order_id": "7f9c2d11-4432-4821-9921-001122334455",
    "user_id": "11223344-5566-7788-99aa-bbccddeeff00",
    "metodo_pagamento": "PIX",
    "valor": 450.00,
    "gateway_transaction_id": "GW-3F9A1C0B22D4",
    "seat_ids": ["99887766-5544-3322-1100-aabbccddeeff"]
  }
}
```

---

## 5. Pipeline de Desenvolvimento e Automação CI/CD

A esteira de integração e entrega contínua (CI/CD) foi projetada para ser executada em GitHub Actions ou GitLab CI a cada *Pull Request* e a cada *Merge* nas branches `develop` e `main`.

### 5.1 Desenho Esquemático da Esteira Automatizada

Arquivo: `.github/workflows/ci.yml`. Execuções antigas da mesma branch são canceladas quando chega um push novo.

```mermaid
flowchart TD
    TRIGGER(["Disparo: Pull Request ou Push em 'develop' / 'main'"]) --> STAGE1

    subgraph STAGE1["Estágio 1: Análise Estática"]
        JOB_LINT["ESLint 10 + typescript-eslint<br>(backend e frontend)"]
        JOB_TYPE["tsc --noEmit<br>(backend strict e frontend)"]
    end

    STAGE1 --> STAGE2

    subgraph STAGE2["Estágio 2: Testes Unitários"]
        JOB_UNIT["Vitest com cobertura v8<br>Domínio e aplicação; falha abaixo de 70%"]
    end

    STAGE2 --> STAGE3

    subgraph STAGE3["Estágio 3: Integração com Testcontainers"]
        JOB_TC["PostgreSQL 16 + Redis 7 + Kafka KRaft reais<br>Zero overselling concorrente, outbox, compra ponta a ponta, reentrega e expiração"]
    end

    STAGE3 --> STAGE4

    subgraph STAGE4["Estágio 4: Imagens OCI e Segurança"]
        JOB_DOCKER_BUILD["Build multi-stage das imagens backend e frontend"]
        JOB_CONTAINER_SCAN["Trivy: bloqueia CVE alta/crítica com correção disponível"]
    end

    STAGE4 --> STAGE5

    subgraph STAGE5["Estágio 5: Topologia"]
        JOB_COMPOSE_VALIDATE["docker compose config<br>(16 serviços)"]
    end

    STAGE5 --> SUCCESS(["Status Check verde no PR"])
```

### 5.2 Detalhamento dos Jobs e Critérios de Aceite

1. **Lint e type-check:** ESLint com regras recomendadas do typescript-eslint e de React Hooks; `tsc --noEmit` nos dois projetos.
2. **Testes unitários:** sem rede nem disco, com bancos e brokers falsos (`src/tests/unit/helpers/fakes.ts`). Cobertura mínima de 70% em `src/domain` e `src/application`, configurada como limite no `vitest.config.ts`.
3. **Testes de integração com Testcontainers** (`src/tests/integration`): sobe PostgreSQL com o mesmo `init-schemas.sql` do compose, Redis e Kafka KRaft, cria os tópicos e exercita os casos de uso e consumidores reais.
4. **Imagens e Trivy:** imagens Alpine multi-stage; o scan bloqueia o merge em CVE alta ou crítica que já tenha correção.
5. **Compose:** valida a sintaxe e a resolução de âncoras e variáveis do `docker-compose.yml`. A subida completa com healthchecks é verificada localmente (ver guia na Seção 8).
6. **Bônus, teste de carga:** `app_build/load-tests/flash-crowd.js` (k6) roda fora da pipeline, contra o ambiente do compose.

---

## 6. Processo de Gerenciamento da Configuração de Software (GCS)

Para assegurar governança estrita e rastreabilidade absoluta de cada linha de código, o projeto adota um fluxo de trabalho baseado no **Gitflow Adaptado** e políticas rigorosas de proteção de branch.

### 6.1 Topologia de Branches e Convenções

```mermaid
gitGraph
    commit id: "v1.0.0 (Pacote 1)"
    branch develop
    checkout develop
    commit id: "setup: arquitetura base"
    branch feature/checkout-outbox
    checkout feature/checkout-outbox
    commit id: "feat: outbox_events table"
    commit id: "test: fsm state transitions"
    checkout develop
    merge feature/checkout-outbox id: "PR #12 merged"
    branch feature/kafka-topology
    checkout feature/kafka-topology
    commit id: "feat: kafka cluster compose"
    checkout develop
    merge feature/kafka-topology id: "PR #13 merged"
    checkout main
    merge develop id: "release: v2.0.0 (Pacote 2)" tag: "v2.0.0"
```

- **`main`:** Representa o código em estado de produção estável. Todo commit em `main` corresponde a uma entrega formal avaliada da disciplina e deve conter uma Git Tag semântica assinada (`v1.0.0`, `v2.0.0`).
- **`develop`:** Linha principal de integração contínua. Reúne o trabalho concluído de todas as frentes funcionais aprovadas em Pull Request.
- **`feature/<modulo>-<descricao>`:** Branches temporárias criadas a partir de `develop` para implementação de novas funcionalidades (ex: `feature/catalog-redis-lock`, `feature/orders-outbox-worker`). O Pacote 4 foi desenvolvido em `feature/pacote-4-produto-completo`, com um commit por mudança.
- **`bugfix/<modulo>-<descricao>`:** Branches para resolução de defeitos identificados durante os testes integrados.
- **`hotfix/<descricao>`:** Branches de intervenção emergencial ramificadas a partir de `main`.

### 6.2 Políticas de Pull Request e Branch Protection

As branches `main` e `develop` possuem proteção de branch (*Branch Protection Rules*) ativada:
1. **Bloqueio de Commits Diretos:** Nenhum membro da equipe ou agente autônomo pode realizar `git push` direto para `main` ou `develop`.
2. **Revisão de Código Obrigatória (Peer Review):** Todo Pull Request exige no mínimo uma aprovação de outro engenheiro da equipe ou do papel auditor `@qa`.
3. **Status Checks Obrigatórios:** O botão de Merge permanece travado enquanto todas as verificações automatizadas da pipeline de CI (lint, testes unitários $\ge 70\%$ e Testcontainers) não estiverem concluídas com status verde.
4. **Proibição de Force Push e Deletion:** Comandos de reescrita histórica destrutiva (`git push --force`) são expressamente desabilitados pelo servidor Git.

### 6.3 Convenção de Mensagens de Commit (Conventional Commits)

Todas as alterações no histórico de versões devem aderir rigorosamente ao padrão *Conventional Commits*:
- `feat(orders): implementar tabela outbox_events e persistencia atomica`
- `fix(catalog): corrigir race condition no lock distribuido do redis`
- `test(fsm): adicionar testes cobrindo expiracao de pedido apos 10 minutos`
- `docs(arch): adicionar diagramas C4 nivel 3 do servico de checkout`
- `chore(deps): atualizar testcontainers para versao mais recente`

---

## 7. Arquitetura de Software e Tech Stack Adotada

| Camada | Tecnologia | Justificativa Técnica |
| :--- | :--- | :--- |
| **Frontend SPA** | React 19 + TypeScript + Tailwind CSS v4 + Vite | Reaproveita os componentes do protótipo em `design-reference/`; tipagem de ponta a ponta. |
| **API Gateway** | Nginx (contêiner `frontend`) | Serve a SPA e roteia cada prefixo de rota para o microsserviço dono, além de `/ws` e `/health/<serviço>`. |
| **Microsserviços** | Node.js 22 + TypeScript strict + Express | Uma imagem, seis entrypoints (`src/services/*-service.ts`); E/S assíncrona e bibliotecas maduras para Kafka, Redis e PostgreSQL. |
| **Identidade** | Keycloak 24 + `jose` (JWKS) | Provedor OIDC exigido no enunciado; tokens RS256 validados localmente em cada serviço. |
| **Banco Relacional** | PostgreSQL 16 | Transações ACID, JSONB para o outbox e `SELECT ... FOR UPDATE SKIP LOCKED` para workers paralelos. |
| **Cache, Locks e Sessões** | Redis 7 (`ioredis`) | `SET NX PX` para o lock de 10 min, Idempotency-Key com TTL de 24h, refresh tokens e cache do catálogo. Com uma instância de Redis, o Redlock não é necessário; a segunda barreira contra overselling é o `UPDATE` condicional no PostgreSQL. |
| **Streaming** | Apache Kafka (cp-kafka 7.6, KRaft) + `kafkajs` | Produtor idempotente com `acks=all`; partição por id do agregado. |
| **Gestão do Broker** | Kafka UI v0.7.2 | Visualização de tópicos, mensagens e grupos. |
| **Ingressos** | `pdfkit` + `qrcode` | PDF com QR Code assinado e carimbo de tempo. |
| **E-mail** | `nodemailer` + Mailhog | SMTP real; Mailhog captura as mensagens em desenvolvimento. |
| **Testes** | Vitest + Testcontainers + k6 | Unitários rápidos, integração com infraestrutura real e carga. |

---

## 8. Guia de Execução Local e Reprodutibilidade DevOps

O ambiente completo está em `app_build/docker-compose.yml` (16 serviços).

| Contêiner | Porta no host | Papel |
| :--- | :--- | :--- |
| `frontend` | 5173 | SPA + API gateway |
| `iam-service`, `catalog-service`, `orders-service`, `ticketing-service`, `analytics-service`, `realtime-service` | (internas) | Microsserviços, acessados pelo gateway |
| `keycloak` | 8085 | Console admin (admin / admin), realm `pulsepass` |
| `postgres` / `redis` / `kafka` | 5432 / 6379 / 9092 | Persistência e streaming |
| `kafka-init-topics` | - | Cria os 5 tópicos e encerra |
| `kafka-ui` | 8080 | Interface do Kafka |
| `payment-gateway` | 4000 | Simulador do adquirente |
| `mailhog` | 8025 (UI) / 1025 (SMTP) | Caixa de e-mails de desenvolvimento |

```bash
cd app_build
docker compose up -d --build     # primeira subida leva alguns minutos (Keycloak e Kafka)
docker compose ps                # todos healthy / kafka-init-topics exited (0)

# SPA:        http://localhost:5173
# Kafka UI:   http://localhost:8080
# Keycloak:   http://localhost:8085
# E-mails:    http://localhost:8025

# Contas de demonstração (senha pulsepass123):
#   lucas@cliente.com (cliente), organizador@arenapoa.com.br, portaria@arenapoa.com.br, admin@pulsepass.com

npm run test --workspace=backend              # unitários
npm run test:integration --workspace=backend  # Testcontainers (requer Docker)
npm run load:test                             # k6 contra o compose
```

---

## 9. Checklist de Conformidade com o Pacote 2 (PUCRS 2026/2)

| Entregável Obrigatório no Enunciado Oficial | Status | Seção Correspondente |
| :--- | :---: | :--- |
| **Descrição da arquitetura no Modelo C4 (Níveis 1, 2 e 3)** | Concluído | [Seção 2: C4 Nível 1 (Contexto), Nível 2 (Contêineres) e Nível 3 (Componentes)](#2-arquitetura-de-software-no-modelo-c4) |
| **Descrição do Modelo de Dados Conceitual e Físico (DER)** | Concluído | [Seção 3: Diagrama DER e Atributos de Domínio](#3-modelo-de-dados-conceitual-e-físico) |
| **Descrição da estrutura de mensageria do Kafka** | Concluído | [Seção 4: Tópicos, Chaves, Schemas, Outbox e Deduplicação](#4-estrutura-de-mensageria-e-streaming-com-apache-kafka) |
| **Descrição esquemática da Pipeline de desenvolvimento (CI/CD)** | Concluído | [Seção 5: Pipeline no GitHub Actions / GitLab com Testcontainers](#5-pipeline-de-desenvolvimento-e-automação-cicd) |
| **Descrição do Processo de GCS (Configuração de Software)** | Concluído | [Seção 6: Gitflow, Branch Protection, Commits Semânticos e SemVer](#6-processo-de-gerenciamento-da-configuração-de-software-gcs) |

---

## 10. Execução e Transição para o Pacote 3 (Checkpoint de Desenvolvimento)

Com a aprovação formal do usuário via `/startcycle`, a equipe autônoma executou com sucesso as etapas de transição:

1. **Entregue pelo `@engineer` (Full-Stack Engineer):** 
   - Scaffolding completo do monorepo em `app_build/` com backend Node.js (TypeScript strict) e frontend Vite / React 19.
   - Script de inicialização relacional PostgreSQL (`infrastructure/postgres/init-schemas.sql`) contemplando schemas dedicados, tabelas de pedidos, assentos, pagamentos, tickets e `outbox_events`.
   - Implementação do padrão Transactional Outbox com persistência unificada ACID e daemon worker com `SELECT ... FOR UPDATE SKIP LOCKED`.
   - Implementação da Máquina de Estados (FSM) de pedidos, locks concorrentes no Redis e assinatura criptográfica HMAC-SHA256 de bilhetes.
2. **Entregue pelo `@qa` (QA Engineer):** 
   - Suíte de 21 testes unitários e de integração cobrindo FSM, locks concorrentes, idempotência e outbox.
   - Cobertura de código comprovada de **84,62% geral** e **100% de linhas na máquina de estados (FSM)**, superando a meta de 70%.
   - Type-check estrito TypeScript validado com zero erros.
3. **Entregue pelo `@devops` (DevOps Master):** 
   - Pipeline de CI/CD automatizada configurada em `.github/workflows/ci.yml` cobrindo lint, testes de unidade, integração, build OCI e validação de compose.
   - Topologia Docker Compose (`docker-compose.yml`) com PostgreSQL 16, Redis 7, Kafka KRaft e Kafka UI.
   - Ciclo de GCS (Gitflow) cumprido com branch feature, commits semânticos e merge para develop/main com tag `v2.0.0`.

---

## 11. Pacote 4: Produto Completo e Mudanças em Relação ao Pacote 2

O Pacote 4 implementou o que esta especificação descrevia e corrigiu pontos em que o código do Pacote 3 divergia dela. Mudanças de desenho decididas durante a implementação:

| Item | Pacote 2 / 3 | Pacote 4 | Motivo |
| :--- | :--- | :--- | :--- |
| Estilo arquitetural | Microsserviços no papel, um único Express no código | Seis microsserviços em contêineres separados, mesma imagem | Atender ao enunciado sem duplicar código de infraestrutura. |
| Identidade | JWT HS256 com segredo fixo e usuário padrão sem token | Keycloak (RS256, JWKS), refresh no Redis, auditoria | Exigência do enunciado e correção de falha de segurança. |
| Banco | Database-per-Service | PostgreSQL compartilhado com dono por tabela | Mantém chaves estrangeiras e a simplicidade do ambiente; a fronteira de escrita é respeitada. |
| Lock | Redlock | `SET NX PX` em um Redis + `UPDATE` condicional | Redlock só faz sentido com vários Redis independentes. |
| Expiração | Keyspace notifications ou polling | Polling com `SKIP LOCKED` a cada 5 s e folga de 15 s | Keyspace notifications não são entregues de forma garantida. A folga evita devolver um assento cujo pagamento foi aprovado no último segundo. |
| Emissão | Síncrona dentro do webhook | Consumidor de `payments.events` | Desacoplamento pedido pelo enunciado. |
| Fallbacks em memória | Postgres, Redis e Kafka simulados quando indisponíveis | Removidos | Escondiam erros reais e faziam o outbox perder eventos. |

Itens do enunciado e onde estão no repositório:

| Item do enunciado | Implementação |
| :--- | :--- |
| JWT com refresh em chave-valor, RBAC, auditoria e gestão de organizadores | `application/use-cases/auth-use-case.ts`, `user-admin-use-case.ts`, `infrastructure/identity/` |
| Lotes, mapas de assentos, catálogo de alta leitura, alocação e devolução atômicas | `organizer-use-case.ts`, `catalog-query-use-case.ts`, `seat-reservation-use-case.ts`, `inventory-event-handler.ts` |
| FSM, Idempotency-Key, outbox, simulador de gateway | `domain/order/order-fsm.ts`, `middleware/idempotency-middleware.ts`, `checkout-use-case.ts`, `start-payment-use-case.ts`, `payment-webhook-use-case.ts`, `gateway-simulator/` |
| Consumo de pagamentos, PDF com QR Code e carimbo de tempo, disparo multicanal e tempo real | `ticket-issuance-use-case.ts`, `infrastructure/pdf/`, `notification-dispatcher.ts`, `realtime-routing.ts`, `infrastructure/websocket/` |
| Ingestão e agregação de eventos, painel em tempo real | `telemetry-use-case.ts`, `analytics-event-handler.ts`, `GET /analytics/dashboard`, telas de operação e admin |
| Testes unitários (>= 70%), integração com Testcontainers, carga | `src/tests/unit`, `src/tests/integration`, `load-tests/flash-crowd.js` |
| CI no GitHub Actions e compose completo | `.github/workflows/ci.yml`, `app_build/docker-compose.yml` |
