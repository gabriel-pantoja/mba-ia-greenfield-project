import request from 'supertest';
import { QueueUnavailableException } from '../src/common/exceptions/domain.exception';
import { VideoQueueService } from '../src/queue/video-queue.service';
import {
  FailureReason,
  ProcessingStatus,
} from '../src/videos/entities/video.entity';
import {
  createVideosTestContext,
  startUpload,
  VideosTestContext,
} from './videos-e2e.helpers';

describe('POST /videos/:publicId/reprocess (e2e)', () => {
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

  const failedVideo = async (failure_reason: FailureReason) => {
    const { id } = await startUpload(context, owner);
    await context.videos.update(
      { public_id: id },
      { processing_status: ProcessingStatus.FAILED, failure_reason },
    );
    return id;
  };
  const reprocess = (id: string, authorization = owner) =>
    request(context.app.getHttpServer())
      .post(`/videos/${id}/reprocess`)
      .set('Authorization', authorization);
  const find = (id: string) =>
    context.videos.findOneByOrFail({ public_id: id });

  it('queues again a video that failed for a temporary reason', async () => {
    const id = await failedVideo(FailureReason.PROCESSING_FAILED);

    const res = await reprocess(id).expect(202);

    expect(res.body).toEqual({ id, processing_status: 'processing' });
    expect(await find(id)).toMatchObject({
      processing_status: 'processing',
      failure_reason: null,
    });
    expect(await context.queue.getJobCountByTypes('waiting')).toBe(1);
  });

  it('refuses a permanent failure and other callers', async () => {
    const id = await failedVideo(FailureReason.INVALID_MEDIA);

    const res = await reprocess(id).expect(409);
    expect(res.body).toMatchObject({ error: 'VIDEO_NOT_REPROCESSABLE' });
    expect((await find(id)).processing_status).toBe('failed');
    expect(await context.queue.getJobCountByTypes('waiting')).toBe(0);

    const other = await context.signIn('other@example.com');
    await reprocess(id, other).expect(404);
    await request(context.app.getHttpServer())
      .post(`/videos/${id}/reprocess`)
      .expect(401);
  });

  it('stays failed when the queue is unavailable', async () => {
    const id = await failedVideo(FailureReason.PROCESSING_FAILED);
    jest
      .spyOn(
        context.app.get(VideoQueueService, { strict: false }),
        'enqueueProcessing',
      )
      .mockRejectedValueOnce(new QueueUnavailableException());

    const res = await reprocess(id).expect(503);

    expect(res.body).toMatchObject({ error: 'QUEUE_UNAVAILABLE' });
    expect((await find(id)).processing_status).toBe('failed');
  });
});
