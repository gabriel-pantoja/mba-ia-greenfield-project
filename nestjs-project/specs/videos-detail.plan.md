---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: test/videos-detail.e2e-spec.ts
---

# GET /videos/:publicId Test Plan

## Application Overview

Permite ao dono ler o vídeo e acompanhar o processamento; para qualquer outro usuário o vídeo não existe.

## Test Scenarios

### 1. GET /videos/:publicId

**Setup:** bootstrap com `AppModule` real, `ValidationPipe` e filtros como em `main.ts` (ver `nestjs-project/test/auth.e2e-spec.ts`); `beforeEach` com `cleanAllTables`, `throttlerStorage.storage.clear()` e fila `video-processing` esvaziada; `afterAll` com `app.close()`. PostgreSQL, Redis e SeaweedFS reais, com o serviço `video-worker` parado para não consumir os jobs verificados. Usuários são registrados, confirmados e logados pelas rotas de `/auth`.

#### 1.1. dono-consulta-video-em-upload

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Dono inicia um upload e envia `GET /videos/:publicId`
    - expect: status `200` com `id`, `original_filename`, `content_type`, `size_bytes`, `created_at`
    - expect: `publication_status: 'draft'`, `processing_status: 'uploading'`
    - expect: `failure_reason`, `duration_seconds`, `width`, `height`, `container`, `video_codec`, `audio_codec` e `thumbnail_url` nulos
    - expect: corpo sem `upload_id`, `source_key`, `playback_key`, `thumbnail_key` e `channel_id`

#### 1.2. video-alheio-ou-inexistente-404

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Outro usuário autenticado envia `GET /videos/:publicId` do vídeo do dono
    - expect: status `404`, `error: 'VIDEO_NOT_FOUND'`
  2. Dono envia `GET /videos/AAAAAAAAAAA`
    - expect: status `404`, `error: 'VIDEO_NOT_FOUND'`
  3. Chamada anônima envia `GET /videos/:publicId`
    - expect: status `401`
