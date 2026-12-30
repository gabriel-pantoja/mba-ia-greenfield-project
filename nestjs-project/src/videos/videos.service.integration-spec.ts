import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { VideoQueueService } from '../queue/video-queue.service';
import { StorageService } from '../storage/storage.service';
import { ProcessingStatus, Video } from './entities/video.entity';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let queue: VideoQueueService;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let owner: User;
  let channel: Channel;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig, videoConfig],
        }),
        TypeOrmModule.forRoot(
          createTestDataSource([User, Channel, Video]).options,
        ),
        VideosModule,
      ],
    }).compile();
    service = module.get(VideosService, { strict: false });
    storage = module.get(StorageService, { strict: false });
    queue = module.get(VideoQueueService, { strict: false });
    dataSource = module.get(DataSource);
    videos = module.get(getRepositoryToken(Video), { strict: false });
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    owner = await dataSource
      .getRepository(User)
      .save({ email: 'owner@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: owner.id });
  });

  const initiate = () =>
    service.initiateUpload(owner.id, {
      file_name: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 4,
    });

  it('should create the draft in the user channel with an open upload', async () => {
    const { id } = await initiate();

    const video = await videos.findOneByOrFail({ public_id: id });
    expect(video.channel_id).toBe(channel.id);
    expect(video.source_key).toBe(`videos/${video.id}/source`);
    expect(
      await storage.listParts(video.source_key!, video.upload_id!),
    ).toEqual([]);
  });

  it('should only find a video for the owner of its channel', async () => {
    const { id } = await initiate();

    await expect(service.findOwned(id, owner.id)).resolves.toMatchObject({
      public_id: id,
    });
    await expect(
      service.findOwned(id, '00000000-0000-0000-0000-000000000000'),
    ).rejects.toThrow(VideoNotFoundException);
  });

  it('should record the real size and not override a finished video', async () => {
    const { id, parts } = await service.initiateUpload(owner.id, {
      file_name: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 100,
    });
    const put = await fetch(parts[0].url, { method: 'PUT', body: 'data' });
    const video = await videos.findOneByOrFail({ public_id: id });
    // The worker finishing before the API writes the new status
    jest.spyOn(queue, 'enqueueProcessing').mockImplementationOnce(async () => {
      await videos.update(video.id, {
        processing_status: ProcessingStatus.READY,
      });
    });

    await service.completeUpload(id, owner.id, {
      parts: [{ part_number: 1, etag: put.headers.get('etag')! }],
    });

    const saved = await videos.findOneByOrFail({ id: video.id });
    expect(saved.size_bytes).toBe(4);
    expect(saved.processing_status).toBe(ProcessingStatus.READY);
    await storage.deleteObject(video.source_key!);
  });
});
