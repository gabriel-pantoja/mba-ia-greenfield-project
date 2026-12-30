---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.13
target_file: test/videos-playback-download.e2e-spec.ts
---

# GET /videos/:publicId/playback · download Test Plan

## Application Overview

Entrega ao dono URLs assinadas, válidas por 6 horas, para assistir e baixar direto do armazenamento.

## Test Scenarios

### 1. GET /videos/:publicId/playback · GET /videos/:publicId/download

**Setup:** bootstrap com `AppModule` real, `ValidationPipe` e filtros como em `main.ts` (ver `nestjs-project/test/auth.e2e-spec.ts`); `beforeEach` com `cleanAllTables`, `throttlerStorage.storage.clear()` e fila `video-processing` esvaziada; `afterAll` com `app.close()`. PostgreSQL, Redis e SeaweedFS reais, com o serviço `video-worker` parado para não consumir os jobs verificados. Usuários são registrados, confirmados e logados pelas rotas de `/auth`.

#### 1.1. playback-com-range

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Um objeto pequeno é gravado em `videos/{id}/playback.mp4` e o vídeo do dono é marcado `ready` com essa `playback_key`
  2. Dono envia `GET /videos/:publicId/playback`
    - expect: status `200` com `url` e `expires_at` ISO-8601 cerca de 6 h à frente
  3. Cliente faz `GET` na `url` com `Range: bytes=0-3`
    - expect: status `206` com os 4 primeiros bytes

#### 1.2. download-como-anexo

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Com o vídeo `ready` e `original_filename: 'minha aula.webm'` servido como MP4, o dono envia `GET /videos/:publicId/download`
    - expect: status `200` com `url` e `expires_at`
  2. Cliente faz `GET` na `url`
    - expect: header `Content-Disposition` começa com `attachment` e traz o nome codificado, com extensão `.mp4`

#### 1.3. recusa-antes-de-ready

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Com o vídeo ainda `uploading`, o dono envia o `GET` de playback e o de download
    - expect: ambos retornam `409`, `error: 'VIDEO_NOT_READY'`

#### 1.4. outro-usuario-nao-ve

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Outro usuário envia os dois `GET` sobre um vídeo `ready`
    - expect: ambos retornam `404`, `error: 'VIDEO_NOT_FOUND'`
  2. Chamada anônima envia os dois `GET`
    - expect: ambos retornam `401`
