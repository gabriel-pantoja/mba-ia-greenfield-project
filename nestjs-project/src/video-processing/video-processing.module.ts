import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import videoConfig from '../config/video.config';
import { MediaModule } from '../media/media.module';
import { QueueConnectionModule } from '../queue/queue-connection.module';
import {
  VIDEO_MAINTENANCE_QUEUE,
  VIDEO_PROCESSING_QUEUE,
} from '../queue/queue.constants';
import { StorageModule } from '../storage/storage.module';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VideoMaintenanceProcessor } from './video-maintenance.processor';
import { VideoProcessor } from './video.processor';

@Module({
  imports: [
    ConfigModule.forFeature(videoConfig),
    // Channel and User are reachable through the relations of Video
    TypeOrmModule.forFeature([Video, Channel, User]),
    QueueConnectionModule,
    BullModule.registerQueue(
      { name: VIDEO_PROCESSING_QUEUE },
      { name: VIDEO_MAINTENANCE_QUEUE },
    ),
    StorageModule,
    MediaModule,
  ],
  providers: [VideoProcessor, VideoMaintenanceProcessor],
})
export class VideoProcessingModule {}
