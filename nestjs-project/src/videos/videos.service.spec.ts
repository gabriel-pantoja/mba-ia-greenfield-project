import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  QueueUnavailableException,
  UploadNotInProgressException,
  VideoNotReadyException,
  VideoNotReprocessableException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { VideoQueueService } from '../queue/video-queue.service';
import { UploadNotFoundError } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { ProcessingStatus, Video } from './entities/video.entity';
import { VideosService } from './videos.service';

const GIB = 1024 ** 3;

const collision = () =>
  new QueryFailedError(
    'INSERT',
    [],
    Object.assign(new Error(), {
      code: '23505',
      detail: 'Key (public_id)=(x) already exists.',
    }),
  );

describe('VideosService', () => {
  let service: VideosService;
  const videos = {
    create: jest.fn((data: Partial<Video>) => data),
    insert: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const storage = {
    createMultipartUpload: jest.fn(),
    signUploadPartUrl: jest.fn(),
    signGetUrl: jest.fn(),
    abortMultipartUpload: jest.fn(),
    listParts: jest.fn(),
    headObject: jest.fn(),
    completeMultipartUpload: jest.fn(),
    deleteObject: jest.fn(),
  };
  const queue = { enqueueProcessing: jest.fn() };
  const channels = { findByUserId: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    videos.create.mockImplementation((data) => data);
    channels.findByUserId.mockResolvedValue({ id: 'channel-id' });
    storage.createMultipartUpload.mockResolvedValue('upload-id');
    storage.signUploadPartUrl.mockResolvedValue('http://signed');

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: ChannelsService, useValue: channels },
        { provide: StorageService, useValue: storage },
        { provide: VideoQueueService, useValue: queue },
        {
          provide: videoConfig.KEY,
          useValue: {
            maxSizeBytes: 10 * GIB,
            partSizeBytes: 100 * 1024 ** 2,
            urlExpirationSeconds: 60,
          },
        },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  const dto = (size_bytes: number): InitiateUploadDto => ({
    file_name: 'aula.mp4',
    content_type: 'video/mp4',
    size_bytes,
  });

  describe('initiateUpload', () => {
    it('should accept exactly 10 GiB, split in 103 parts', async () => {
      const result = await service.initiateUpload('user', dto(10 * GIB));

      expect(result.parts).toHaveLength(103);
    });

    it('should refuse 10 GiB plus one byte before touching the storage', async () => {
      await expect(
        service.initiateUpload('user', dto(10 * GIB + 1)),
      ).rejects.toThrow(VideoTooLargeException);
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('should try another public id on collision', async () => {
      videos.insert.mockRejectedValueOnce(collision());

      const result = await service.initiateUpload('user', dto(1));

      expect(videos.insert).toHaveBeenCalledTimes(2);
      expect(result.id).toMatch(/^[\w-]{11}$/);
      expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
    });

    it('should abort the multipart upload when saving fails', async () => {
      videos.insert.mockRejectedValue(new Error('database down'));

      await expect(service.initiateUpload('user', dto(1))).rejects.toThrow(
        'database down',
      );
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/source$/),
        'upload-id',
      );
    });
  });

  describe('resumeUpload', () => {
    const video = (processing_status: ProcessingStatus) => ({
      processing_status,
      source_key: 'videos/1/source',
      upload_id: 'upload-id',
      size_bytes: 250 * 1024 ** 2,
    });

    it('should sign only the missing parts', async () => {
      videos.findOne.mockResolvedValue(video(ProcessingStatus.UPLOADING));
      storage.listParts.mockResolvedValue([
        { partNumber: 2, etag: '"b"', size: 1 },
      ]);

      const result = await service.resumeUpload('public', 'user');

      expect(result.parts.map((part) => part.part_number)).toEqual([1, 3]);
      expect(result.uploaded_parts).toEqual([
        { part_number: 2, etag: '"b"', size: 1 },
      ]);
    });

    it('should refuse a video that is no longer uploading', async () => {
      videos.findOne.mockResolvedValue(video(ProcessingStatus.PROCESSING));

      await expect(service.resumeUpload('public', 'user')).rejects.toThrow(
        UploadNotInProgressException,
      );
      expect(storage.listParts).not.toHaveBeenCalled();
    });
  });

  describe('completeUpload', () => {
    const parts = { parts: [{ part_number: 1, etag: '"a"' }] };

    beforeEach(() => {
      videos.findOne.mockResolvedValue({
        id: 'video-id',
        public_id: 'public',
        processing_status: ProcessingStatus.UPLOADING,
        source_key: 'videos/video-id/source',
        upload_id: 'upload-id',
      });
      storage.headObject.mockResolvedValue({ size: 4 });
    });

    it('should proceed when an earlier attempt already assembled the parts', async () => {
      storage.completeMultipartUpload.mockRejectedValue(
        new UploadNotFoundError(),
      );

      await service.completeUpload('public', 'user', parts);

      expect(queue.enqueueProcessing).toHaveBeenCalledWith('video-id');
    });

    it('should delete an oversized object and mark the video failed', async () => {
      storage.headObject.mockResolvedValue({ size: 10 * GIB + 1 });

      await expect(
        service.completeUpload('public', 'user', parts),
      ).rejects.toThrow(VideoTooLargeException);
      expect(storage.deleteObject).toHaveBeenCalledWith(
        'videos/video-id/source',
      );
      expect(videos.update).toHaveBeenCalledWith(
        'video-id',
        expect.objectContaining({ failure_reason: 'FILE_TOO_LARGE' }),
      );
      expect(queue.enqueueProcessing).not.toHaveBeenCalled();
    });

    it('should keep the video uploading when the queue is down', async () => {
      queue.enqueueProcessing.mockRejectedValue(
        new QueueUnavailableException(),
      );

      await expect(
        service.completeUpload('public', 'user', parts),
      ).rejects.toThrow(QueueUnavailableException);
      expect(videos.update).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ processing_status: 'processing' }),
      );
    });
  });

  describe('reprocess', () => {
    const failed = (failure_reason: string) => ({
      id: 'video-id',
      public_id: 'public',
      processing_status: ProcessingStatus.FAILED,
      failure_reason,
    });

    it('should queue again after a transient failure', async () => {
      videos.findOne.mockResolvedValue(failed('PROCESSING_FAILED'));

      await service.reprocess('public', 'user');

      expect(queue.enqueueProcessing).toHaveBeenCalledWith('video-id');
      expect(videos.update).toHaveBeenCalledWith(expect.anything(), {
        processing_status: 'processing',
        failure_reason: null,
      });
    });

    it('should refuse a permanent failure', async () => {
      videos.findOne.mockResolvedValue(failed('INVALID_MEDIA'));

      await expect(service.reprocess('public', 'user')).rejects.toThrow(
        VideoNotReprocessableException,
      );
      expect(queue.enqueueProcessing).not.toHaveBeenCalled();
    });

    it('should stay failed when the queue is down', async () => {
      videos.findOne.mockResolvedValue(failed('PROCESSING_FAILED'));
      queue.enqueueProcessing.mockRejectedValue(
        new QueueUnavailableException(),
      );

      await expect(service.reprocess('public', 'user')).rejects.toThrow(
        QueueUnavailableException,
      );
      expect(videos.update).not.toHaveBeenCalled();
    });
  });

  describe('playback and download', () => {
    const video = (processing_status: ProcessingStatus) => ({
      processing_status,
      playback_key: 'videos/1/playback.mp4',
      original_filename: 'minha.aula.mov',
      container: 'mp4',
    });

    it('should require a ready video', async () => {
      videos.findOne.mockResolvedValue(video(ProcessingStatus.PROCESSING));

      await expect(service.getPlaybackUrl('public', 'user')).rejects.toThrow(
        VideoNotReadyException,
      );
      await expect(service.getDownloadUrl('public', 'user')).rejects.toThrow(
        VideoNotReadyException,
      );
    });

    it('should name the download after the delivered file', async () => {
      videos.findOne.mockResolvedValue(video(ProcessingStatus.READY));

      await service.getDownloadUrl('public', 'user');

      expect(storage.signGetUrl).toHaveBeenCalledWith('videos/1/playback.mp4', {
        expiresInSeconds: 60,
        downloadFilename: 'minha.aula.mp4',
      });
    });
  });
});
