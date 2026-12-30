import {
  FailureReason,
  ProcessingStatus,
  PublicationStatus,
} from '../entities/video.entity';

export class VideoResponseDto {
  id: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  publication_status: PublicationStatus;
  processing_status: ProcessingStatus;
  failure_reason: FailureReason | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  container: string | null;
  video_codec: string | null;
  audio_codec: string | null;
  thumbnail_url: string | null;
  created_at: Date;
}
