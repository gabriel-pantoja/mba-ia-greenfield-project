import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { QueueUnavailableException } from '../common/exceptions/domain.exception';
import {
  PROCESS_VIDEO_JOB,
  ProcessVideoJobData,
  VIDEO_PROCESSING_QUEUE,
} from './queue.constants';

// BullMQ holds `add` until the first connection, so a time limit is also needed
const ENQUEUE_TIMEOUT_MS = 3000;

@Injectable()
export class VideoQueueService {
  private readonly logger = new Logger(VideoQueueService.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoJobData>,
  ) {
    this.queue.on('error', (error) => this.logger.warn(error.message));
  }

  async enqueueProcessing(videoId: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('Timed out waiting for the queue')),
        ENQUEUE_TIMEOUT_MS,
      );
    });

    try {
      // The job id deduplicates; removing finished jobs allows reprocessing
      await Promise.race([
        this.queue.add(
          PROCESS_VIDEO_JOB,
          { videoId },
          { jobId: videoId, removeOnComplete: true, removeOnFail: true },
        ),
        timeout,
      ]);
    } catch (error) {
      this.logger.error(`Could not enqueue video ${videoId}`, error);
      throw new QueueUnavailableException();
    } finally {
      clearTimeout(timer);
    }
  }
}
