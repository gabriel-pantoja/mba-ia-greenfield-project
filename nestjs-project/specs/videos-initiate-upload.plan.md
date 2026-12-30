---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.5
target_file: test/videos-initiate-upload.e2e-spec.ts
---

# POST /videos Test Plan

## Application Overview

Inicia o upload: cria o rascunho no canal do usuário, abre o multipart no armazenamento e devolve uma URL assinada por parte.

## Test Scenarios

### 1. POST /videos

**Setup:** bootstrap com `AppModule` real, `ValidationPipe` e filtros como em `main.ts` (ver `nestjs-project/test/auth.e2e-spec.ts`); `beforeEach` com `cleanAllTables`, `throttlerStorage.storage.clear()` e fila `video-processing` esvaziada; `afterAll` com `app.close()`. PostgreSQL, Redis e SeaweedFS reais, com o serviço `video-worker` parado para não consumir os jobs verificados. Usuários são registrados, confirmados e logados pelas rotas de `/auth`.

#### 1.1. inicia-upload-cria-rascunho

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Usuário autenticado envia `POST /videos` com `file_name: 'aula.mp4'`, `content_type: 'video/mp4'`, `size_bytes: 104857601`
    - expect: status `201`; `id` com 11 caracteres base64url
    - expect: header `Location: /videos/{id}`
    - expect: `publication_status: 'draft'`, `processing_status: 'uploading'`, `part_size: 104857600`
    - expect: `parts` com 2 itens (`part_number` 1 e 2), cada um com `url` assinada
    - expect: banco: uma linha em `videos` no canal do usuário, com `upload_id` preenchido

#### 1.2. recusa-arquivo-acima-de-10gib

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Usuário autenticado envia `POST /videos` com `size_bytes: 10737418241`
    - expect: status `413`, `error: 'VIDEO_TOO_LARGE'` (e não `400`)
    - expect: banco: nenhuma linha em `videos`

#### 1.3. rejeita-corpo-invalido

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Usuário autenticado envia `POST /videos` com `content_type: 'video/quicktime'`
    - expect: status `400`, `error: 'VALIDATION_ERROR'`
    - expect: banco: nenhuma linha em `videos`

#### 1.4. exige-autenticacao

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Chamada anônima envia `POST /videos` com corpo válido
    - expect: status `401`
    - expect: banco: nenhuma linha em `videos`

#### 1.5. limita-120-por-minuto-por-usuario

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-30T06:21:06Z

**Steps:**
  1. Usuário autenticado faz 120 `POST /videos` no mesmo minuto, com corpo inválido para não abrir multiparts
    - expect: todas retornam `400`
  2. O mesmo usuário faz a 121ª chamada
    - expect: status `429`
  3. Outro usuário autenticado faz um `POST /videos` com corpo inválido
    - expect: status `400`: o limite é por usuário
  4. Com o `throttlerStorage` limpo, envia 11 `POST /auth/login` no mesmo minuto
    - expect: a 11ª retorna `429`: o login continua em 10/min
