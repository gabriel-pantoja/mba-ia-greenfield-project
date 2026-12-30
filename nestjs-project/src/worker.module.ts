import { Module } from '@nestjs/common';
import { rootConfigModule, rootDatabaseModule } from './config/root.modules';
import { VideoProcessingModule } from './video-processing/video-processing.module';

@Module({
  imports: [rootConfigModule(), rootDatabaseModule(), VideoProcessingModule],
})
export class WorkerModule {}
