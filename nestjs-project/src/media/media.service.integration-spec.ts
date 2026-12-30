import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createClip } from '../test/media-clips';
import { MediaAccessError } from './media.errors';
import { MediaService } from './media.service';

describe('MediaService (integration)', () => {
  const media = new MediaService();
  let dir: string;
  const file = (name: string) => join(dir, name);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'media-'));
    await createClip(file('silent.mp4'));
    await createClip(file('wide.mp4'), { size: '1920x1080' });
    await createClip(file('other.mp4'), { videoCodec: 'mpeg4' });
    await writeFile(file('text.mp4'), 'this is not a video');
  }, 30000);

  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('reads duration and resolution of an MP4 without audio', async () => {
    const info = await media.probe(file('silent.mp4'));

    expect(info).toMatchObject({
      container: 'mp4',
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: null,
    });
    expect(info.durationSeconds).toBeCloseTo(2, 1);
  });

  it('reports a file that is not a video as INVALID_MEDIA', async () => {
    await expect(media.probe(file('text.mp4'))).rejects.toMatchObject({
      reason: 'INVALID_MEDIA',
    });
  });

  it('reports a codec outside the list as UNSUPPORTED_CODEC', async () => {
    await expect(media.probe(file('other.mp4'))).rejects.toMatchObject({
      reason: 'UNSUPPORTED_CODEC',
    });
  });

  it('reports an unreachable file as an access error', async () => {
    await expect(media.probe('http://127.0.0.1:1/video.mp4')).rejects.toThrow(
      MediaAccessError,
    );
  });

  it('generates a JPEG thumbnail at most 1280px wide', async () => {
    await media.generateThumbnail(file('wide.mp4'), 2, file('thumb.jpg'));

    const bytes = await readFile(file('thumb.jpg'));
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    // Start-of-frame marker: height and width follow it
    const frame = bytes.indexOf(Buffer.from([0xff, 0xc0]));
    expect(bytes.readUInt16BE(frame + 7)).toBe(1280);
  });

  it('remuxes with the index before the data', async () => {
    const info = await media.probe(file('silent.mp4'));

    await media.remuxForStreaming(file('silent.mp4'), info, file('out.mp4'));

    const bytes = await readFile(file('out.mp4'));
    expect(bytes.indexOf('moov')).toBeGreaterThan(0);
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'));
  });
});
