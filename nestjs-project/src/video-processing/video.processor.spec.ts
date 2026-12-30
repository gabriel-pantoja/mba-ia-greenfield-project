import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Job, UnrecoverableError } from 'bullmq';
import videoConfig from '../config/video.config';
import { MediaAccessError, MediaError } from '../media/media.errors';
import { MediaService } from '../media/media.service';
import { StorageService } from '../storage/storage.service';
import {
  FailureReason,
  ProcessingStatus,
  Video,
} from '../videos/entities/video.entity';
import { VideoProcessor } from './video.processor';

describe('VideoProcessor', () => {
  let processor: VideoProcessor;
  const videos = { findOneBy: jest.fn(), update: jest.fn() };
  const storage = {
    signGetUrl: jest.fn(),
    uploadFile: jest.fn(),
    deleteObject: jest.fn(),
  };
  const media = {
    probe: jest.fn(),
    generateThumbnail: jest.fn(),
    remuxForStreaming: jest.fn(),
  };

  const video = (overrides: Partial<Video> = {}) => ({
    id: 'v1',
    processing_status: ProcessingStatus.PROCESSING,
    failure_reason: null,
    source_key: 'videos/v1/source',
    playback_key: null,
    ...overrides,
  });
  const job = (attemptsMade = 0) =>
    ({
      data: { videoId: 'v1' },
      attemptsMade,
      opts: { attempts: 3 },
    }) as Job<{ videoId: string }>;

  beforeEach(async () => {
    jest.resetAllMocks();
    videos.findOneBy.mockResolvedValue(video());
    storage.signGetUrl.mockResolvedValue('http://signed');

    const module = await Test.createTestingModule({
      providers: [
        VideoProcessor,
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: StorageService, useValue: storage },
        { provide: MediaService, useValue: media },
        { provide: videoConfig.KEY, useValue: { urlExpirationSeconds: 60 } },
      ],
    }).compile();
    processor = module.get(VideoProcessor);
  });

  const info = (container: 'mp4' | 'webm') => ({
    container,
    durationSeconds: 2,
    width: 320,
    height: 240,
    videoCodec: 'h264',
    audioCodec: null,
  });

  it('should publish a remuxed copy of an MP4 and drop the original', async () => {
    media.probe.mockResolvedValue(info('mp4'));

    await processor.process(job());

    expect(media.remuxForStreaming).toHaveBeenCalled();
    expect(videos.update).toHaveBeenCalledWith(
      'v1',
      expect.objectContaining({ playback_key: 'videos/v1/playback.mp4' }),
    );
    expect(storage.deleteObject).toHaveBeenCalledWith('videos/v1/source');
  });

  it('should play a WebM from the original', async () => {
    media.probe.mockResolvedValue(info('webm'));

    await processor.process(job());

    expect(media.remuxForStreaming).not.toHaveBeenCalled();
    expect(videos.update).toHaveBeenCalledWith(
      'v1',
      expect.objectContaining({ playback_key: 'videos/v1/source' }),
    );
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing video', null],
    [
      'a ready video',
      video({
        processing_status: ProcessingStatus.READY,
        source_key: null,
      }),
    ],
    [
      'a permanently failed video',
      video({
        processing_status: ProcessingStatus.FAILED,
        failure_reason: FailureReason.INVALID_MEDIA,
      }),
    ],
  ])('should ignore %s', async (_label, found) => {
    videos.findOneBy.mockResolvedValue(found);

    await processor.process(job());

    expect(media.probe).not.toHaveBeenCalled();
    expect(videos.update).not.toHaveBeenCalled();
  });

  it('should stop retrying and delete the file on a permanent error', async () => {
    media.probe.mockRejectedValue(
      new MediaError(FailureReason.INVALID_MEDIA, 'bad file'),
    );

    await expect(processor.process(job())).rejects.toThrow(UnrecoverableError);
    expect(storage.deleteObject).toHaveBeenCalledWith('videos/v1/source');
    expect(videos.update).toHaveBeenCalledWith(
      'v1',
      expect.objectContaining({ failure_reason: 'INVALID_MEDIA' }),
    );
  });

  it('should let a transient error be retried, keeping the file', async () => {
    media.probe.mockRejectedValue(new MediaAccessError('timeout'));

    await expect(processor.process(job())).rejects.toThrow(MediaAccessError);
    await processor.onFailed(job(1), new MediaAccessError('timeout'));

    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(videos.update).not.toHaveBeenCalled();
  });

  it('should record PROCESSING_FAILED after the last attempt', async () => {
    await processor.onFailed(job(3), new MediaAccessError('timeout'));

    expect(videos.update).toHaveBeenCalledWith(expect.anything(), {
      processing_status: 'failed',
      failure_reason: 'PROCESSING_FAILED',
    });
  });
});
