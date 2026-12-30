---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-30T03:12:27-03:00"
  docs/project-plan.md: "2026-12-30T01:04:57-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-30T03:11:36-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-30T01:04:57-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-30T01:04:57-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-30T01:04:57-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-30T01:04:57-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-30T01:04:57-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no `nestjs-project` o upload retomável de vídeos de até 10GB direto para o armazenamento, o processamento em segundo plano (duração, metadados e thumbnail), URLs curtas e únicas, e streaming e download por URLs assinadas.

---

## Step Implementations

### SI-03.1 — Infraestrutura, Dependências e Configuração

**Description:** Sobe armazenamento e fila no Compose, instala as bibliotecas e valida as novas variáveis.

**Technical actions:**

1. Instalar `@nestjs/bullmq@^11.0.5`, `bullmq@^6`, `ioredis@^5`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` e `@aws-sdk/lib-storage` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-01`)
2. Em `compose.yaml`, adicionar `seaweedfs` (`weed mini`, porta 8333, credenciais e bucket por variáveis, imagem com tag fixa) e `redis`, ambos com healthcheck (per `phase-03-videos/TD-01`)
3. Instalar `ffmpeg` em `Dockerfile.dev` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`)
4. Criar `src/config/storage.config.ts`, `queue.config.ts` e `video.config.ts` com `registerAs`: hosts por nome de serviço (`http://seaweedfs:8333`, `redis`), limite de 10 GiB, parte de 100 MiB, URL de 6 h; `S3_PUBLIC_ENDPOINT` é o endereço usado só para assinar URLs do navegador (`http://localhost:8333` em desenvolvimento)
5. Estender `env.validation.ts`, `.env.example`, `.env` e `app.module.ts` com as novas variáveis e configs; nos testes de integração e E2E, que rodam dentro do container, definir `S3_PUBLIC_ENDPOINT` igual a `S3_ENDPOINT`, pois `localhost` não alcança o SeaweedFS de lá

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: variáveis obrigatórias e padrões | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d db mailpit redis seaweedfs` deixa os quatro serviços saudáveis
- `docker compose exec nestjs-api ffmpeg -version` e `ffprobe -version` executam
- A aplicação não sobe sem as credenciais S3 e informa as variáveis ausentes

---

### SI-03.2 — Módulo de Armazenamento

**Description:** Isola todo o acesso ao armazenamento compatível com S3 em um módulo próprio.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` com dois clientes S3 (`forcePathStyle`): um para operações internas e outro, com `S3_PUBLIC_ENDPOINT`, só para assinar URLs (per `phase-03-videos/TD-01`)
2. Criar em `storage.service.ts` o multipart: criar, assinar partes, listar partes, concluir e abortar; desligar o checksum automático nas URLs assinadas (`requestChecksumCalculation: 'WHEN_REQUIRED'`, confirmar na documentação da versão instalada) (per `phase-03-videos/TD-03`)
3. Adicionar `headObject`, `deleteObject`, envio de arquivo local por multipart (`lib-storage`) e URL GET assinada com `Content-Disposition` opcional (per `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: multipart, `Range` e URL assinada contra o SeaweedFS | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilação | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Partes enviadas por `PUT` em URLs assinadas devolvem `ETag` e formam o objeto ao concluir
- `GET` com `Range` em URL assinada devolve `206` com o trecho pedido
- Um preflight `OPTIONS` de outra origem permite `PUT` e expõe `ETag`

---

### SI-03.3 — Entidade Video e Migração

**Description:** Persiste o vídeo com seus dois status e o identificador público.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` conforme `### Data Model → Video` (per `phase-03-videos/TD-09`, `phase-03-videos/TD-08`)
2. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature` e registrá-lo em `app.module.ts`
3. Gerar a migração `CreateVideos` com a CLI do TypeORM
4. Atualizar `create-test-data-source.ts` (limpeza de `videos`) e o teste de migrações

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unicidade, padrões, cascata | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrações | Integration: aplicar e reverter | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: compilação | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- A migração roda em um banco vazio e reverte sem resíduos
- Inserir dois vídeos com o mesmo `public_id` viola a restrição de unicidade
- Um vídeo novo nasce com `publication_status = draft` e `processing_status = uploading`

---

### SI-03.4 — Módulo de Fila e Produtor

**Description:** Configura o BullMQ e expõe o enfileiramento do processamento.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` com `BullModule.forRootAsync` lendo `queueConfig`, com os padrões de 3 tentativas e backoff exponencial (per `phase-03-videos/TD-02`)
2. Criar `video-queue.service.ts` registrando `video-processing`; `jobId` igual ao `videoId`, com `removeOnComplete` e `removeOnFail` para permitir reprocessar
3. Falhar rápido quando o Redis estiver fora (sem fila offline no produtor) e lançar `QueueUnavailableException` (`QUEUE_UNAVAILABLE`, 503)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoQueueService` | Integration: job gravado no Redis com as opções | `src/queue/video-queue.service.integration-spec.ts` |
| `QueueModule` | Unit: compilação | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Enfileirar o mesmo `videoId` duas vezes mantém um único job pendente
- O job enfileirado tem 3 tentativas e backoff exponencial
- Com o Redis indisponível, o enfileiramento falha com `QUEUE_UNAVAILABLE` sem travar

---

### SI-03.5 — Iniciar Upload

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-initiate-upload.plan.md`
**Authorization:** Authenticated

**Description:** Cria o rascunho e o multipart upload e devolve uma URL por parte.

**Technical actions:**

1. Adicionar `findByUserId` em `ChannelsService` e exportar pelo `ChannelsModule`
2. Criar `videos.service.ts#initiateUpload`: recusar acima de 10 GiB, gerar UUID e `public_id` (`crypto.randomBytes(8)` em base64url, nova tentativa em colisão), abrir o multipart e salvar o rascunho; abortar o multipart se salvar falhar (per `phase-03-videos/TD-03`, `phase-03-videos/TD-08`)
3. Criar `videos.controller.ts` e `dto/initiate-upload.dto.ts` conforme `### API Contracts → POST /videos`, com decoradores OpenAPI
4. No controller, `@Throttle` de 120 req/min com `getTracker` pelo `sub` do usuário; o guard global já roda depois do JWT (per `phase-03-videos/TD-09`)
5. Adicionar as exceções de domínio de vídeo do `### Error Catalog` em `domain.exception.ts`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: limite, colisão, compensação | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: rascunho no canal e multipart aberto | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.2, SI-03.3

**Acceptance criteria:**

- `POST /videos` válido retorna `201`, `id` de 11 caracteres, `Location` e uma URL por parte
- `POST /videos` com 10 GiB + 1 byte retorna `413 VIDEO_TOO_LARGE` e não cria rascunho
- `POST /videos` com `content_type` fora da lista retorna `400 VALIDATION_ERROR`
- `POST /videos` sem token retorna `401`
- A 121ª chamada no mesmo minuto pelo mesmo usuário retorna `429`; `POST /auth/login` continua limitado a 10/min

---

### SI-03.6 — Consultar Vídeo

**Route:** GET /videos/:publicId
**Test Specs:** see `nestjs-project/specs/videos-detail.plan.md`
**Authorization:** Owner

**Description:** Permite ao dono ler o vídeo e acompanhar o processamento.

**Technical actions:**

1. Criar `VideosService.findOwned(publicId, userId)`, que lança `VIDEO_NOT_FOUND` também para vídeo de outro canal
2. Adicionar o `GET` no controller conforme o contrato, com `dto/video-response.dto.ts` sem chaves internas nem `upload_id`
3. Incluir `thumbnail_url` assinada quando existir `thumbnail_key` (per `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Integration: filtro por dono | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.5

**Acceptance criteria:**

- `GET /videos/:publicId` do dono retorna `200` com os dois status e metadados nulos antes de `ready`
- O mesmo `GET` por outro usuário retorna `404 VIDEO_NOT_FOUND`

---

### SI-03.7 — Retomar Upload

**Route:** GET /videos/:publicId/upload
**Test Specs:** see `nestjs-project/specs/videos-resume-upload.plan.md`
**Authorization:** Owner

**Description:** Informa as partes já gravadas e assina as que faltam.

**Technical actions:**

1. Criar `VideosService.resumeUpload`: exigir status `uploading`, listar as partes no armazenamento (paginando) e assinar somente as ausentes (per `phase-03-videos/TD-03`)
2. Adicionar a rota no controller conforme o contrato

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: status inválido e partes faltantes | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.5

**Acceptance criteria:**

- Após enviar 1 de 2 partes, o `GET` retorna `200` com a parte enviada e URL apenas para a outra
- Para vídeo fora de `uploading`, retorna `409 UPLOAD_NOT_IN_PROGRESS`

---

### SI-03.8 — Concluir Upload

**Route:** POST /videos/:publicId/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-complete-upload.plan.md`
**Authorization:** Owner

**Description:** Fecha o multipart, confere o tamanho real e enfileira o processamento.

**Technical actions:**

1. Criar `dto/complete-upload.dto.ts` e a rota conforme o contrato
2. Em `VideosService.completeUpload`, concluir o multipart e ler o tamanho com `headObject`; se o multipart já foi concluído em tentativa anterior e o objeto existe, seguir (per `phase-03-videos/TD-03`)
3. Acima de 10 GiB: apagar o objeto, marcar `failed` com `FILE_TOO_LARGE` e responder 413 (per `phase-03-videos/TD-09`)
4. Enfileirar e só então passar para `processing` com atualização condicionada a `uploading`; se enfileirar falhar, manter `uploading` (per `phase-03-videos/TD-02`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: repetição, excesso, falha de fila | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: transição condicionada e tamanho real | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.4, SI-03.5

**Acceptance criteria:**

- Concluir com todas as partes retorna `202` com `processing` e deixa um job na fila
- Partes com `ETag` errado retornam `422 INVALID_UPLOAD_PARTS`
- Objeto real acima do limite retorna `413`, é apagado e o vídeo fica `failed`
- Após um `503 QUEUE_UNAVAILABLE`, repetir a chamada retorna `202`

---

### SI-03.9 — Serviço de Mídia

**Description:** Encapsula `ffprobe` e `ffmpeg`.

**Technical actions:**

1. Criar `src/media/media.service.ts#probe` sobre URL assinada interna, com saída JSON: duração, resolução, contêiner, codecs e tamanho (per `phase-03-videos/TD-05`)
2. Validar os formatos aceitos: MP4 (H.264 + AAC) e WebM (VP8/VP9 + Opus/Vorbis); áudio é opcional, mas se existir o codec tem de estar na lista (per `phase-03-videos/TD-06`)
3. Gerar thumbnail JPEG a 10% da duração, largura máxima de 1280px (per `phase-03-videos/TD-05`)
4. Remuxar MP4 com `-c copy -movflags +faststart` para arquivo temporário (per `phase-03-videos/TD-06`)
5. Executar os binários com `spawn` e argumentos em lista, sem shell; separar erro de mídia (permanente) de erro de acesso (transitório)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Regras de formato | Unit: combinações aceitas e recusadas | `src/media/media-format.spec.ts` |
| `MediaService` | Integration: `ffmpeg` real com clipes gerados no teste | `src/media/media.service.integration-spec.ts` |

**Dependencies:** SI-03.2

**Acceptance criteria:**

- Um MP4 H.264 sem áudio é aceito e devolve duração e resolução
- Um arquivo que não é vídeo resulta em `INVALID_MEDIA`; um codec fora da lista, em `UNSUPPORTED_CODEC`
- A thumbnail é um JPEG com no máximo 1280px de largura
- O MP4 remuxado tem o átomo `moov` antes de `mdat`

---

### SI-03.10 — Worker e Pipeline de Processamento

**Description:** Processa os jobs em um serviço separado, com o mesmo código.

**Technical actions:**

1. Criar `src/worker.ts` (`createApplicationContext`, `enableShutdownHooks`) e `src/worker.module.ts`, sem HTTP nem `AuthModule`, registrando as entidades alcançáveis pelas relações de `Video` (per `phase-03-videos/TD-04`)
2. Criar `src/video-processing/video.processor.ts` (`@Processor` + `WorkerHost`), ignorando vídeos inexistentes ou já `ready`
3. No processamento: `probe`, thumbnail, arquivo reproduzível (remux enviado como `playback.mp4`; WebM mantido), gravar metadados e `ready` aceitando origem `uploading` ou `processing` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`)
4. Apagar o MP4 original somente depois de gravar `ready`, usar chaves determinísticas e limpar o diretório temporário em `finally` (per `phase-03-videos/TD-02`)
5. Adicionar o serviço `video-worker` ao `compose.yaml` e os scripts `start:worker` (`node dist/worker`) e `start:worker:dev` com `ts-node` (um segundo `nest start --watch` apagaria o `dist` da API)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit: ramos MP4, WebM e job repetido | `src/video-processing/video.processor.spec.ts` |
| `VideoProcessor` | Integration: banco, armazenamento e `ffmpeg` reais | `src/video-processing/video.processor.integration-spec.ts` |
| `WorkerModule` | Unit: compilação | `src/worker.module.spec.ts` |

**Dependencies:** SI-03.3, SI-03.4, SI-03.9

**Acceptance criteria:**

- Um job de MP4 válido leva o vídeo a `ready` com metadados e `thumbnail_key`
- O objeto `source` do MP4 deixa de existir e `playback.mp4` passa a existir
- Executar o mesmo job duas vezes não gera erro nem objetos extras
- O `video-worker` consome a fila sem abrir porta HTTP

---

### SI-03.11 — Tratamento de Falhas do Processamento

**Description:** Registra por que o vídeo falhou e descarta o que nunca poderá ser processado.

**Technical actions:**

1. No processador, lançar `UnrecoverableError` para erro permanente, encerrando sem novas tentativas (per `phase-03-videos/TD-02`, `phase-03-videos/TD-05`)
2. Em falha permanente, gravar `failed` com o motivo e apagar o arquivo (per `phase-03-videos/TD-09`)
3. Em `@OnWorkerEvent('failed')`, após a última tentativa de erro transitório, gravar `failed` com `PROCESSING_FAILED` e manter o arquivo

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit: permanente, transitório e última tentativa | `src/video-processing/video.processor.spec.ts` |
| `VideoProcessor` | Integration: estado e objetos após cada falha | `src/video-processing/video.processor.integration-spec.ts` |

**Dependencies:** SI-03.10

**Acceptance criteria:**

- Um arquivo inválido termina `failed` com `INVALID_MEDIA` após uma única tentativa, sem objeto no armazenamento
- Um erro transitório é tentado 3 vezes; depois fica `failed` com `PROCESSING_FAILED` e o arquivo é mantido

---

### SI-03.12 — Reprocessar Vídeo

**Route:** POST /videos/:publicId/reprocess
**Test Specs:** see `nestjs-project/specs/videos-reprocess.plan.md`
**Authorization:** Owner

**Description:** Permite reprocessar após falha transitória sem novo upload.

**Technical actions:**

1. Criar `VideosService.reprocess`: exigir `failed` + `PROCESSING_FAILED`, enfileirar e passar a `processing` limpando o motivo (per `phase-03-videos/TD-09`)
2. Adicionar a rota conforme o contrato

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: elegibilidade e falha de fila | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.8, SI-03.11

**Acceptance criteria:**

- Após falha transitória, a rota retorna `202` e o vídeo volta a `processing`
- Após falha permanente, retorna `409 VIDEO_NOT_REPROCESSABLE`

---

### SI-03.13 — Playback e Download

**Route:** GET /videos/:publicId/playback · GET /videos/:publicId/download
**Test Specs:** see `nestjs-project/specs/videos-playback-download.plan.md`
**Authorization:** Owner

**Description:** Entrega ao dono URLs assinadas para assistir e baixar direto do armazenamento.

**Technical actions:**

1. Criar `VideosService.getPlaybackUrl` e `getDownloadUrl`: exigir `ready` e assinar `playback_key` por 6 h (per `phase-03-videos/TD-07`)
2. No download, `Content-Disposition: attachment` com o nome original codificado, ajustando a extensão ao arquivo entregue
3. Adicionar as duas rotas conforme o contrato

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: `ready` obrigatório e nome do arquivo | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.6, SI-03.10

**Acceptance criteria:**

- A URL de playback responde `206` a uma requisição com `Range`
- A URL de download responde com `Content-Disposition: attachment`
- Antes de `ready`, as duas rotas retornam `409 VIDEO_NOT_READY`
- Outro usuário recebe `404 VIDEO_NOT_FOUND`

---

### SI-03.14 — Limpeza Periódica de Uploads

**Description:** Remove uploads abandonados há mais de 7 dias.

**Technical actions:**

1. Registrar a fila `video-maintenance` e um `upsertJobScheduler` de hora em hora na inicialização do worker (per `phase-03-videos/TD-02`)
2. Criar `video-maintenance.processor.ts`: para vídeos `uploading` criados há mais de 7 dias, abortar o multipart, apagar o objeto, se houver, e remover o rascunho (per `phase-03-videos/TD-09`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoMaintenanceProcessor` | Integration: corte de 7 dias | `src/video-processing/video-maintenance.processor.integration-spec.ts` |

**Dependencies:** SI-03.10

**Acceptance criteria:**

- Um upload `uploading` de 8 dias é removido, junto com as partes
- Um de 6 dias e um vídeo `ready` antigo permanecem
- Reiniciar o worker não cria agendamentos duplicados

---

### SI-03.15 — Contrato OpenAPI e Documentação

**Description:** Publica o contrato atualizado e documenta como rodar os novos serviços.

**Technical actions:**

1. Exportar `openapi.json` com `npm run openapi:export` (per `openapi-docs-nestjs/TD-02`)
2. Acrescentar as requisições de vídeo em `api.http`
3. Atualizar `nestjs-project/CLAUDE.md` e `README.md` com `redis`, `seaweedfs`, `video-worker` e `S3_PUBLIC_ENDPOINT`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Exportação OpenAPI | Integration: as 7 rotas de vídeo presentes | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.5, SI-03.6, SI-03.7, SI-03.8, SI-03.12, SI-03.13

**Acceptance criteria:**

- `openapi.json` contém as 7 rotas de vídeo, com respostas de erro no envelope padrão
- Seguindo o README em um clone limpo, um upload chega a `ready`

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-09`).

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK; gerado pela aplicação, pois compõe a chave do objeto |
| public_id | varchar(11) | unique, not null; 8 bytes aleatórios em base64url |
| channel_id | uuid | FK `channels.id`, not null, on delete cascade |
| original_filename | varchar(255) | not null; usado no nome do download |
| content_type | varchar(100) | not null; `video/mp4` ou `video/webm` |
| size_bytes | bigint | not null; declarado no início, substituído pelo tamanho real |
| upload_id | varchar(255) | nullable; identificador do multipart upload |
| source_key | varchar(255) | nullable; `videos/{id}/source` |
| playback_key | varchar(255) | nullable; MP4: `videos/{id}/playback.mp4`; WebM: a própria origem |
| thumbnail_key | varchar(255) | nullable; `videos/{id}/thumbnail.jpg` |
| publication_status | enum | `draft`; not null, default `draft` |
| processing_status | enum | `uploading`, `processing`, `ready`, `failed`; not null, default `uploading` |
| failure_reason | varchar(50) | nullable; `INVALID_MEDIA`, `UNSUPPORTED_CODEC`, `FILE_TOO_LARGE`, `PROCESSING_FAILED` |
| duration_seconds | double precision | nullable |
| width / height | integer | nullable |
| container / video_codec / audio_codec | varchar(50) | nullable; `audio_codec` fica nulo em vídeo sem áudio |
| created_at / updated_at | timestamptz | default now() |

**Relations:** `Channel` has many `Video` (one-to-many)
**Indexes:** unique em `public_id`; índice em `channel_id`; índice em (`processing_status`, `created_at`)

**Transições de `processing_status`** (per `phase-03-videos/TD-09`):

| From | To | Trigger |
|------|----|---------|
| — | `uploading` | início do upload |
| `uploading` | `processing` | conclusão aceita e job enfileirado |
| `uploading` | `failed` | tamanho real acima do limite |
| `processing` | `ready` | worker termina metadados, thumbnail e arquivo reproduzível |
| `processing` | `failed` | erro permanente, ou última tentativa esgotada |
| `failed` | `processing` | reprocessamento após falha transitória (`PROCESSING_FAILED`) |

### API Contracts

Todos os endpoints exigem `Authorization: Bearer <access token>`, atuam somente sobre vídeos do canal do usuário e aceitam até 120 requisições por minuto por usuário, por rota (429 acima disso). `:publicId` é o identificador de 11 caracteres. Formato de erro: `{ statusCode, error, message }`.

#### POST /videos (SI-03.5)

**Request headers:**
- Content-Type: application/json

**Request body:**
- file_name: string, required — 1 a 255 caracteres
- content_type: string, required — `video/mp4` ou `video/webm`
- size_bytes: integer, required — mínimo 1; máximo 10737418240 (10 GiB)

**Response 201:** header `Location: /videos/{id}`
- id: string (public ID)
- publication_status: `draft`
- processing_status: `uploading`
- part_size: integer (104857600)
- parts: `[{ part_number, url }]`

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido
- 413 VIDEO_TOO_LARGE: `size_bytes` acima de 10 GiB

---

#### GET /videos/:publicId (SI-03.6)

**Response 200:**
- id, original_filename, content_type, size_bytes
- publication_status, processing_status, failure_reason (nullable)
- duration_seconds, width, height, container, video_codec, audio_codec (nullable até `ready`)
- thumbnail_url: string nullable — URL assinada
- created_at

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente ou de outro canal

---

#### GET /videos/:publicId/upload (SI-03.7)

**Response 200:**
- part_size: integer
- uploaded_parts: `[{ part_number, etag, size }]`
- parts: `[{ part_number, url }]` — somente as que faltam

**Error responses:**
- 404 VIDEO_NOT_FOUND
- 409 UPLOAD_NOT_IN_PROGRESS: status diferente de `uploading`

---

#### POST /videos/:publicId/upload/complete (SI-03.8)

**Request body:**
- parts: array, required — `[{ part_number: integer 1..10000, etag: string }]`

**Response 202:**
- id, processing_status: `processing`

**Error responses:**
- 400 VALIDATION_ERROR / 422 INVALID_UPLOAD_PARTS: lista inválida ou rejeitada pelo armazenamento
- 404 VIDEO_NOT_FOUND
- 409 UPLOAD_NOT_IN_PROGRESS
- 413 VIDEO_TOO_LARGE: tamanho real acima do limite; o arquivo é apagado e o vídeo fica `failed`
- 503 QUEUE_UNAVAILABLE: falha ao enfileirar; o cliente repete a chamada

---

#### POST /videos/:publicId/reprocess (SI-03.12)

**Response 202:**
- id, processing_status: `processing`

**Error responses:**
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_REPROCESSABLE: não está `failed` por falha transitória
- 503 QUEUE_UNAVAILABLE

---

#### GET /videos/:publicId/playback (SI-03.13)

**Response 200:**
- url: string — URL assinada, válida por 6 horas, com suporte a `Range`
- expires_at: ISO-8601

**Error responses:**
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_READY

---

#### GET /videos/:publicId/download (SI-03.13)

**Response 200:**
- url: string — URL assinada, válida por 6 horas, com `Content-Disposition: attachment`
- expires_at: ISO-8601

**Error responses:**
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_READY

### Authorization Matrix

| Endpoint | Anonymous | Authenticated (não dono) | Owner |
|----------|-----------|--------------------------|-------|
| POST /videos | ✗ (401) | ✓ (cria no próprio canal) | ✓ |
| GET /videos/:publicId | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:publicId/upload | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/:publicId/upload/complete | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/:publicId/reprocess | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:publicId/playback | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:publicId/download | ✗ (401) | ✗ (404) | ✓ |

Acesso anônimo chega com a publicação, nas Fases 04 e 05 (per `phase-03-videos/TD-07`).

### Error Catalog

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | Vídeo inexistente ou de outro canal |
| VIDEO_TOO_LARGE | 413 | Tamanho declarado ou real acima de 10 GiB |
| UPLOAD_NOT_IN_PROGRESS | 409 | Retomar ou concluir fora do status `uploading` |
| INVALID_UPLOAD_PARTS | 422 | Armazenamento rejeita a lista de partes |
| VIDEO_NOT_READY | 409 | Playback ou download antes de `ready` |
| VIDEO_NOT_REPROCESSABLE | 409 | Reprocessar sem falha transitória |
| QUEUE_UNAVAILABLE | 503 | Job não pôde ser enfileirado |

### Events/Messages

#### video.process (fila `video-processing`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoQueueService` (per `phase-03-videos/TD-02`)
**Consumer:** `VideoProcessor`, no serviço `video-worker` (per `phase-03-videos/TD-04`)
**Trigger:** conclusão do upload ou pedido de reprocessamento
**Delivery semantics:** at-least-once; 3 tentativas com backoff exponencial; processamento idempotente (per `phase-03-videos/TD-02`)

#### videos.cleanup (fila `video-maintenance`)

**Payload:**

```json
{}
```

**Producer:** job scheduler registrado pelo worker
**Consumer:** `VideoMaintenanceProcessor`
**Trigger:** a cada hora; remove uploads não concluídos há mais de 7 dias (per `phase-03-videos/TD-09`)
**Delivery semantics:** at-least-once; execução idempotente

---

## Dependency Map

```
SI-03.1 (root)
├── SI-03.2 — depends on SI-03.1
│   └── SI-03.9 — depends on SI-03.2
├── SI-03.3 — depends on SI-03.1
│   └── SI-03.5 — depends on SI-03.2 + SI-03.3
│       ├── SI-03.6 — depends on SI-03.5
│       ├── SI-03.7 — depends on SI-03.5
│       └── SI-03.8 — depends on SI-03.4 + SI-03.5
└── SI-03.4 — depends on SI-03.1

SI-03.10 — depends on SI-03.3 + SI-03.4 + SI-03.9
├── SI-03.11 — depends on SI-03.10
│   └── SI-03.12 — depends on SI-03.8 + SI-03.11
├── SI-03.13 — depends on SI-03.6 + SI-03.10
└── SI-03.14 — depends on SI-03.10

SI-03.15 — depends on SI-03.5, SI-03.6, SI-03.7, SI-03.8, SI-03.12, SI-03.13
```

---

## Deliverables

- [ ] SI-03.1 — Infraestrutura, Dependências e Configuração
- [x] SI-03.2 — Módulo de Armazenamento
- [x] SI-03.3 — Entidade Video e Migração
- [x] SI-03.4 — Módulo de Fila e Produtor
- [x] SI-03.5 — Iniciar Upload
- [x] SI-03.6 — Consultar Vídeo
- [x] SI-03.7 — Retomar Upload
- [x] SI-03.8 — Concluir Upload
- [x] SI-03.9 — Serviço de Mídia
- [x] SI-03.10 — Worker e Pipeline de Processamento
- [x] SI-03.11 — Tratamento de Falhas do Processamento
- [ ] SI-03.12 — Reprocessar Vídeo
- [ ] SI-03.13 — Playback e Download
- [ ] SI-03.14 — Limpeza Periódica de Uploads
- [ ] SI-03.15 — Contrato OpenAPI e Documentação

**Full test suites:**

- [ ] Testes unitários e de integração passam (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] Testes E2E passam (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Checagem de tipos passa (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passa (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Build passa (`cd nestjs-project && docker compose exec nestjs-api npm run build`)
