---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: test/videos-complete-upload.e2e-spec.ts
---

# POST /videos/:publicId/upload/complete Test Plan

## Application Overview

Fecha o multipart, confere o tamanho real do objeto e enfileira o processamento.

## Test Scenarios

### 1. POST /videos/:publicId/upload/complete

**Setup:** bootstrap com `AppModule` real, `ValidationPipe` e filtros como em `main.ts` (ver `nestjs-project/test/auth.e2e-spec.ts`); `beforeEach` com `cleanAllTables`, `throttlerStorage.storage.clear()` e fila `video-processing` esvaziada; `afterAll` com `app.close()`. PostgreSQL, Redis e SeaweedFS reais, com o serviço `video-worker` parado para não consumir os jobs verificados. Usuários são registrados, confirmados e logados pelas rotas de `/auth`.

#### 1.1. conclui-e-enfileira

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Dono inicia um upload de 1 parte e faz `PUT` do conteúdo na URL assinada
    - expect: `200` com `ETag`
  2. Dono envia `POST /videos/:publicId/upload/complete` com `parts: [{ part_number: 1, etag }]`
    - expect: status `202` com `id` e `processing_status: 'processing'`
    - expect: fila `video-processing` com um job cujo `jobId` e `data.videoId` são o UUID do vídeo
    - expect: banco: `processing_status = processing` e `size_bytes` igual ao tamanho real
  3. Dono repete a chamada
    - expect: status `409`, `error: 'UPLOAD_NOT_IN_PROGRESS'`

#### 1.2. rejeita-etag-errado

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Dono envia a parte e conclui com um `etag` diferente do recebido
    - expect: status `422`, `error: 'INVALID_UPLOAD_PARTS'`
    - expect: banco: o vídeo continua `uploading`; fila vazia
  2. Dono envia `parts: []`
    - expect: status `400`, `error: 'VALIDATION_ERROR'`
  3. Outro usuário e uma chamada anônima tentam concluir
    - expect: `404 VIDEO_NOT_FOUND` e `401`, respectivamente

#### 1.3. tamanho-real-acima-do-limite

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Dono envia a parte; spy em `StorageService.headObject` devolve tamanho 10737418241
  2. Dono conclui o upload
    - expect: status `413`, `error: 'VIDEO_TOO_LARGE'`
    - expect: banco: `processing_status = failed`, `failure_reason = FILE_TOO_LARGE`
    - expect: com o spy restaurado, o objeto não existe mais no armazenamento
    - expect: fila vazia

#### 1.4. fila-indisponivel-permite-repetir

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Dono envia a parte; spy de uma única chamada em `VideoQueueService` lança `QueueUnavailableException`
  2. Dono conclui o upload
    - expect: status `503`, `error: 'QUEUE_UNAVAILABLE'`
    - expect: banco: o vídeo continua `uploading`
  3. Dono repete a mesma chamada
    - expect: status `202` com `processing_status: 'processing'`
    - expect: um job na fila
