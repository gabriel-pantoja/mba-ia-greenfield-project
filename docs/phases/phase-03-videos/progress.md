# phase-03-videos — Progress

**Status:** completed
**SIs:** 15/15 completed

### SI-03.1 — Infraestrutura, Dependências e Configuração
- **Status:** completed
- **Tests:** 6 passing
- **Observations:**
  - Created `src/test/setup-env.ts` (in `setupFiles` of both Jest configs) to set `S3_PUBLIC_ENDPOINT` to `S3_ENDPOINT` during tests.
  - Installed `@nestjs/bullmq@11.0.5`, `bullmq@6.9.8`, `ioredis@5.11.1`, `@aws-sdk/*@3.1199.0`; images `chrislusf/seaweedfs:4.59` and `redis:7-alpine`.
  - `npm audit` reports 108 vulnerabilities, the same total as before this SI (pre-existing).
  - The missing-credentials criterion was verified through the Joi schema test, not by booting the application.

### SI-03.2 — Módulo de Armazenamento
- **Status:** completed
- **Tests:** 9 passing
- **Observations:** none

### SI-03.3 — Entidade Video e Migração
- **Status:** completed
- **Tests:** 6 passing
- **Observations:**
  - Relação `Video → Channel` unidirecional: o lado inverso em `Channel` obrigaria todos os testes que usam `Channel` a carregar `Video`.
  - `cleanAllTables` não mudou: a cascata a partir de `channels` já remove os vídeos.

### SI-03.4 — Módulo de Fila e Produtor
- **Status:** completed
- **Tests:** 3 passing
- **Observations:**
  - Além de `enableOfflineQueue: false`, o enfileiramento tem limite de 3s: o BullMQ segura o `add` até a primeira conexão.

### SI-03.5 — Iniciar Upload
- **Status:** completed
- **Tests:** 4 unit, 5 E2E (mais o módulo)
- **Observations:** none

### SI-03.6 — Consultar Vídeo
- **Status:** completed
- **Tests:** 1 integração, 2 E2E
- **Observations:** none

### SI-03.7 — Retomar Upload
- **Status:** completed
- **Tests:** 2 unit, 2 E2E
- **Observations:**
  - Se o multipart já foi montado e o enfileiramento falhou, a rota devolve listas vazias para o cliente repetir a conclusão.

### SI-03.8 — Concluir Upload
- **Status:** completed
- **Tests:** 3 unit, 1 integração, 4 E2E
- **Observations:** none

### SI-03.9 — Serviço de Mídia
- **Status:** completed
- **Tests:** 8 unit (formatos), 6 integração
- **Observations:** none

### SI-03.10 — Worker e Pipeline de Processamento
- **Status:** completed
- **Tests:** 4 unit (ramos), 2 integração, 1 compilação
- **Observations:**
  - Os testes usam um prefixo de fila próprio (`QUEUE_PREFIX`), então não exigem parar o `video-worker`.
  - `test/jest-e2e.json` passou a ter `maxWorkers: 1`: as suítes E2E compartilham o banco.

### SI-03.11 — Tratamento de Falhas do Processamento
- **Status:** completed
- **Tests:** 3 unit, 2 integração
- **Observations:** none

### SI-03.12 — Reprocessar Vídeo
- **Status:** completed
- **Tests:** 3 unit, 3 E2E
- **Observations:** none

### SI-03.13 — Playback e Download
- **Status:** completed
- **Tests:** 2 unit, 4 E2E
- **Observations:** none

### SI-03.14 — Limpeza Periódica de Uploads
- **Status:** completed
- **Tests:** 2 integração
- **Observations:** none

### SI-03.15 — Contrato OpenAPI e Documentação
- **Status:** completed
- **Tests:** 1 integração (10 no arquivo)
- **Observations:**
  - O `openapi.json` exportado não traz os campos dos DTOs (também os de auth): o export via ts-node não aplica o plugin do Swagger. Anterior à Fase 03.

## Verificação final
- Unit + integração: 210/210. E2E: 72/72. `tsc --noEmit`, lint e build sem erros.
- Ponta a ponta com API e worker rodando: arquivo de 3,3 GB em 35 partes, com retomada, até `ready`; playback `206` e download completo.
- Não verificado: arquivo de 10 GB e o passo a passo do README em um clone limpo.
