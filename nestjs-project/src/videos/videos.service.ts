import { randomBytes, randomUUID } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  InvalidUploadPartsException,
  UploadNotInProgressException,
  VideoNotFoundException,
  VideoNotReadyException,
  VideoNotReprocessableException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { VideoQueueService } from '../queue/video-queue.service';
import {
  InvalidUploadPartsError,
  UploadNotFoundError,
} from '../storage/storage.errors';
import { StorageService, UploadedPart } from '../storage/storage.service';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { SignedUrlResponseDto } from './dto/signed-url-response.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import {
  InitiateUploadResponseDto,
  ProcessingAcceptedResponseDto,
  ResumeUploadResponseDto,
  SignedPartDto,
} from './dto/upload-response.dto';
import {
  FailureReason,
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
    private readonly videoQueue: VideoQueueService,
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

    return {
      id: video.public_id,
      publication_status: video.publication_status,
      processing_status: video.processing_status,
      part_size: this.config.partSizeBytes,
      parts: await this.signParts(
        key,
        uploadId,
        this.partNumbers(dto.size_bytes),
      ),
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

  async resumeUpload(
    publicId: string,
    userId: string,
  ): Promise<ResumeUploadResponseDto> {
    const video = await this.findUploading(publicId, userId);
    const key = video.source_key!;
    const uploadId = video.upload_id!;

    let uploaded: UploadedPart[];
    try {
      uploaded = await this.storage.listParts(key, uploadId);
    } catch (error) {
      if (!(error instanceof UploadNotFoundError)) throw error;
      // Already assembled but not yet enqueued: nothing is left to send
      if (!(await this.storage.headObject(key))) {
        throw new UploadNotInProgressException();
      }
      return {
        part_size: this.config.partSizeBytes,
        uploaded_parts: [],
        parts: [],
      };
    }

    const sent = new Set(uploaded.map((part) => part.partNumber));
    const missing = this.partNumbers(video.size_bytes).filter(
      (partNumber) => !sent.has(partNumber),
    );

    return {
      part_size: this.config.partSizeBytes,
      uploaded_parts: uploaded.map((part) => ({
        part_number: part.partNumber,
        etag: part.etag,
        size: part.size,
      })),
      parts: await this.signParts(key, uploadId, missing),
    };
  }

  async completeUpload(
    publicId: string,
    userId: string,
    dto: CompleteUploadDto,
  ): Promise<ProcessingAcceptedResponseDto> {
    const video = await this.findUploading(publicId, userId);
    const key = video.source_key!;

    await this.assembleParts(key, video.upload_id!, dto);
    const object = await this.storage.headObject(key);
    if (!object) throw new UploadNotInProgressException();

    // The declared size is only a promise: the limit applies to what arrived
    if (object.size > this.config.maxSizeBytes) {
      await this.storage.deleteObject(key);
      await this.videos.update(video.id, {
        processing_status: ProcessingStatus.FAILED,
        failure_reason: FailureReason.FILE_TOO_LARGE,
        size_bytes: object.size,
        upload_id: null,
      });
      throw new VideoTooLargeException();
    }

    await this.videos.update(video.id, { size_bytes: object.size });
    // If this throws, the video stays `uploading` and the call can be repeated
    await this.videoQueue.enqueueProcessing(video.id);
    // Conditional, because the worker may already have finished the video
    await this.videos.update(
      { id: video.id, processing_status: ProcessingStatus.UPLOADING },
      { processing_status: ProcessingStatus.PROCESSING, upload_id: null },
    );

    return {
      id: video.public_id,
      processing_status: ProcessingStatus.PROCESSING,
    };
  }

  async reprocess(
    publicId: string,
    userId: string,
  ): Promise<ProcessingAcceptedResponseDto> {
    const video = await this.findOwned(publicId, userId);
    const transientFailure = {
      processing_status: ProcessingStatus.FAILED,
      failure_reason: FailureReason.PROCESSING_FAILED,
    };
    if (
      video.processing_status !== transientFailure.processing_status ||
      video.failure_reason !== transientFailure.failure_reason
    ) {
      throw new VideoNotReprocessableException();
    }

    await this.videoQueue.enqueueProcessing(video.id);
    // Conditional, because the worker may already have finished the video
    await this.videos.update(
      { id: video.id, ...transientFailure },
      { processing_status: ProcessingStatus.PROCESSING, failure_reason: null },
    );

    return {
      id: video.public_id,
      processing_status: ProcessingStatus.PROCESSING,
    };
  }

  async getPlaybackUrl(
    publicId: string,
    userId: string,
  ): Promise<SignedUrlResponseDto> {
    const video = await this.findReady(publicId, userId);
    return this.signObject(video.playback_key!);
  }

  async getDownloadUrl(
    publicId: string,
    userId: string,
  ): Promise<SignedUrlResponseDto> {
    const video = await this.findReady(publicId, userId);
    // The extension follows the file delivered, not the one that was uploaded
    const name = video.original_filename.replace(/\.[^.]*$/, '');
    return this.signObject(video.playback_key!, `${name}.${video.container}`);
  }

  private async findReady(publicId: string, userId: string): Promise<Video> {
    const video = await this.findOwned(publicId, userId);
    if (video.processing_status !== ProcessingStatus.READY) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  private async signObject(
    key: string,
    downloadFilename?: string,
  ): Promise<SignedUrlResponseDto> {
    const expiresInSeconds = this.config.urlExpirationSeconds;
    const expires_at = new Date(Date.now() + expiresInSeconds * 1000);
    return {
      url: await this.storage.signGetUrl(key, {
        expiresInSeconds,
        downloadFilename,
      }),
      expires_at,
    };
  }

  private async assembleParts(
    key: string,
    uploadId: string,
    dto: CompleteUploadDto,
  ): Promise<void> {
    try {
      await this.storage.completeMultipartUpload(
        key,
        uploadId,
        dto.parts.map((part) => ({
          partNumber: part.part_number,
          etag: part.etag,
        })),
      );
    } catch (error) {
      if (error instanceof InvalidUploadPartsError) {
        throw new InvalidUploadPartsException();
      }
      // Assembled by an earlier attempt: the caller checks the object exists
      if (!(error instanceof UploadNotFoundError)) throw error;
    }
  }

  private async findUploading(
    publicId: string,
    userId: string,
  ): Promise<Video> {
    const video = await this.findOwned(publicId, userId);
    if (video.processing_status !== ProcessingStatus.UPLOADING) {
      throw new UploadNotInProgressException();
    }
    return video;
  }

  private partNumbers(sizeBytes: number): number[] {
    const count = Math.ceil(sizeBytes / this.config.partSizeBytes);
    return Array.from({ length: count }, (_, i) => i + 1);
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
