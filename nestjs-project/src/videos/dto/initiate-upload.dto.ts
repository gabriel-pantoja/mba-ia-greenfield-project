import { IsIn, IsInt, IsString, Length, Min } from 'class-validator';
import { ACCEPTED_CONTENT_TYPES } from '../videos.constants';

export class InitiateUploadDto {
  @IsString()
  @Length(1, 255)
  file_name: string;

  @IsIn(ACCEPTED_CONTENT_TYPES)
  content_type: (typeof ACCEPTED_CONTENT_TYPES)[number];

  // The upper limit is checked by the service, which answers 413 instead of 400
  @IsInt()
  @Min(1)
  size_bytes: number;
}
