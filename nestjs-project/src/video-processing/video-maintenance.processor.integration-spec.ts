import { randomUUID } from 'crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { rootConfigModule, rootDatabaseModule } from '../config/root.modules';
import { VIDEO_MAINTENANCE_QUEUE } from '../queue/queue.constants';
import { UploadNotFoundError } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { ProcessingStatus, Video } from '../videos/entities/video.entity';
import { videoObjectKeys } from '../videos/videos.constants';
import { VideoMaintenanceProcessor } from './video-maintenance.processor';
import { VideoProcessingModule } from './video-processing.module';

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000);

describe('VideoMaintenanceProcessor (integration)', () => {
  let module: TestingModule;
  let processor: VideoMaintenanceProcessor;
  let storage: StorageService;
  let videos: Repository<Video>;
  let queue: Queue;
  let channel: Channel;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        rootConfigModule(),
        rootDatabaseModule(),
        VideoProcessingModule,
      ],
    }).compile();
    processor = module.get(VideoMaintenanceProcessor, { strict: false });
    storage = module.get(StorageService, { strict: false });
    queue = module.get(getQueueToken(VIDEO_MAINTENANCE_QUEUE), {
      strict: false,
    });
    const dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);

    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'cleanup@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'cleanup', nickname: 'cleanup', user_id: user.id });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(module.get(DataSource));
    await module.close();
  });

  const seed = async (status: ProcessingStatus, ageInDays: number) => {
    const id = randomUUID();
    const key = videoObjectKeys(id).source;
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    await videos.insert({
      id,
      public_id: id.slice(0, 11),
      channel_id: channel.id,
      original_filename: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 1,
      source_key: key,
      upload_id: uploadId,
      processing_status: status,
      created_at: daysAgo(ageInDays),
    });
    return { id, key, uploadId };
  };

  it('should remove only uploads abandoned for more than 7 days', async () => {
    const old = await seed(ProcessingStatus.UPLOADING, 8);
    const recent = await seed(ProcessingStatus.UPLOADING, 6);
    const ready = await seed(ProcessingStatus.READY, 30);

    await processor.process();

    expect(await videos.existsBy({ id: old.id })).toBe(false);
    await expect(storage.listParts(old.key, old.uploadId)).rejects.toThrow(
      UploadNotFoundError,
    );
    expect(await videos.existsBy({ id: recent.id })).toBe(true);
    expect(await videos.existsBy({ id: ready.id })).toBe(true);
    await storage.abortMultipartUpload(recent.key, recent.uploadId);
    await storage.abortMultipartUpload(ready.key, ready.uploadId);
  });

  it('should keep a single schedule across restarts', async () => {
    await processor.onApplicationBootstrap();
    await processor.onApplicationBootstrap();

    expect(await queue.getJobSchedulersCount()).toBe(1);
  });
});
