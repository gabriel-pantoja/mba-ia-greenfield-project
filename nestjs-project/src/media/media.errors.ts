import { FailureReason } from '../videos/entities/video.entity';

/** The file itself is the problem: trying again cannot help */
export class MediaError extends Error {
  constructor(
    public readonly reason:
      | FailureReason.INVALID_MEDIA
      | FailureReason.UNSUPPORTED_CODEC,
    message: string,
  ) {
    super(message);
    this.name = 'MediaError';
  }
}

/** The file could not be reached or processed now: worth another attempt */
export class MediaAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaAccessError';
  }
}
