import request from 'supertest';
import { ProcessingStatus } from '../src/videos/entities/video.entity';
import {
  createVideosTestContext,
  putPart,
  startUpload,
  VideosTestContext,
} from './videos-e2e.helpers';

describe('GET /videos/:publicId/upload (e2e)', () => {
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
      .get(`/videos/${id}/upload`)
      .set('Authorization', authorization);

  it('lists the sent part and signs only the missing one', async () => {
    const { id, parts } = await startUpload(context, owner, {
      size_bytes: 104857601,
    });
    const etag = await putPart(parts[1].url, 'x');

    const res = await get(id).expect(200);

    expect(res.body).toMatchObject({
      part_size: 104857600,
      uploaded_parts: [{ part_number: 2, etag, size: 1 }],
      parts: [{ part_number: 1 }],
    });
    expect((res.body as { parts: unknown[] }).parts).toHaveLength(1);
  });

  it('refuses videos that are not uploading and hides them from others', async () => {
    const { id } = await startUpload(context, owner);
    await context.videos.update(
      { public_id: id },
      { processing_status: ProcessingStatus.PROCESSING },
    );
    const other = await context.signIn('other@example.com');

    const res = await get(id).expect(409);
    expect(res.body).toMatchObject({ error: 'UPLOAD_NOT_IN_PROGRESS' });
    await get(id, other).expect(404);
    await request(context.app.getHttpServer())
      .get(`/videos/${id}/upload`)
      .expect(401);
  });
});
