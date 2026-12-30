---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.12
target_file: test/videos-reprocess.e2e-spec.ts
---

# POST /videos/:publicId/reprocess Test Plan

## Application Overview

Reenfileira um vídeo que falhou por erro transitório, sem novo upload.

## Test Scenarios

### 1. POST /videos/:publicId/reprocess

**Setup:** bootstrap com `AppModule` real, `ValidationPipe` e filtros como em `main.ts` (ver `nestjs-project/test/auth.e2e-spec.ts`); `beforeEach` com `cleanAllTables`, `throttlerStorage.storage.clear()` e fila `video-processing` esvaziada; `afterAll` com `app.close()`. PostgreSQL, Redis e SeaweedFS reais, com o serviço `video-worker` parado para não consumir os jobs verificados. Usuários são registrados, confirmados e logados pelas rotas de `/auth`.

#### 1.1. reprocessa-apos-falha-transitoria

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Vídeo do dono é gravado com `processing_status: 'failed'`, `failure_reason: 'PROCESSING_FAILED'`
  2. Dono envia `POST /videos/:publicId/reprocess`
    - expect: status `202` com `id` e `processing_status: 'processing'`
    - expect: banco: `processing` com `failure_reason` nulo
    - expect: um job na fila `video-processing`

#### 1.2. recusa-falha-permanente

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Vídeo do dono é gravado como `failed` com `failure_reason: 'INVALID_MEDIA'` e o dono pede o reprocessamento
    - expect: status `409`, `error: 'VIDEO_NOT_REPROCESSABLE'`
    - expect: banco inalterado; fila vazia
  2. Outro usuário e uma chamada anônima pedem o reprocessamento
    - expect: `404 VIDEO_NOT_FOUND` e `401`, respectivamente

#### 1.3. fila-indisponivel-no-reprocessamento

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Vídeo `failed` por `PROCESSING_FAILED`; spy de uma única chamada em `VideoQueueService` lança `QueueUnavailableException`
  2. Dono pede o reprocessamento
    - expect: status `503`, `error: 'QUEUE_UNAVAILABLE'`
    - expect: banco: o vídeo continua `failed`
