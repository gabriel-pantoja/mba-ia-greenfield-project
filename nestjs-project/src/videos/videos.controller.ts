import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { SignedUrlResponseDto } from './dto/signed-url-response.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import {
  InitiateUploadResponseDto,
  ProcessingAcceptedResponseDto,
  ResumeUploadResponseDto,
} from './dto/upload-response.dto';
import { VideosService } from './videos.service';

const errorSchema = { $ref: getSchemaPath(ApiErrorEnvelope) };

@ApiTags('videos')
@ApiBearerAuth('access-token')
@ApiResponse({ status: 401, description: 'Unauthorized', schema: errorSchema })
@ApiResponse({
  status: 429,
  description: 'Too many requests',
  schema: errorSchema,
})
@Throttle({
  default: {
    limit: 120,
    ttl: 60000,
    // Runs after the JWT guard, so the limit follows the user and not the IP
    getTracker: (req: Record<string, any>) => (req.user as JwtPayload).sub,
  },
})
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates the video as a draft and returns one signed URL per part, to be sent directly to the storage.',
  })
  @ApiResponse({ status: 201, type: InitiateUploadResponseDto })
  @ApiResponse({ status: 400, schema: errorSchema })
  @ApiResponse({ status: 413, schema: errorSchema })
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<InitiateUploadResponseDto> {
    const upload = await this.videosService.initiateUpload(user.sub, dto);
    res.location(`/videos/${upload.id}`);
    return upload;
  }

  @Get(':publicId')
  @ApiOperation({ summary: 'Get one of your videos and its processing status' })
  @ApiResponse({ status: 200, type: VideoResponseDto })
  @ApiResponse({ status: 404, schema: errorSchema })
  getVideo(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoResponseDto> {
    return this.videosService.getDetails(publicId, user.sub);
  }

  @Get(':publicId/upload')
  @ApiOperation({
    summary: 'Resume an upload',
    description: 'Lists the stored parts and signs URLs for the missing ones.',
  })
  @ApiResponse({ status: 200, type: ResumeUploadResponseDto })
  @ApiResponse({ status: 404, schema: errorSchema })
  @ApiResponse({ status: 409, schema: errorSchema })
  resumeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<ResumeUploadResponseDto> {
    return this.videosService.resumeUpload(publicId, user.sub);
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Finish an upload',
    description: 'Assembles the parts and queues the video for processing.',
  })
  @ApiResponse({ status: 202, type: ProcessingAcceptedResponseDto })
  @ApiResponse({ status: 400, schema: errorSchema })
  @ApiResponse({ status: 404, schema: errorSchema })
  @ApiResponse({ status: 409, schema: errorSchema })
  @ApiResponse({ status: 413, schema: errorSchema })
  @ApiResponse({ status: 422, schema: errorSchema })
  @ApiResponse({ status: 503, schema: errorSchema })
  completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<ProcessingAcceptedResponseDto> {
    return this.videosService.completeUpload(publicId, user.sub, dto);
  }

  @Post(':publicId/reprocess')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Process again a video that failed for a temporary reason',
  })
  @ApiResponse({ status: 202, type: ProcessingAcceptedResponseDto })
  @ApiResponse({ status: 404, schema: errorSchema })
  @ApiResponse({ status: 409, schema: errorSchema })
  @ApiResponse({ status: 503, schema: errorSchema })
  reprocess(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<ProcessingAcceptedResponseDto> {
    return this.videosService.reprocess(publicId, user.sub);
  }

  @Get(':publicId/playback')
  @ApiOperation({ summary: 'Get a signed URL to stream the video' })
  @ApiResponse({ status: 200, type: SignedUrlResponseDto })
  @ApiResponse({ status: 404, schema: errorSchema })
  @ApiResponse({ status: 409, schema: errorSchema })
  getPlaybackUrl(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<SignedUrlResponseDto> {
    return this.videosService.getPlaybackUrl(publicId, user.sub);
  }

  @Get(':publicId/download')
  @ApiOperation({ summary: 'Get a signed URL to download the video' })
  @ApiResponse({ status: 200, type: SignedUrlResponseDto })
  @ApiResponse({ status: 404, schema: errorSchema })
  @ApiResponse({ status: 409, schema: errorSchema })
  getDownloadUrl(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<SignedUrlResponseDto> {
    return this.videosService.getDownloadUrl(publicId, user.sub);
  }
}
