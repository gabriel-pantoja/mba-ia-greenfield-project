---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: test/videos-resume-upload.e2e-spec.ts
---

# GET /videos/:publicId/upload Test Plan

## Application Overview

Permite retomar um upload interrompido: informa as partes já gravadas e assina somente as que faltam.

## Test Scenarios

### 1. GET /videos/:publicId/upload

**Setup:** bootstrap com `AppModule` real, `ValidationPipe` e filtros como em `main.ts` (ver `nestjs-project/test/auth.e2e-spec.ts`); `beforeEach` com `cleanAllTables`, `throttlerStorage.storage.clear()` e fila `video-processing` esvaziada; `afterAll` com `app.close()`. PostgreSQL, Redis e SeaweedFS reais, com o serviço `video-worker` parado para não consumir os jobs verificados. Usuários são registrados, confirmados e logados pelas rotas de `/auth`.

#### 1.1. retoma-com-uma-parte-enviada

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Dono inicia upload com `size_bytes: 104857601` (2 partes) e faz `PUT` de 1 byte na URL da parte 2, a última, evitando enviar 100 MiB
    - expect: o `PUT` retorna `200` com header `ETag`
  2. Dono envia `GET /videos/:publicId/upload`
    - expect: status `200`, `part_size: 104857600`
    - expect: `uploaded_parts` com um item: `part_number: 2`, o `etag` recebido e `size: 1`
    - expect: `parts` com um item: `part_number: 1` e `url`

#### 1.2. recusa-fora-de-uploading

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Vídeo do dono é gravado no banco com `processing_status: 'processing'` e o dono envia `GET /videos/:publicId/upload`
    - expect: status `409`, `error: 'UPLOAD_NOT_IN_PROGRESS'`
  2. Outro usuário envia o mesmo `GET`
    - expect: status `404`, `error: 'VIDEO_NOT_FOUND'`
  3. Chamada anônima envia o mesmo `GET`
    - expect: status `401`
