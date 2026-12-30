/**
 * Converts a YouTube watch/short URL into an embeddable, autoplaying URL.
 * Falls back to returning the original URL if no video id can be parsed.
 */
export function getYouTubeEmbedUrl(url: string): string {
  const match = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return match ? `https://www.youtube.com/embed/${match[1]}?autoplay=1` : url;
}

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac',
  wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  weba: 'audio/webm', flac: 'audio/flac',
};
const AUDIO_MIME_ALIASES: Record<string, string> = {
  'audio/mp3': 'audio/mpeg', 'audio/x-m4a': 'audio/mp4',
  'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav',
  'application/ogg': 'audio/ogg', 'audio/x-flac': 'audio/flac',
};
export const MEDIA_ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/ogg,audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/ogg,audio/webm,audio/flac,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.weba,.flac';

// Some phones supply no MIME for audio or use aliases (notably iPhone M4A).
// Normalize before upload, then ask this browser about the actual container.
export function prepareMediaUpload(file: File): File {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const supplied = file.type.split(';')[0].toLowerCase();
  const mime = AUDIO_MIME_ALIASES[supplied] ?? (supplied && supplied !== 'application/octet-stream' ? supplied : AUDIO_MIME_BY_EXT[extension]);
  if (mime?.startsWith('audio/')) {
    if (!document.createElement('audio').canPlayType(mime)) {
      throw new Error('Этот браузер не поддерживает аудиоформат. Попробуйте MP3 или WAV.');
    }
    return mime === file.type ? file : new File([file], file.name, { type: mime, lastModified: file.lastModified });
  }
  return file;
}
