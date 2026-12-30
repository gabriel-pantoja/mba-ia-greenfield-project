import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { MailService } from '../src/mail/mail.service';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/queue.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video } from '../src/videos/entities/video.entity';

export interface UploadBody {
  id: string;
  parts: { part_number: number; url: string }[];
}

export interface VideosTestContext {
  app: INestApplication<App>;
  queue: Queue;
  videos: Repository<Video>;
  reset: () => Promise<void>;
  close: () => Promise<void>;
  /** Registers, confirms and logs in a user, returning the Authorization header */
  signIn: (email: string) => Promise<string>;
}

// Needs the video-worker service stopped, otherwise it consumes the jobs
export async function createVideosTestContext(): Promise<VideosTestContext> {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app: INestApplication<App> = module.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  const dataSource = module.get(DataSource);
  const throttler = module.get<ThrottlerStorageService>(ThrottlerStorage);
  const queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE), {
    strict: false,
  });
  await queue.waitUntilReady();

  const reset = async () => {
    await cleanAllTables(dataSource);
    throttler.storage.clear();
    await queue.obliterate({ force: true });
  };

  const signIn = async (email: string) => {
    let token = '';
    jest
      .spyOn(app.get(MailService), 'sendConfirmationEmail')
      .mockImplementationOnce((_email, _name, raw) => {
        token = raw;
        return Promise.resolve();
      });
    const credentials = { email, password: 'password123' };
    const server = app.getHttpServer();
    await request(server).post('/auth/register').send(credentials);
    await request(server).get('/auth/confirm-email').query({ token });
    const res = await request(server).post('/auth/login').send(credentials);
    throttler.storage.clear();
    return `Bearer ${(res.body as { access_token: string }).access_token}`;
  };

  return {
    app,
    queue,
    videos: dataSource.getRepository(Video),
    reset,
    close: async () => {
      await reset();
      await app.close();
    },
    signIn,
  };
}

export async function startUpload(
  context: VideosTestContext,
  authorization: string,
  body: Record<string, unknown> = {},
): Promise<UploadBody> {
  const res = await request(context.app.getHttpServer())
    .post('/videos')
    .set('Authorization', authorization)
    .send({
      file_name: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 4,
      ...body,
    })
    .expect(201);
  return res.body as UploadBody;
}

export async function putPart(url: string, body: string): Promise<string> {
  const res = await fetch(url, { method: 'PUT', body });
  expect(res.status).toBe(200);
  return res.headers.get('etag')!;
}
