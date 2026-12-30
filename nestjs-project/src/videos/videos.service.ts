import { randomBytes, randomUUID } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  VideoNotFoundException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import {
  InitiateUploadResponseDto,
  SignedPartDto,
} from './dto/upload-response.dto';
import {
  ProcessingStatus,
  PublicationStatus,
  Video,
} from './entities/video.entity';
import { videoObjectKeys } from './videos.constants';

const PG_UNIQUE_VIOLATION = '23505';
const PUBLIC_ID_ATTEMPTS = 3;

function isPublicIdCollision(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const { code, detail } = error.driverError as {
    code?: string;
    detail?: string;
  };
  return code === PG_UNIQUE_VIOLATION && !!detail?.includes('(public_id)');
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storage: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async initiateUpload(
    userId: string,
    dto: InitiateUploadDto,
  ): Promise<InitiateUploadResponseDto> {
    if (dto.size_bytes > this.config.maxSizeBytes) {
      throw new VideoTooLargeException();
    }

    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new Error(`User ${userId} has no channel`);

    const id = randomUUID();
    const key = videoObjectKeys(id).source;
    const uploadId = await this.storage.createMultipartUpload(
      key,
      dto.content_type,
    );

    let video: Video;
    try {
      video = await this.insertDraft({
        id,
        channel_id: channel.id,
        original_filename: dto.file_name,
        content_type: dto.content_type,
        size_bytes: dto.size_bytes,
        upload_id: uploadId,
        source_key: key,
      });
    } catch (error) {
      await this.storage.abortMultipartUpload(key, uploadId);
      throw error;
    }

    const partCount = Math.ceil(dto.size_bytes / this.config.partSizeBytes);
    const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);

    return {
      id: video.public_id,
      publication_status: video.publication_status,
      processing_status: video.processing_status,
      part_size: this.config.partSizeBytes,
      parts: await this.signParts(key, uploadId, partNumbers),
    };
  }

  /** Another channel's video is reported as missing, so its existence does not leak */
  async findOwned(publicId: string, userId: string): Promise<Video> {
    const video = await this.videos.findOne({
      where: { public_id: publicId, channel: { user_id: userId } },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  async getDetails(
    publicId: string,
    userId: string,
  ): Promise<VideoResponseDto> {
    const video = await this.findOwned(publicId, userId);
    return {
      id: video.public_id,
      original_filename: video.original_filename,
      content_type: video.content_type,
      size_bytes: video.size_bytes,
      publication_status: video.publication_status,
      processing_status: video.processing_status,
      failure_reason: video.failure_reason,
      duration_seconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      container: video.container,
      video_codec: video.video_codec,
      audio_codec: video.audio_codec,
      thumbnail_url: video.thumbnail_key
        ? await this.storage.signGetUrl(video.thumbnail_key, {
            expiresInSeconds: this.config.urlExpirationSeconds,
          })
        : null,
      created_at: video.created_at,
    };
  }

  private async insertDraft(data: Partial<Video>): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      const video = this.videos.create({
        ...data,
        public_id: randomBytes(8).toString('base64url'),
        publication_status: PublicationStatus.DRAFT,
        processing_status: ProcessingStatus.UPLOADING,
      });
      try {
        await this.videos.insert(video);
        return video;
      } catch (error) {
        if (!isPublicIdCollision(error) || attempt >= PUBLIC_ID_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  private signParts(
    key: string,
    uploadId: string,
    partNumbers: number[],
  ): Promise<SignedPartDto[]> {
    return Promise.all(
      partNumbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storage.signUploadPartUrl(
          key,
          uploadId,
          partNumber,
          this.config.urlExpirationSeconds,
        ),
      })),
    );
  }
}
