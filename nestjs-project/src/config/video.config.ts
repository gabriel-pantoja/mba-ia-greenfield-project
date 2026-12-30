import { registerAs } from '@nestjs/config';

export default registerAs('video', () => ({
  maxSizeBytes: 10 * 1024 ** 3,
  partSizeBytes: 100 * 1024 ** 2,
  urlExpirationSeconds: 6 * 60 * 60,
}));
