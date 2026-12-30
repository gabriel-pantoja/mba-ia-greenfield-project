export const ACCEPTED_CONTENT_TYPES = ['video/mp4', 'video/webm'] as const;

export const videoObjectKeys = (videoId: string) => ({
  source: `videos/${videoId}/source`,
  playback: `videos/${videoId}/playback.mp4`,
  thumbnail: `videos/${videoId}/thumbnail.jpg`,
});
