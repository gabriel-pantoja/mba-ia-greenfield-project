import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { ProcessingStatus } from '../src/videos/entities/video.entity';
import { videoObjectKeys } from '../src/videos/videos.constants';
import {
  createVideosTestContext,
  startUpload,
  VideosTestContext,
} from './videos-e2e.helpers';

describe('Playback and download (e2e)', () => {
  let context: VideosTestContext;
  let owner: string;

  beforeAll(async () => {
    context = await createVideosTestContext();
  });
  afterAll(() => context.close());
  beforeEach(async () => {
    await context.reset();
    owner = await context.signIn('owner@example.com');
  });

  const get = (id: string, route: string, authorization = owner) =>
    request(context.app.getHttpServer())
      .get(`/videos/${id}/${route}`)
      .set('Authorization', authorization);

  const readyVideo = async () => {
    const { id } = await startUpload(context, owner, {
      file_name: 'minha aula.webm',
    });
    const video = await context.videos.findOneByOrFail({ public_id: id });
    const key = videoObjectKeys(video.id).playback;
    const directory = await mkdtemp(join(tmpdir(), 'playback-'));
    await writeFile(join(directory, 'file'), '0123456789');
    await context.app
      .get(StorageService, { strict: false })
      .uploadFile(key, join(directory, 'file'), 'video/mp4');
    await rm(directory, { recursive: true });
    await context.videos.update(video.id, {
      processing_status: ProcessingStatus.READY,
      container: 'mp4',
      playback_key: key,
    });
    return id;
  };

  it('returns a URL that supports Range requests', async () => {
    const id = await readyVideo();

    const res = await get(id, 'playback').expect(200);
    const { url, expires_at } = res.body as { url: string; expires_at: string };

    const hours = (Date.parse(expires_at) - Date.now()) / 3_600_000;
    expect(hours).toBeCloseTo(6, 1);
    const part = await fetch(url, { headers: { Range: 'bytes=0-3' } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('0123');
  });

  it('returns a URL that downloads as an attachment', async () => {
    const id = await readyVideo();

    const res = await get(id, 'download').expect(200);
    const file = await fetch((res.body as { url: string }).url);

    expect(file.headers.get('content-disposition')).toBe(
      `attachment; filename="minha aula.mp4"; filename*=UTF-8''minha%20aula.mp4`,
    );
  });

  it('refuses a video that is not ready', async () => {
    const { id } = await startUpload(context, owner);

    for (const route of ['playback', 'download']) {
      const res = await get(id, route).expect(409);
      expect(res.body).toMatchObject({ error: 'VIDEO_NOT_READY' });
    }
  });

  it('hides the video from other callers', async () => {
    const id = await readyVideo();
    const other = await context.signIn('other@example.com');

    for (const route of ['playback', 'download']) {
      await get(id, route, other).expect(404);
      await request(context.app.getHttpServer())
        .get(`/videos/${id}/${route}`)
        .expect(401);
    }
  });
});
