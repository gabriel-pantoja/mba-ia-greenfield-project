import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { ProcessingStatus, PublicationStatus, Video } from './video.entity';

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource([User, Channel, Video]);
    await dataSource.initialize();
    videos = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'video@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'video', nickname: 'video', user_id: user.id });
  });

  const draft = (publicId: string) =>
    videos.create({
      id: randomUUID(),
      public_id: publicId,
      channel_id: channel.id,
      original_filename: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 10 * 1024 ** 3,
    });

  it('should start as an uploading draft and keep a 10 GiB size', async () => {
    const { id } = await videos.save(draft('abcdefghijk'));

    const saved = await videos.findOneByOrFail({ id });

    expect(saved.publication_status).toBe(PublicationStatus.DRAFT);
    expect(saved.processing_status).toBe(ProcessingStatus.UPLOADING);
    expect(saved.size_bytes).toBe(10 * 1024 ** 3);
    expect(saved.duration_seconds).toBeNull();
  });

  it('should reject a repeated public_id', async () => {
    await videos.insert(draft('samepublic1'));

    await expect(videos.insert(draft('samepublic1'))).rejects.toThrow(
      /duplicate key/,
    );
  });

  it('should be deleted together with its channel', async () => {
    await videos.insert(draft('cascade0001'));

    await dataSource.getRepository(Channel).delete({ id: channel.id });

    expect(await videos.count()).toBe(0);
  });
});
