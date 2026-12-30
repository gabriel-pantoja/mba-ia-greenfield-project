import request from 'supertest';
import { QueueUnavailableException } from '../src/common/exceptions/domain.exception';
import { VideoQueueService } from '../src/queue/video-queue.service';
import { StorageService } from '../src/storage/storage.service';
import {
  createVideosTestContext,
  putPart,
  startUpload,
  VideosTestContext,
} from './videos-e2e.helpers';

describe('POST /videos/:publicId/upload/complete (e2e)', () => {
  let context: VideosTestContext;
  let owner: string;

  beforeAll(async () => {
    context = await createVideosTestContext();
  });
  afterAll(() => context.close());
  beforeEach(async () => {
    jest.restoreAllMocks();
    await context.reset();
    owner = await context.signIn('owner@example.com');
  });

  const uploadOnePart = async () => {
    const { id, parts } = await startUpload(context, owner);
    const etag = await putPart(parts[0].url, 'data');
    return { id, etag };
  };

  const complete = (id: string, body: object, authorization = owner) =>
    request(context.app.getHttpServer())
      .post(`/videos/${id}/upload/complete`)
      .set('Authorization', authorization)
      .send(body);

  const partsOf = (etag: string) => ({ parts: [{ part_number: 1, etag }] });

  const find = (id: string) =>
    context.videos.findOneByOrFail({ public_id: id });

  it('completes the upload and queues one job', async () => {
    const { id, etag } = await uploadOnePart();

    const res = await complete(id, partsOf(etag)).expect(202);

    expect(res.body).toEqual({ id, processing_status: 'processing' });
    const video = await find(id);
    expect(video.processing_status).toBe('processing');
    expect(video.size_bytes).toBe(4);
    const job = await context.queue.getJob(video.id);
    expect(job?.data).toEqual({ videoId: video.id });

    const again = await complete(id, partsOf(etag)).expect(409);
    expect(again.body).toMatchObject({ error: 'UPLOAD_NOT_IN_PROGRESS' });
  });

  it('rejects a wrong ETag, an empty list and other callers', async () => {
    const { id } = await uploadOnePart();
    const wrong = partsOf('"00000000000000000000000000000000"');

    const res = await complete(id, wrong).expect(422);
    expect(res.body).toMatchObject({ error: 'INVALID_UPLOAD_PARTS' });
    expect((await find(id)).processing_status).toBe('uploading');
    expect(await context.queue.getJobCountByTypes('waiting')).toBe(0);
    await complete(id, { parts: [] }).expect(400);

    const other = await context.signIn('other@example.com');
    await complete(id, wrong, other).expect(404);
    await request(context.app.getHttpServer())
      .post(`/videos/${id}/upload/complete`)
      .send(wrong)
      .expect(401);
  });

  it('deletes an object bigger than the limit', async () => {
    const { id, etag } = await uploadOnePart();
    const storage = context.app.get(StorageService, { strict: false });
    const spy = jest
      .spyOn(storage, 'headObject')
      .mockResolvedValue({ size: 10737418241 });

    const res = await complete(id, partsOf(etag)).expect(413);

    expect(res.body).toMatchObject({ error: 'VIDEO_TOO_LARGE' });
    const video = await find(id);
    expect(video.processing_status).toBe('failed');
    expect(video.failure_reason).toBe('FILE_TOO_LARGE');
    spy.mockRestore();
    expect(await storage.headObject(video.source_key!)).toBeNull();
    expect(await context.queue.getJobCountByTypes('waiting')).toBe(0);
  });

  it('can be repeated after the queue was unavailable', async () => {
    const { id, etag } = await uploadOnePart();
    jest
      .spyOn(
        context.app.get(VideoQueueService, { strict: false }),
        'enqueueProcessing',
      )
      .mockRejectedValueOnce(new QueueUnavailableException());

    const res = await complete(id, partsOf(etag)).expect(503);
    expect(res.body).toMatchObject({ error: 'QUEUE_UNAVAILABLE' });
    expect((await find(id)).processing_status).toBe('uploading');

    await complete(id, partsOf(etag)).expect(202);
    expect(await context.queue.getJobCountByTypes('waiting')).toBe(1);
  });
});
