import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileTypeFromFile } from 'file-type';
import { EXT_BY_MIME } from './mediaTypes.js';
import { PackError } from './portableArchive.js';

const probe = promisify(execFile);
export function ffprobeExecutable(): string {
  const configured = process.env.FFPROBE_PATH;
  if (configured === undefined) return 'ffprobe';
  if (!configured || !path.isAbsolute(configured)) throw new PackError('FFPROBE_PATH должен быть абсолютным путём к ffprobe.', 503);
  return configured;
}
const allowed: Record<string, string[]> = {
  '.jpg': ['image/jpeg'], '.jpeg': ['image/jpeg'], '.png': ['image/png'],
  '.gif': ['image/gif'], '.webp': ['image/webp'], '.mp3': ['audio/mpeg'],
  '.wav': ['audio/wav'], '.flac': ['audio/flac'], '.aac': ['audio/aac'],
  '.m4a': ['audio/mp4'], '.mp4': ['video/mp4', 'audio/mp4'],
  '.ogg': ['audio/ogg', 'video/ogg'], '.ogv': ['video/ogg'],
  '.webm': ['video/webm', 'audio/webm'], '.weba': ['audio/webm'],
};

export async function inspectMedia(file: string, name: string): Promise<{ kind: 'image' | 'audio' | 'video'; extension: string }> {
  const ext = path.extname(name).toLowerCase();
  if (!allowed[ext]) throw new PackError(`Неподдерживаемый тип файла: ${name}. Нужны изображение, аудио или видео.`);
  let detected;
  try { detected = await fileTypeFromFile(file); } catch { /* Invalid/truncated content. */ }
  if (!detected || detected.mime === 'application/zip') throw new PackError(`Файл ${name} не является поддерживаемым медиа. Вложенные архивы не поддерживаются.`);
  let mime = detected.mime === 'audio/opus' ? 'audio/ogg' : detected.mime;
  if (!Object.hasOwn(EXT_BY_MIME, mime)) throw new PackError(`Неподдерживаемое содержимое файла: ${name}.`);
  let metadata: { streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number }[] };
  const executable = ffprobeExecutable();
  try {
    const { stdout, stderr } = await probe(executable, [
      '-v', 'error', '-protocol_whitelist', 'file',
      '-format_whitelist', 'png_pipe,jpeg_pipe,gif,webp_pipe,mov,matroska,webm,ogg,wav,mp3,aac,flac',
      '-max_alloc', '67108864', '-probesize', '8388608', '-analyzeduration', '5000000',
      '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', file,
    ], { timeout: 15_000, maxBuffer: 256 * 1024, windowsHide: true });
    if (stderr.trim()) throw new Error('Invalid media structure');
    metadata = JSON.parse(stdout);
  } catch (error: any) {
    if (error.code === 'ENOENT') throw new PackError('На сервере не установлен ffprobe, необходимый для проверки медиа ZIP.', 503);
    throw new PackError(`Не удалось прочитать медиа ${name}: файл повреждён или его формат не поддерживается.`);
  }
  const streams = metadata.streams ?? [];
  const hasAudio = streams.some(stream => stream.codec_type === 'audio' && stream.codec_name && stream.codec_name !== 'unknown');
  const hasVideo = streams.some(stream => stream.codec_type === 'video' && stream.codec_name && !['unknown', 'png', 'mjpeg', 'webp', 'gif'].includes(stream.codec_name));
  if (mime === 'application/ogg') mime = hasVideo ? 'video/ogg' : 'audio/ogg';
  if (['video/mp4', 'video/webm'].includes(mime) && hasAudio && !hasVideo) mime = mime.replace('video/', 'audio/');
  if (!allowed[ext].includes(mime)) throw new PackError(`Расширение файла ${name} не соответствует его содержимому.`);
  const kind = mime.split('/')[0] as 'image' | 'audio' | 'video';
  if (kind === 'image') {
    const image = streams.find(stream => stream.codec_type === 'video');
    if (!image?.width || !image.height || image.width > 16384 || image.height > 16384 || image.width * image.height > 64_000_000) {
      throw new PackError(`Некорректное или слишком большое изображение: ${name}.`);
    }
  } else if (kind === 'audio' ? !hasAudio : !hasVideo) throw new PackError(`В файле ${name} нет ожидаемого ${kind === 'audio' ? 'аудио' : 'видео'}.`);
  return { kind, extension: EXT_BY_MIME[mime] };
}