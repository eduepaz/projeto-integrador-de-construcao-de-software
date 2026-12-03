# PulsePass

Projeto Integrador da disciplina de Construção de Software (PUCRS, Escola Politécnica, 2026/2).

## Integrantes

- Daniel Frantz
- Eduardo Paz
- Fernando Lau
- Fernando Lisboa
- Piedro Rockembach

## Sobre o projeto

O PulsePass é uma plataforma de venda de ingressos para megaeventos, pensada para a abertura de vendas, quando milhares de pessoas disputam os mesmos assentos ao mesmo tempo. O comprador escolhe assentos num mapa atualizado em tempo real e tem 10 minutos para pagar antes de a reserva expirar. Depois do pagamento, recebe o ingresso com QR Code assinado, em PDF e por e-mail. Nenhum assento é vendido duas vezes. O organizador cadastra eventos, lotes e mapas de assentos, o operador valida os ingressos na portaria e o administrador acompanha métricas, usuários e a auditoria de acessos.

O backend tem seis microsserviços em Node.js e TypeScript (identidade, catálogo, pedidos, ingressos, analytics e tempo real). Eles se comunicam por eventos no Apache Kafka, com Transactional Outbox para não perder eventos e consumo idempotente para não processar o mesmo evento duas vezes. A autenticação fica no Keycloak, os dados no PostgreSQL e os locks de assento, a idempotência e o cache no Redis. O frontend é uma SPA em React 19.

| Pasta | Conteúdo |
| :--- | :--- |
| `app_build/` | Código do produto: backend, frontend, infraestrutura e `docker-compose.yml` |
| `docs/` | Índices dos pacotes de entrega (1 a 4) |
| `production_artifacts/` | Especificação técnica: C4, modelo de dados, Kafka, pipeline e GCS |
| `design-reference/` | Protótipo navegável das telas, entregue no Pacote 1 |
| `Pacote_*_Entregaveis_PulsePass.pdf` | Comprovantes de entrega de cada pacote |

## Como executar

É preciso ter Docker com o Compose. Para rodar os testes, também Node.js 22.

```bash
cd app_build
docker compose up -d --build
docker compose ps
```

A primeira subida leva alguns minutos, porque o Keycloak e o Kafka demoram a ficar prontos. O ambiente estará pronto quando todos os serviços aparecerem como `healthy` e o `kafka-init-topics` como `exited (0)`.

| Endereço | O que é |
| :--- | :--- |
| http://localhost:5173 | Aplicação (SPA e API gateway) |
| http://localhost:8080 | Kafka UI |
| http://localhost:8085 | Console do Keycloak (admin / admin) |
| http://localhost:8025 | Caixa de e-mails do Mailhog |

Contas de demonstração, todas com a senha `pulsepass123`:

| Conta | Papel |
| :--- | :--- |
| lucas@cliente.com | Cliente |
| organizador@arenapoa.com.br | Organizador |
| portaria@arenapoa.com.br | Operador de portaria |
| admin@pulsepass.com | Administrador |

Se você já subiu uma versão anterior do ambiente, apague o volume do banco antes, porque o script do schema só roda com o volume vazio:

```bash
docker compose down -v
```

### Testes

```bash
cd app_build
npm ci
npm run lint
npm run test:coverage --workspace=backend     # testes unitários com limite de 70% de cobertura
npm run test:integration --workspace=backend  # PostgreSQL, Kafka e Redis reais via Testcontainers
npm run load:test                             # teste de carga k6 (exige o ambiente no ar)
```

O passo a passo para desenvolvimento local, sem contêineres para os serviços, está em [`app_build/docs/ARCHITECTURE.md`](app_build/docs/ARCHITECTURE.md). O roteiro de demonstração do produto está em [`docs/pacote-4/README.md`](docs/pacote-4/README.md).
