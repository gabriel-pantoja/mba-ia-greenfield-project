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
