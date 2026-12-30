import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Job, UnrecoverableError } from 'bullmq';
import { In, Repository } from 'typeorm';
import videoConfig from '../config/video.config';
import { MediaError } from '../media/media.errors';
import { MediaService } from '../media/media.service';
import {
  ProcessVideoJobData,
  VIDEO_PROCESSING_QUEUE,
} from '../queue/queue.constants';
import { StorageService } from '../storage/storage.service';
import {
  FailureReason,
  ProcessingStatus,
  Video,
} from '../videos/entities/video.entity';
import { videoObjectKeys } from '../videos/videos.constants';

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    private readonly media: MediaService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    const video = await this.videos.findOneBy({ id: job.data.videoId });
    if (!video) return;

    if (video.processing_status === ProcessingStatus.READY) {
      // A previous run may have stopped between saving and cleaning up
      await this.discardRemuxedSource(video);
      return;
    }
    // Only a transient failure can be processed again
    if (
      video.processing_status === ProcessingStatus.FAILED &&
      video.failure_reason !== FailureReason.PROCESSING_FAILED
    ) {
      return;
    }

    try {
      await this.processVideo(video);
    } catch (error) {
      if (!(error instanceof MediaError)) throw error;
      await this.discardInvalid(video, error.reason);
      throw new UnrecoverableError(error.message);
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    this.logger.warn(`Video ${job.data.videoId} failed: ${error.message}`);

    const final =
      error.name === 'UnrecoverableError' ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!final) return;

    try {
      // Permanent failures are already `failed`, so they are not overwritten.
      // The file is kept to allow reprocessing.
      await this.videos.update(
        {
          id: job.data.videoId,
          processing_status: In([
            ProcessingStatus.UPLOADING,
            ProcessingStatus.PROCESSING,
          ]),
        },
        {
          processing_status: ProcessingStatus.FAILED,
          failure_reason: FailureReason.PROCESSING_FAILED,
        },
      );
    } catch (updateError) {
      this.logger.error('Could not record the failure', updateError);
    }
  }

  private async processVideo(video: Video): Promise<void> {
    const keys = videoObjectKeys(video.id);
    const source = await this.storage.signGetUrl(video.source_key!, {
      expiresInSeconds: this.config.urlExpirationSeconds,
      internal: true,
    });
    const info = await this.media.probe(source);
    const directory = await mkdtemp(join(tmpdir(), `video-${video.id}-`));

    try {
      const thumbnail = join(directory, 'thumbnail.jpg');
      await this.media.generateThumbnail(
        source,
        info.durationSeconds,
        thumbnail,
      );
      await this.storage.uploadFile(keys.thumbnail, thumbnail, 'image/jpeg');

      let playbackKey = video.source_key!;
      if (info.container === 'mp4') {
        const output = join(directory, 'playback.mp4');
        await this.media.remuxForStreaming(source, info, output);
        await this.storage.uploadFile(keys.playback, output, 'video/mp4');
        playbackKey = keys.playback;
      }

      await this.videos.update(video.id, {
        processing_status: ProcessingStatus.READY,
        failure_reason: null,
        upload_id: null,
        duration_seconds: info.durationSeconds,
        width: info.width,
        height: info.height,
        container: info.container,
        video_codec: info.videoCodec,
        audio_codec: info.audioCodec,
        playback_key: playbackKey,
        thumbnail_key: keys.thumbnail,
      });
      await this.discardRemuxedSource({
        ...video,
        playback_key: playbackKey,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  /** The original is only removed once the playable copy is recorded */
  private async discardRemuxedSource(
    video: Pick<Video, 'id' | 'source_key' | 'playback_key'>,
  ): Promise<void> {
    if (!video.source_key || video.source_key === video.playback_key) return;
    await this.storage.deleteObject(video.source_key);
    await this.videos.update(video.id, { source_key: null });
  }

  private async discardInvalid(
    video: Video,
    reason: FailureReason,
  ): Promise<void> {
    await this.storage.deleteObject(video.source_key!);
    await this.storage.deleteObject(videoObjectKeys(video.id).thumbnail);
    await this.videos.update(video.id, {
      processing_status: ProcessingStatus.FAILED,
      failure_reason: reason,
      source_key: null,
      upload_id: null,
    });
  }
}
