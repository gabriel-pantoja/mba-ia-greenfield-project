import { parseProbeOutput, ProbeOutput } from './media-format';

const probe = (
  format_name: string,
  video: string,
  audio?: string,
): ProbeOutput => ({
  format: { format_name, duration: '2.5' },
  streams: [
    {
      index: 0,
      codec_type: 'video',
      codec_name: video,
      width: 320,
      height: 240,
    },
    ...(audio ? [{ index: 1, codec_type: 'audio', codec_name: audio }] : []),
  ],
});

const MP4 = 'mov,mp4,m4a,3gp,3g2,mj2';
const WEBM = 'matroska,webm';

describe('parseProbeOutput', () => {
  it.each([
    [MP4, 'h264', 'aac', 'mp4'],
    [MP4, 'h264', undefined, 'mp4'],
    [WEBM, 'vp8', 'vorbis', 'webm'],
    [WEBM, 'vp9', 'opus', 'webm'],
  ])('accepts %s %s %s', (format, video, audio, container) => {
    expect(parseProbeOutput(probe(format, video, audio))).toMatchObject({
      container,
      durationSeconds: 2.5,
      audioCodec: audio ?? null,
    });
  });

  it.each([
    [MP4, 'hevc', 'aac'],
    [MP4, 'h264', 'mp3'],
    [WEBM, 'h264', 'opus'],
    ['avi', 'h264', 'aac'],
  ])('refuses %s %s %s', (format, video, audio) => {
    expect(() => parseProbeOutput(probe(format, video, audio))).toThrow(
      expect.objectContaining({ reason: 'UNSUPPORTED_CODEC' }) as Error,
    );
  });

  it('treats a file without a video stream as invalid', () => {
    expect(() =>
      parseProbeOutput({
        format: { format_name: MP4, duration: '3' },
        streams: [{ index: 0, codec_type: 'audio', codec_name: 'aac' }],
      }),
    ).toThrow(expect.objectContaining({ reason: 'INVALID_MEDIA' }) as Error);
  });
});
