// Tests run inside the Compose network, where `localhost` does not reach the storage
process.env.S3_PUBLIC_ENDPOINT =
  process.env.S3_ENDPOINT || 'http://seaweedfs:8333';
process.env.QUEUE_PREFIX = 'bull-test';
