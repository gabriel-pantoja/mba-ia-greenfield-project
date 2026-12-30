import request from 'supertest';
import {
  createVideosTestContext,
  UploadBody,
  VideosTestContext,
} from './videos-e2e.helpers';

const PART_SIZE = 104857600;
const valid = {
  file_name: 'aula.mp4',
  content_type: 'video/mp4',
  size_bytes: PART_SIZE + 1,
};

describe('POST /videos (e2e)', () => {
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

  const post = (body: object, authorization = owner) =>
    request(context.app.getHttpServer())
      .post('/videos')
      .set('Authorization', authorization)
      .send(body);

  it('creates a draft and returns one signed URL per part', async () => {
    const res = await post(valid).expect(201);
    const body = res.body as UploadBody;

    expect(body.id).toMatch(/^[\w-]{11}$/);
    expect(res.headers.location).toBe(`/videos/${body.id}`);
    expect(body).toMatchObject({
      publication_status: 'draft',
      processing_status: 'uploading',
      part_size: PART_SIZE,
    });
    expect(body.parts.map((part) => part.part_number)).toEqual([1, 2]);
    expect(body.parts[0].url).toContain('X-Amz-Signature');
    const saved = await context.videos.findOneByOrFail({ public_id: body.id });
    expect(saved.upload_id).toBeTruthy();
  });

  it('answers 413 above 10 GiB without creating a draft', async () => {
    const res = await post({ ...valid, size_bytes: 10737418241 }).expect(413);

    expect(res.body).toMatchObject({ error: 'VIDEO_TOO_LARGE' });
    expect(await context.videos.count()).toBe(0);
  });

  it('rejects a content type outside the list', async () => {
    const res = await post({
      ...valid,
      content_type: 'video/quicktime',
    }).expect(400);

    expect(res.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    expect(await context.videos.count()).toBe(0);
  });

  it('requires authentication', async () => {
    await request(context.app.getHttpServer())
      .post('/videos')
      .send(valid)
      .expect(401);
  });

  it('limits each user to 120 requests per minute', async () => {
    const other = await context.signIn('other@example.com');
    for (let i = 0; i < 120; i++) await post({}).expect(400);

    await post({}).expect(429);
    await post({}, other).expect(400);
  });
});
