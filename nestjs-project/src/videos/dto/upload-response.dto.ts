import { ProcessingStatus, PublicationStatus } from '../entities/video.entity';

export class SignedPartDto {
  part_number: number;
  url: string;
}

export class InitiateUploadResponseDto {
  id: string;
  publication_status: PublicationStatus;
  processing_status: ProcessingStatus;
  part_size: number;
  parts: SignedPartDto[];
}

export class UploadedPartDto {
  part_number: number;
  etag: string;
  size: number;
}

export class ResumeUploadResponseDto {
  part_size: number;
  uploaded_parts: UploadedPartDto[];
  parts: SignedPartDto[];
}

export class ProcessingAcceptedResponseDto {
  id: string;
  processing_status: ProcessingStatus;
}
