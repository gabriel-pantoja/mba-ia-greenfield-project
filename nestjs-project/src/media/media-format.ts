import { FailureReason } from '../videos/entities/video.entity';
import { MediaError } from './media.errors';

export interface ProbeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
}

export interface ProbeOutput {
  streams?: ProbeStream[];
  format?: { format_name?: string; duration?: string; size?: string };
}

export interface MediaInfo {
  container: 'mp4' | 'webm';
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string | null;
  videoStreamIndex: number;
  audioStreamIndex: number | null;
}

// Keys are names that ffprobe lists in `format_name`
const ACCEPTED_FORMATS = [
  { demuxer: 'mp4', container: 'mp4', video: ['h264'], audio: ['aac'] },
  {
    demuxer: 'webm',
    container: 'webm',
    video: ['vp8', 'vp9'],
    audio: ['opus', 'vorbis'],
  },
] as const;

export function parseProbeOutput(output: ProbeOutput): MediaInfo {
  const streams = output.streams ?? [];
  const video = streams.find(
    (s) => s.codec_type === 'video' && !s.disposition?.attached_pic,
  );
  const audio = streams.find((s) => s.codec_type === 'audio');
  const duration = Number(output.format?.duration);

  if (!video?.width || !video.height || !(duration > 0)) {
    throw new MediaError(FailureReason.INVALID_MEDIA, 'No playable video');
  }

  const names = output.format?.format_name?.split(',') ?? [];
  const format = ACCEPTED_FORMATS.find((f) => names.includes(f.demuxer));
  const videoCodec = video.codec_name ?? '';
  const audioCodec = audio ? (audio.codec_name ?? '') : null;

  if (
    !format ||
    !(format.video as readonly string[]).includes(videoCodec) ||
    (audioCodec !== null &&
      !(format.audio as readonly string[]).includes(audioCodec))
  ) {
    throw new MediaError(
      FailureReason.UNSUPPORTED_CODEC,
      `Unsupported combination: ${names.join('/')} ${videoCodec} ${audioCodec}`,
    );
  }

  return {
    container: format.container,
    durationSeconds: duration,
    width: video.width,
    height: video.height,
    videoCodec,
    audioCodec,
    videoStreamIndex: video.index,
    audioStreamIndex: audio?.index ?? null,
  };
}
