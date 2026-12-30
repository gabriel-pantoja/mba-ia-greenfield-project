import { spawn } from 'child_process';
import { Injectable } from '@nestjs/common';
import { FailureReason } from '../videos/entities/video.entity';
import { MediaInfo, parseProbeOutput, ProbeOutput } from './media-format';
import { MediaAccessError, MediaError } from './media.errors';

const THUMBNAIL_POSITION = 0.1;
const THUMBNAIL_MAX_WIDTH = 1280;
const NETWORK_TIMEOUT_MICROSECONDS = 30_000_000;
const STDERR_LIMIT = 4000;

// Messages that point at the network or the machine rather than at the file
const TRANSIENT_FAILURE =
  /server returned|http error|connection (refused|reset|timed out)|timed out|failed to resolve|network is unreachable|input\/output error|i\/o error|no space left|cannot allocate memory/i;

function inputArgs(input: string): string[] {
  const remote = /^https?:/.test(input);
  return [
    ...(remote ? ['-rw_timeout', `${NETWORK_TIMEOUT_MICROSECONDS}`] : []),
    '-i',
    input,
  ];
}

/** Arguments go as a list, never through a shell */
function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_LIMIT);
    });
    child.on('error', (error) => reject(new MediaAccessError(error.message)));
    child.on('close', (code, signal) => {
      if (code === 0) return resolve(stdout);
      // Signed URLs must not reach the logs
      const detail = stderr.replace(/\?X-Amz-[^\s'"]+/g, '?<signed>').trim();
      const message = `${command} failed (${signal ?? code}): ${detail}`;
      reject(
        signal || TRANSIENT_FAILURE.test(detail)
          ? new MediaAccessError(message)
          : new MediaError(FailureReason.INVALID_MEDIA, message),
      );
    });
  });
}

@Injectable()
export class MediaService {
  /** `input` is a local path or a signed URL */
  async probe(input: string): Promise<MediaInfo> {
    const stdout = await run('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      ...inputArgs(input),
    ]);
    return parseProbeOutput(JSON.parse(stdout) as ProbeOutput);
  }

  async generateThumbnail(
    input: string,
    durationSeconds: number,
    outputPath: string,
  ): Promise<void> {
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-ss',
      (durationSeconds * THUMBNAIL_POSITION).toFixed(3),
      ...inputArgs(input),
      '-frames:v',
      '1',
      '-vf',
      `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
      '-q:v',
      '3',
      outputPath,
    ]);
  }

  /** Copies the streams, moving the index to the start so playback can begin */
  async remuxForStreaming(
    input: string,
    info: MediaInfo,
    outputPath: string,
  ): Promise<void> {
    const audio =
      info.audioStreamIndex === null
        ? []
        : ['-map', `0:${info.audioStreamIndex}`];
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      ...inputArgs(input),
      '-map',
      `0:${info.videoStreamIndex}`,
      ...audio,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      outputPath,
    ]);
  }
}
