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
import { StorageService } from '../storage/storage.service';
import { Video } from './entities/video.entity';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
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
});
