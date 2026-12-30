import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';

export enum PublicationStatus {
  DRAFT = 'draft',
}

export enum ProcessingStatus {
  UPLOADING = 'uploading',
  PROCESSING = 'processing',
  READY = 'ready',
  FAILED = 'failed',
}

export enum FailureReason {
  INVALID_MEDIA = 'INVALID_MEDIA',
  UNSUPPORTED_CODEC = 'UNSUPPORTED_CODEC',
  FILE_TOO_LARGE = 'FILE_TOO_LARGE',
  PROCESSING_FAILED = 'PROCESSING_FAILED',
}

// PostgreSQL returns bigint as a string; 10 GiB is far below the safe integer limit
const bigintAsNumber = {
  to: (value: number) => value,
  from: (value: string) => Number(value),
};

@Entity('videos')
@Index(['processing_status', 'created_at'])
export class Video {
  // Assigned by the application, because it is part of the object key
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 11, unique: true })
  public_id: string;

  @Index()
  @Column({ type: 'uuid' })
  channel_id: string;

  @Column({ type: 'varchar', length: 255 })
  original_filename: string;

  @Column({ type: 'varchar', length: 100 })
  content_type: string;

  @Column({ type: 'bigint', transformer: bigintAsNumber })
  size_bytes: number;

  @Column({ type: 'varchar', length: 255, nullable: true })
  upload_id: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  source_key: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  playback_key: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  thumbnail_key: string | null;

  @Column({
    type: 'enum',
    enum: PublicationStatus,
    default: PublicationStatus.DRAFT,
  })
  publication_status: PublicationStatus;

  @Column({
    type: 'enum',
    enum: ProcessingStatus,
    default: ProcessingStatus.UPLOADING,
  })
  processing_status: ProcessingStatus;

  @Column({ type: 'varchar', length: 50, nullable: true })
  failure_reason: FailureReason | null;

  @Column({ type: 'double precision', nullable: true })
  duration_seconds: number | null;

  @Column({ type: 'integer', nullable: true })
  width: number | null;

  @Column({ type: 'integer', nullable: true })
  height: number | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  container: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  video_codec: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  audio_codec: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  @ManyToOne(() => Channel, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;
}
