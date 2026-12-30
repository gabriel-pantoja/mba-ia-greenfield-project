import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { LessThan, Repository } from 'typeorm';
import {
  CLEANUP_UPLOADS_JOB,
  VIDEO_MAINTENANCE_QUEUE,
} from '../queue/queue.constants';
import { StorageService } from '../storage/storage.service';
import { ProcessingStatus, Video } from '../videos/entities/video.entity';

const ABANDONED_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_EVERY_MS = 60 * 60 * 1000;

@Processor(VIDEO_MAINTENANCE_QUEUE)
export class VideoMaintenanceProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(VideoMaintenanceProcessor.name);

  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    @InjectQueue(VIDEO_MAINTENANCE_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  /** Upserting by id keeps one schedule across restarts */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      CLEANUP_UPLOADS_JOB,
      { every: CLEANUP_EVERY_MS },
      {
        name: CLEANUP_UPLOADS_JOB,
        opts: { removeOnComplete: true, removeOnFail: true },
      },
    );
  }

  async process(): Promise<void> {
    const abandoned = await this.videos.findBy({
      processing_status: ProcessingStatus.UPLOADING,
      created_at: LessThan(new Date(Date.now() - ABANDONED_AFTER_MS)),
    });

    for (const video of abandoned) {
      try {
        await this.discard(video);
      } catch (error) {
        // The next run tries again; the others must not wait for this one
        this.logger.error(`Could not discard video ${video.id}`, error);
      }
    }
  }

  private async discard(video: Video): Promise<void> {
    if (video.source_key) {
      if (video.upload_id) {
        await this.storage.abortMultipartUpload(
          video.source_key,
          video.upload_id,
        );
      }
      await this.storage.deleteObject(video.source_key);
    }
    await this.videos.delete({
      id: video.id,
      processing_status: ProcessingStatus.UPLOADING,
    });
  }
}
