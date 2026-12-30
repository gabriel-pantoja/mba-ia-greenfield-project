import { randomUUID } from 'crypto';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { InvalidUploadPartsError, UploadNotFoundError } from './storage.errors';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const MIN_PART_SIZE = 5 * 1024 * 1024;

describe('StorageService (integration)', () => {
  let storage: StorageService;
  const keys: string[] = [];

  const newKey = () => {
    const key = `test/${randomUUID()}`;
    keys.push(key);
    return key;
  };

  const putPart = async (
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ) => {
    const url = await storage.signUploadPartUrl(key, uploadId, partNumber, 60);
    const res = await fetch(url, { method: 'PUT', body: new Uint8Array(body) });
    expect(res.status).toBe(200);
    return res.headers.get('etag')!;
  };

  const uploadObject = async (body: Buffer) => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const etag = await putPart(key, uploadId, 1, body);
    await storage.completeMultipartUpload(key, uploadId, [
      { partNumber: 1, etag },
    ]);
    return key;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
  });

  it('should assemble the parts sent to signed URLs', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const first = await putPart(
      key,
      uploadId,
      1,
      Buffer.alloc(MIN_PART_SIZE, 1),
    );
    const second = await putPart(key, uploadId, 2, Buffer.from('tail'));

    expect(await storage.listParts(key, uploadId)).toEqual([
      { partNumber: 1, etag: first, size: MIN_PART_SIZE },
      { partNumber: 2, etag: second, size: 4 },
    ]);

    await storage.completeMultipartUpload(key, uploadId, [
      { partNumber: 2, etag: second },
      { partNumber: 1, etag: first },
    ]);

    expect(await storage.headObject(key)).toEqual({ size: MIN_PART_SIZE + 4 });
  });

  it('should reject a wrong ETag as invalid parts', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    await putPart(key, uploadId, 1, Buffer.from('data'));

    await expect(
      storage.completeMultipartUpload(key, uploadId, [
        { partNumber: 1, etag: '"00000000000000000000000000000000"' },
      ]),
    ).rejects.toThrow(InvalidUploadPartsError);

    await storage.abortMultipartUpload(key, uploadId);
  });

  it('should forget an aborted upload and tolerate aborting it twice', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

    await storage.abortMultipartUpload(key, uploadId);
    await storage.abortMultipartUpload(key, uploadId);

    await expect(storage.listParts(key, uploadId)).rejects.toThrow(
      UploadNotFoundError,
    );
  });

  it('should answer a Range request on a signed URL with 206', async () => {
    const key = await uploadObject(Buffer.from('0123456789'));
    const url = await storage.signGetUrl(key, { expiresInSeconds: 60 });

    const res = await fetch(url, { headers: { Range: 'bytes=2-5' } });

    expect(res.status).toBe(206);
    expect(await res.text()).toBe('2345');
  });

  it('should serve a download URL as an attachment', async () => {
    const key = await uploadObject(Buffer.from('data'));
    const url = await storage.signGetUrl(key, {
      expiresInSeconds: 60,
      downloadFilename: 'aula "1" ção.mp4',
    });

    const res = await fetch(url);

    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="aula _1_ __o.mp4"; filename*=UTF-8''aula%20%221%22%20%C3%A7%C3%A3o.mp4`,
    );
  });

  it('should upload a local file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'storage-'));
    const file = join(dir, 'thumbnail.jpg');
    await writeFile(file, 'jpeg-bytes');
    const key = newKey();

    await storage.uploadFile(key, file, 'image/jpeg');

    expect(await storage.headObject(key)).toEqual({ size: 10 });
    await rm(dir, { recursive: true });
  });

  it('should return null for a missing object', async () => {
    expect(await storage.headObject(`test/${randomUUID()}`)).toBeNull();
  });

  it('should allow a cross-origin PUT and expose the ETag', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const url = await storage.signUploadPartUrl(key, uploadId, 1, 60);

    const res = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3001',
        'Access-Control-Request-Method': 'PUT',
      },
    });

    expect(res.headers.get('access-control-allow-methods')).toContain('PUT');
    expect(res.headers.get('access-control-expose-headers')).toContain('ETag');
    await storage.abortMultipartUpload(key, uploadId);
  });
});
