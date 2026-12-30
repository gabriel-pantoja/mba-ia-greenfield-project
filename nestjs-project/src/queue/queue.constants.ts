export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'video.process';

export interface ProcessVideoJobData {
  videoId: string;
}

export const VIDEO_MAINTENANCE_QUEUE = 'video-maintenance';
export const CLEANUP_UPLOADS_JOB = 'videos.cleanup';
