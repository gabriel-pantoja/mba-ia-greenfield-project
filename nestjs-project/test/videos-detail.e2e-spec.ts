import request from 'supertest';
import {
  createVideosTestContext,
  startUpload,
  VideosTestContext,
} from './videos-e2e.helpers';

describe('GET /videos/:publicId (e2e)', () => {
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

  const get = (id: string, authorization = owner) =>
    request(context.app.getHttpServer())
      .get(`/videos/${id}`)
      .set('Authorization', authorization);

  it('shows the owner an uploading video without internal keys', async () => {
    const { id } = await startUpload(context, owner);

    const res = await get(id).expect(200);
    const body = res.body as Record<string, unknown>;

    expect(body).toMatchObject({
      id,
      original_filename: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 4,
      publication_status: 'draft',
      processing_status: 'uploading',
      failure_reason: null,
      duration_seconds: null,
      width: null,
      height: null,
      container: null,
      video_codec: null,
      audio_codec: null,
      thumbnail_url: null,
    });
    expect(body.created_at).toBeDefined();
    for (const internal of [
      'upload_id',
      'source_key',
      'playback_key',
      'thumbnail_key',
      'channel_id',
    ]) {
      expect(body).not.toHaveProperty(internal);
    }
  });

  it('hides videos from other users', async () => {
    const { id } = await startUpload(context, owner);
    const other = await context.signIn('other@example.com');

    const res = await get(id, other).expect(404);
    expect(res.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    await get('AAAAAAAAAAA').expect(404);
    await request(context.app.getHttpServer()).get(`/videos/${id}`).expect(401);
  });
});
