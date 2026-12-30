import { randomUUID } from 'crypto';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { rootConfigModule, rootDatabaseModule } from '../config/root.modules';
import { MediaAccessError } from '../media/media.errors';
import { MediaService } from '../media/media.service';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
} from '../queue/queue.constants';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createClip } from '../test/media-clips';
import { User } from '../users/entities/user.entity';
import { ProcessingStatus, Video } from '../videos/entities/video.entity';
import { videoObjectKeys } from '../videos/videos.constants';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessor } from './video.processor';

describe('VideoProcessor (integration)', () => {
  let module: TestingModule;
  let processor: VideoProcessor;
  let storage: StorageService;
  let videos: Repository<Video>;
  let queue: Queue;
  let channel: Channel;
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'processor-'));
    await createClip(join(directory, 'clip.mp4'), { audioCodec: 'aac' });
    await createClip(join(directory, 'clip.webm'), {
      videoCodec: 'libvpx',
      audioCodec: 'libvorbis',
    });

    module = await Test.createTestingModule({
      imports: [
        rootConfigModule(),
        rootDatabaseModule(),
        VideoProcessingModule,
      ],
    }).compile();
    processor = module.get(VideoProcessor, { strict: false });
    storage = module.get(StorageService, { strict: false });
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE), {
      strict: false,
    });
    const dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);

    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'worker@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'worker', nickname: 'worker', user_id: user.id });
  }, 60000);

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(module.get(DataSource));
    await module.close();
    await rm(directory, { recursive: true, force: true });
  });

  const seed = async (file: string | Buffer, contentType = 'video/mp4') => {
    const id = randomUUID();
    const key = videoObjectKeys(id).source;
    const body =
      typeof file === 'string' ? await readFile(join(directory, file)) : file;
    const uploadId = await storage.createMultipartUpload(key, contentType);
    const url = await storage.signUploadPartUrl(key, uploadId, 1, 60);
    const res = await fetch(url, { method: 'PUT', body: new Uint8Array(body) });
    await storage.completeMultipartUpload(key, uploadId, [
      { partNumber: 1, etag: res.headers.get('etag')! },
    ]);
    await videos.insert({
      id,
      public_id: id.slice(0, 11),
      channel_id: channel.id,
      original_filename: 'clip',
      content_type: contentType,
      size_bytes: body.length,
      source_key: key,
      processing_status: ProcessingStatus.PROCESSING,
    });
    return id;
  };

  const run = (videoId: string) =>
    processor.process({ data: { videoId } } as Job<{ videoId: string }>);
  const find = (id: string) => videos.findOneByOrFail({ id });
  const exists = async (key: string) =>
    (await storage.headObject(key)) !== null;

  it('should take an MP4 to ready and replace the original', async () => {
    const id = await seed('clip.mp4');
    const keys = videoObjectKeys(id);

    await run(id);
    await run(id);

    expect(await find(id)).toMatchObject({
      processing_status: 'ready',
      width: 320,
      height: 240,
      container: 'mp4',
      video_codec: 'h264',
      audio_codec: 'aac',
      playback_key: keys.playback,
      thumbnail_key: keys.thumbnail,
      source_key: null,
    });
    expect((await find(id)).duration_seconds).toBeCloseTo(2, 0);
    expect(await exists(keys.source)).toBe(false);
    expect(await exists(keys.playback)).toBe(true);
    expect(await exists(keys.thumbnail)).toBe(true);
  }, 60000);

  it('should keep a WebM as it was uploaded', async () => {
    const id = await seed('clip.webm', 'video/webm');

    await run(id);

    const keys = videoObjectKeys(id);
    expect(await find(id)).toMatchObject({
      processing_status: 'ready',
      container: 'webm',
      playback_key: keys.source,
    });
    expect(await exists(keys.source)).toBe(true);
    expect(await exists(keys.playback)).toBe(false);
  }, 60000);

  it('should fail an invalid file once and delete it', async () => {
    const id = await seed(Buffer.from('this is not a video'));

    await expect(run(id)).rejects.toThrow('ffprobe failed');

    expect(await find(id)).toMatchObject({
      processing_status: 'failed',
      failure_reason: 'INVALID_MEDIA',
    });
    expect(await exists(videoObjectKeys(id).source)).toBe(false);
  }, 60000);

  it('should try a transient error three times and keep the file', async () => {
    const id = await seed('clip.mp4');
    const probe = jest
      .spyOn(module.get(MediaService, { strict: false }), 'probe')
      .mockRejectedValue(new MediaAccessError('storage unreachable'));
    // `init` starts the real worker
    await module.init();

    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: id },
      { jobId: id, attempts: 3, backoff: 10, removeOnFail: true },
    );

    await waitFor(
      async () =>
        (await find(id)).processing_status === ProcessingStatus.FAILED,
    );
    expect(probe).toHaveBeenCalledTimes(3);
    expect((await find(id)).failure_reason).toBe('PROCESSING_FAILED');
    expect(await exists(videoObjectKeys(id).source)).toBe(true);
  }, 60000);
});

async function waitFor(done: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for the worker');
}
