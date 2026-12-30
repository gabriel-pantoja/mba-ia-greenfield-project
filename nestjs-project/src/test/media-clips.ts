import { execFile } from 'child_process';
import { promisify } from 'util';

const exec = promisify(execFile);

export interface ClipOptions {
  videoCodec?: string;
  audioCodec?: string;
  size?: string;
}

/** Writes a two-second test clip; the container follows the file extension */
export async function createClip(
  path: string,
  { videoCodec = 'libx264', audioCodec, size = '320x240' }: ClipOptions = {},
): Promise<void> {
  await exec('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=2:size=${size}:rate=10`,
    ...(audioCodec ? ['-f', 'lavfi', '-i', 'sine=duration=2'] : []),
    '-c:v',
    videoCodec,
    '-pix_fmt',
    'yuv420p',
    ...(audioCodec ? ['-c:a', audioCodec] : []),
    path,
  ]);
}
