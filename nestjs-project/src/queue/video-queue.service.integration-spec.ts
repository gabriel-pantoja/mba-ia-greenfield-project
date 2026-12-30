import { randomUUID } from 'crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { QueueUnavailableException } from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import { VIDEO_PROCESSING_QUEUE } from './queue.constants';
import { QueueModule } from './queue.module';
import { VideoQueueService } from './video-queue.service';

const compile = () =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
      QueueModule,
    ],
  }).compile();

// Needs the video-worker service stopped, otherwise it consumes the jobs
describe('VideoQueueService (integration)', () => {
  let module: TestingModule;
  let service: VideoQueueService;
  let queue: Queue;

  beforeAll(async () => {
    module = await compile();
    service = module.get(VideoQueueService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await queue.waitUntilReady();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('should store one job with retries and exponential backoff', async () => {
    const videoId = randomUUID();

    await service.enqueueProcessing(videoId);
    await service.enqueueProcessing(videoId);

    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
    const job = await queue.getJob(videoId);
    expect(job?.data).toEqual({ videoId });
    expect(job?.opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: true,
      removeOnFail: true,
    });
  });

  it('should fail with QUEUE_UNAVAILABLE when Redis is unreachable', async () => {
    const port = process.env.REDIS_PORT;
    process.env.REDIS_PORT = '1';
    const offline = await compile();

    await expect(
      offline.get(VideoQueueService).enqueueProcessing(randomUUID()),
    ).rejects.toThrow(QueueUnavailableException);

    process.env.REDIS_PORT = port;
    void offline.close();
  }, 15000);
});
