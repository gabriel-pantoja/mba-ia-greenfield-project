---
scope_type: phase
related_phases: [3]
status: finalized
date: 2026-12-30
scope_description: "Backend foundation for video upload and processing: object storage, job queue, direct-to-storage upload, worker, thumbnail generation, streaming and download delivery, public video ID, and status lifecycle."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — upload endpoints, video entity, queue, worker, storage integration, streaming and download URLs, plus the new Compose services (storage, Redis, worker).
- `next-frontend/` — no open decision of its own: no Phase 03 capability asks for a screen. It appears only as the consumer of the `Cross-layer` contracts (TD-03, TD-06, TD-07, TD-08, TD-09). Upload UI and player belong to later phases.

**Inherited, not reopened:** namespaced config with `registerAs` + Joi validation, custom JWT guard, domain exception filter, `@nestjs/swagger`, Strict BFF with a single server-only `API_URL` (`next-frontend-config-base/TD-03`).

---

## TD-01: S3-Compatible Storage Server for Local Development

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The architecture diagram names "S3 or MinIO". The application code talks to the S3 API either way; this decides which server runs in Docker Compose. The MinIO community repository has been [archived since 2026-04-25](https://github.com/minio/minio) and is no longer maintained.

**Options:**

### Option A: SeaweedFS (`chrislusf/seaweedfs`)
- Distributed storage with an S3 gateway. Runs as a single container in development.
- **Pros:** Apache-2.0, long-lived project. Supports multipart upload, presigned URLs and bucket CORS.
- **Cons:** Broader than needed (also a filesystem); configuration is less familiar than MinIO's.

### Option B: RustFS (`rustfs/rustfs`)
- S3 server positioned as a MinIO-like replacement.
- **Pros:** Apache-2.0, closest to the MinIO experience.
- **Cons:** Young project; some features are still marked alpha.

### Option C: Garage
- Lightweight self-hosted S3 server.
- **Pros:** Small footprint; multipart and presigned URLs documented as implemented.
- **Cons:** No bucket policies, object ACLs or versioning; extra cluster-layout setup even for one node.

**Recommendation:** **Option A (SeaweedFS)** — It covers the three features this phase depends on (multipart, presigned URLs, CORS) in a maintained, permissively licensed project. Production can use AWS S3 or any compatible service through configuration only.

**Decision:** A (SeaweedFS)

---

## TD-02: Background Job Queue

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** Processing runs after the upload, outside the HTTP request, and can take minutes for large files. The diagram leaves the queue as "TBD".

**Options:**

### Option A: BullMQ on Redis (`@nestjs/bullmq`)
- Redis-backed queue with official NestJS integration (`@Processor`, `WorkerHost`).
- **Pros:** First-class DI integration; automatic lock renewal for long jobs; retries with backoff and stalled-job recovery built in.
- **Cons:** New service (Redis, which must run with `maxmemory-policy=noeviction`). Saving to the DB and enqueuing are not one transaction.

### Option B: pg-boss on PostgreSQL
- Queue stored in the existing database.
- **Pros:** No new infrastructure; enqueue can join the DB transaction; heartbeats for long jobs.
- **Cons:** No official NestJS module (provider and lifecycle are hand-written); queue load shares the application database. Default job expiration (15 min) must be raised.

### Option C: RabbitMQ
- Dedicated message broker.
- **Pros:** Mature routing and delivery guarantees; language-agnostic consumers.
- **Cons:** New service with more operational surface; retries and backoff need extra topology. No routing need in this project.

**Recommendation:** **Option A (BullMQ)** — The NestJS integration and the job lifecycle features fit long FFmpeg jobs with the least custom code, which justifies one more container. Option B is a strong alternative if avoiding Redis matters more. Install `@nestjs/bullmq@^11.0.5` (the 12.x line is published as ESM), `bullmq@^6` and `ioredis@^5` (an explicit peer dependency in BullMQ 6). BullMQ 6 also has a PostgreSQL backend, but `@nestjs/bullmq` 11.0.5 does not pass a backend factory to its queues and workers, so it is not used here.

Policy: 3 attempts with exponential backoff; the processor is idempotent (deterministic storage keys, safe to run twice). If enqueuing fails, the "complete upload" call returns an error and the client repeats it.

**Decision:** A (BullMQ on Redis)

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.x`, `ioredis@^5.x`

---

## TD-03: Upload Protocol for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** The project plan requires 10GB uploads that do not degrade the system and can resume after a connection failure. The choice fixes the handshake both sides implement.

**Options:**

### Option A: S3 multipart upload with presigned URLs
- The API creates the draft and the multipart upload, and signs one URL per part. The browser sends parts straight to storage, then asks the API to complete.
- **Pros:** File bytes never cross the API or the BFF; failed parts are retried alone; resume by listing uploaded parts; works on any S3 service.
- **Cons:** The client splits the file and tracks ETags; requires bucket CORS and a storage endpoint reachable by the browser; abandoned uploads need cleanup.

### Option B: tus protocol through the API (`@tus/server` + `@tus/s3-store`)
- The browser uploads with a tus client to an API endpoint, which writes to storage.
- **Pros:** Standardized resumable protocol with ready clients; server hooks for draft creation and completion.
- **Cons:** All bytes pass through the API process, and through the BFF unless the browser calls the API directly, which the Strict BFF decision forbids.

**Recommendation:** **Option A (presigned multipart)** — It is the only option that meets "without impact on performance" by construction and keeps the Strict BFF rule intact.

Contract:
1. **Initiate** (authenticated): validates name, type and declared size (limit 10 GiB); creates the video as draft; returns video ID, part size (100 MiB) and part URLs.
2. **Upload**: the browser `PUT`s each part to storage and keeps each `ETag`.
3. **Resume**: the API lists parts already stored and signs new URLs for the missing ones.
4. **Complete**: the API completes the multipart upload, checks the real object size (a presigned URL does not enforce it), rejects and deletes if over the limit, then enqueues the job.

**Decision:** A (S3 multipart upload with presigned URLs)

**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

---

## TD-04: Worker Deployment Topology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** FFmpeg is CPU and disk intensive. Depends on TD-02.

**Options:**

### Option A: Separate Compose service, same NestJS codebase
- A second entrypoint boots an application context with only the processing modules, in its own container.
- **Pros:** API stays responsive; reuses entities, config and storage module; scales independently; matches the diagram's "Video Worker".
- **Cons:** Second entrypoint and Compose service to maintain.

### Option B: Processor inside the API process
- The `@Processor` is registered in `AppModule`.
- **Pros:** Simplest setup.
- **Cons:** FFmpeg competes with HTTP requests for CPU, memory and disk; cannot scale separately.

### Option C: Separate subproject
- A new worker project with its own dependencies.
- **Pros:** Full isolation; free choice of stack.
- **Cons:** Duplicates entities, config and tooling.

**Recommendation:** **Option A** — Isolation at runtime without duplicating code. The image that runs the worker needs `ffmpeg` installed.

**Decision:** A (separate service, same codebase)

---

## TD-05: Video Processing and Thumbnail Generation

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The worker needs duration, metadata and one frame from a file of up to 10GB.

**Options:**

### Option A: `ffprobe`/`ffmpeg` reading a presigned URL
- The worker calls the binaries as child processes; they read the object over HTTP with range requests.
- **Pros:** No full download for metadata and thumbnail; no wrapper dependency; child processes keep the Node event loop free, so the job lock keeps renewing.
- **Cons:** Sensitive to network failures mid-read; output parsing is hand-written.

### Option B: Download to temporary disk, then process
- The worker copies the object locally before running FFmpeg.
- **Pros:** Predictable I/O; easy to debug.
- **Cons:** Up to 10GB of disk and transfer before any work starts.

### Option C: Managed transcoding service
- Delegate to an external media service.
- **Pros:** No FFmpeg to operate.
- **Cons:** Cost, provider lock-in and no local equivalent in Docker.

**Recommendation:** **Option A** — Metadata and one frame need only a fraction of the file. The faststart remux of TD-06 still writes a full output file, so the worker needs temporary disk about the size of the video, per concurrent job.

Rules:
- `ffprobe` with JSON output: duration, resolution, container, video and audio codecs, size.
- Thumbnail: one frame at 10% of the duration, JPEG, at most 1280px wide, stored under the video's key prefix.
- Unreadable file or unsupported codec is a permanent failure (no retry).

**Decision:** A (`ffprobe`/`ffmpeg` over presigned URL)

**Libraries:** `@aws-sdk/lib-storage@^3.x`

---

## TD-06: Streaming Format

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo)

**Context:** Playback must start before the file is downloaded. The format determines what the worker produces and which player the frontend needs.

**Options:**

### Option A: Progressive MP4/WebM with HTTP Range, MP4 remuxed to faststart
- The worker moves the MP4 index to the start (`-c copy -movflags +faststart`); the native `<video>` element requests byte ranges.
- **Pros:** No re-encoding; fast and lossless; no player library; one object per video.
- **Cons:** Single quality; accepted formats are limited; temporary disk for the remux.

### Option B: Progressive playback of the original, untouched
- Serve exactly what was uploaded.
- **Pros:** No processing for playback.
- **Cons:** MP4 files with the index at the end start slowly; no control over compatibility.

### Option C: HLS with transcoding
- Generate several renditions and playlists.
- **Pros:** Adaptive bitrate; accepts any input format.
- **Cons:** Very heavy for 10GB files; multiplies storage; needs a player library and per-segment access control.

**Recommendation:** **Option A** — It meets the streaming requirement at a fraction of the cost. No Phase 03 capability asks for adaptive quality; HLS can be added later as another processing step.

Rules:
- Accepted: MP4 (H.264 + AAC) and WebM (VP8/VP9 + Opus/Vorbis). Anything else ends as `failed`.
- After a successful remux the MP4 original is deleted; the remux keeps the same streams. WebM is kept as uploaded.

**Decision:** A (progressive with faststart remux)

**Revisions:**

- 2026-12-30 — Audio is optional. A video without an audio track is accepted; when an audio track exists, its codec must be on the accepted list. _Rationale:_ silent screen recordings are legitimate uploads.

---

## TD-07: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário", "Serviço de armazenamento de arquivos (vídeos e thumbnails)"

**Context:** The browser needs a URL for playback, download and thumbnail, while drafts must not be public. Depends on TD-06.

**Options:**

### Option A: Short-lived presigned GET URLs issued by the API
- The API checks access and returns a signed storage URL; download adds a `Content-Disposition: attachment` override.
- **Pros:** Access rules stay in the API; bytes go directly from storage, which handles Range.
- **Cons:** URLs expire (the player may need a new one) and can be shared until then.

### Option B: Public-read bucket
- Objects have permanent public URLs.
- **Pros:** Simple and cacheable.
- **Cons:** Drafts become readable by anyone with the URL; no revocation.

### Option C: Proxy through the API
- The API streams the object and implements Range.
- **Pros:** Access checked on every request.
- **Cons:** All video traffic goes through the API and the BFF.

**Recommendation:** **Option A** — Controls access to drafts without carrying video bytes in the application.

Rules: URL lifetime of 6 hours for playback and download. In Phase 03 every video is a draft, so only the owner gets a URL; anonymous access arrives with publication (Phases 04 and 05).

**Decision:** A (presigned GET URLs)

**Libraries:** `@aws-sdk/s3-request-presigner@^3.x`

**Revisions:**

- 2026-12-30 — Access in Phase 03. Only the video's owner gets playback and download URLs; anonymous access arrives with publication (Phases 04 and 05). _Rationale:_ every video in this phase is a draft, and drafts must not be public.

---

## TD-08: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** The project plan asks for a short, unique URL that never collides. The identifier appears in frontend routes and API paths.

**Options:**

### Option A: Random short public ID with a unique index
- `crypto.randomBytes(8).toString('base64url')` (11 characters), separate from the UUID primary key; regenerate on conflict.
- **Pros:** Short, not enumerable, no new dependency; uniqueness guaranteed by the database.
- **Cons:** Extra column; insert needs a conflict retry.

### Option B: The UUID primary key
- Use the `id` in URLs.
- **Pros:** Nothing to add.
- **Cons:** 36 characters; does not meet "short".

### Option C: Sqids over a numeric sequence
- Encode a sequence number.
- **Pros:** Short; collision-free by construction.
- **Cons:** Reversible, so unlisted videos could be guessed; new dependency.

**Recommendation:** **Option A** — Short and unguessable, which matters for the unlisted visibility coming in Phase 04.

**Decision:** A (random short public ID)

---

## TD-09: Video Status Lifecycle

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** API, worker and frontend must agree on what state a video is in. Phase 04 adds the draft → publish flow on top of this.

**Options:**

### Option A: Two fields, processing status and publication status
- `processing_status` tracks the file; `publication_status` tracks the owner's intent.
- **Pros:** Each concern evolves alone; the owner can edit a draft while it processes; Phase 04 only adds a transition.
- **Cons:** Readers must check both fields.

### Option B: One status enum
- `uploading → processing → draft → published`, plus `failed`.
- **Pros:** One field to query.
- **Cons:** Mixes two concerns; "draft" would not exist at upload start, against the pre-registration capability.

**Recommendation:** **Option A** — The video is a draft from the first request while processing advances independently.

Values:
- `publication_status`: `draft` (Phase 04 adds `published`).
- `processing_status`: `uploading → processing → ready | failed`.

| From | To | Trigger |
|------|----|---------|
| — | `uploading` | Initiate upload (TD-03) |
| `uploading` | `processing` | Complete upload accepted and job enqueued |
| `processing` | `ready` | Worker finishes metadata, thumbnail and playable file |
| `processing` | `failed` | Permanent error, or last retry exhausted; reason is stored |

The client learns about progress by polling the video resource. Uploads never completed leave a draft in `uploading` and orphan parts in storage; both need periodic cleanup, with the mechanism left to implementation.

**Decision:** A (separate processing and publication status)

**Revisions:**

- 2026-12-30 — Video endpoints are limited to 120 requests per minute per authenticated user, per route; auth endpoints keep 10 per minute per IP. _Rationale:_ status polling through the BFF would exhaust the global per-IP limit.
- 2026-12-30 — Uploads not completed within 7 days of their start are removed (draft and stored parts). _Rationale:_ leaves room to resume an interrupted 10GB upload.
- 2026-12-30 — Failure handling. Permanent failures (invalid media, real size over the limit) end as `failed` and the file is deleted. Transient failures, after the last retry, end as `failed` with the file kept, and the owner can request reprocessing. This adds two transitions: `uploading` → `failed` (real size over the limit) and `failed` → `processing` (reprocess after a transient failure). _Rationale:_ a temporary outage must not cost a 10GB re-upload.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|----------------|--------|
| TD-01 | Backend | S3-compatible storage server | SeaweedFS | A |
| TD-02 | Backend | Background job queue | BullMQ on Redis | A |
| TD-03 | Cross-layer | Upload protocol | Presigned S3 multipart | A |
| TD-04 | Backend | Worker topology | Separate service, same codebase | A |
| TD-05 | Backend | Processing and thumbnail | `ffprobe`/`ffmpeg` over presigned URL | A |
| TD-06 | Cross-layer | Streaming format | Progressive with faststart remux | A |
| TD-07 | Cross-layer | Streaming and download delivery | Presigned GET URLs | A |
| TD-08 | Cross-layer | Unique video URL | Random short public ID | A |
| TD-09 | Cross-layer | Status lifecycle | Separate processing and publication status | A |

## Notes for Planning

- **Two storage endpoints:** the API and worker reach storage by Compose service name, but a presigned URL is used by the browser and its signature includes the host. Configure an internal endpoint and a public one. The public one is `localhost` in development, a deliberate exception to the service-name rule. Tests running inside a container must sign against the internal endpoint.
- **CORS:** the bucket must allow `PUT` and `GET` from the frontend origin and expose `ETag`.
- **AWS SDK:** verify the default request checksum behavior against SeaweedFS with presigned part uploads; `requestChecksumCalculation: 'WHEN_REQUIRED'` is the likely setting.
- **Out of scope, follow-up:** update `docs/diagrams/software-arch.mermaid` ("S3 or MinIO", queue "TBD").
