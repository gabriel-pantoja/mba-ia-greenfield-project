---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-30T14:06:36-03:00"
  bullmq:
    version: "^6.9.8"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-30T14:06:36-03:00"
  ioredis:
    version: "^5.11.1"
    context7_id: "/redis/ioredis"
    fetched_at: "2026-12-30T14:06:36-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1199.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-30T14:06:36-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1199.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-30T14:06:36-03:00"
  "@aws-sdk/lib-storage":
    version: "^3.1199.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-30T14:06:36-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-30T14:06:36-03:00"
---

# phase-03-videos — Library References

Distilled docs for the libraries decided in this phase, pulled via Context7. This file was written after the implementation: versions are the ones declared in `nestjs-project/package.json`, and usage notes match the code.

Context7 serves these sources from their main branch, not from a tagged release, so a snippet may be newer than the installed version.

### @nestjs/bullmq

**Used by:** TD-02 — `queue/`, `video-processing/`.

- `BullModule.forRootAsync({ imports, inject, useFactory })` sets the shared connection; `registerQueueAsync` or `registerQueue` declares each queue.
- A consumer is a class with `@Processor(queueName)` that extends `WorkerHost` and implements `process(job)`.
- `@OnWorkerEvent('failed')` binds a listener to the BullMQ `Worker` of that processor.
- `@InjectQueue(queueName)` injects the `Queue` in producers.
- Stay on 11.x: the 12.x line is published as ESM (TD-02).

### bullmq

**Used by:** TD-02 — producer, processors and cleanup schedule.

- Retries only happen with `attempts`; `backoff: { type: 'exponential', delay }` waits `2^(attempts - 1) * delay` ms.
- Throwing `UnrecoverableError` in a processor fails the job without further retries.
- Adding a job whose `jobId` already exists does nothing. `removeOnComplete` / `removeOnFail` free the id, which is what allows reprocessing.
- `queue.upsertJobScheduler(id, { every }, { name, opts })` creates or updates one repeatable schedule per id.

### ioredis

**Used by:** TD-02 — explicit peer dependency of BullMQ 6; connection options only.

- `enableOfflineQueue` (default `true`): when `false`, a command fails at once if the connection is not ready.
- `maxRetriesPerRequest` (default `20`): retries before a queued command is rejected; `null` removes the limit.
- The producer connection sets `false` and `1`, so an unavailable Redis turns into an HTTP error. Workers keep the defaults BullMQ applies.

### @aws-sdk/client-s3

**Used by:** TD-03 — `storage/`.

- A custom S3 server needs `endpoint` and `forcePathStyle: true` (v2 called it `s3ForcePathStyle`).
- Multipart flow: `CreateMultipartUpload`, `UploadPart`, `ListParts` (paginated with `PartNumberMarker`), `CompleteMultipartUpload` or `AbortMultipartUpload`.
- `requestChecksumCalculation` and `responseChecksumValidation` default to `WHEN_SUPPORTED`. With `WHEN_REQUIRED` no automatic checksum is added, so it is not signed into the part URLs sent to the browser.

### @aws-sdk/s3-request-presigner

**Used by:** TD-03 (part URLs), TD-07 (playback, download and thumbnail URLs).

- `getSignedUrl(client, command, { expiresIn })`; without `expiresIn` the URL lasts 900 seconds.
- The signature covers the host, so URLs for the browser are signed by a client that points to the public endpoint.

### @aws-sdk/lib-storage

**Used by:** TD-05 — upload of the thumbnail and the remuxed file by the worker.

- `new Upload({ client, params: { Bucket, Key, Body, ContentType } }).done()` accepts a stream and does the multipart upload itself.
- Defaults: `queueSize: 4`, `partSize` of 5 MB (the minimum), `leavePartsOnError: false`.
- S3 allows 10,000 parts per upload. `Upload` raises the part size by itself only when it knows the total length of the body.
