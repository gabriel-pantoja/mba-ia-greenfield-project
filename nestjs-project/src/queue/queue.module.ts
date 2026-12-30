import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigType } from '@nestjs/config';
import queueConfig from '../config/queue.config';
import { QueueConnectionModule } from './queue-connection.module';
import { VIDEO_PROCESSING_QUEUE } from './queue.constants';
import { VideoQueueService } from './video-queue.service';

/** Producer side. Workers register their queues without the fail-fast options */
@Module({
  imports: [
    QueueConnectionModule,
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      imports: [ConfigModule.forFeature(queueConfig)],
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: {
          host: config.host,
          port: config.port,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
        },
      }),
    }),
  ],
  providers: [VideoQueueService],
  exports: [BullModule, VideoQueueService],
})
export class QueueModule {}
