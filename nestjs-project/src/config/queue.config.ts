import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  // Tests use their own prefix, so a running video-worker leaves their jobs alone
  prefix: process.env.QUEUE_PREFIX || 'bull',
}));
