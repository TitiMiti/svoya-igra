import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { PACK_ZIP_LIMITS as L } from './shared/portablePack.js';

export class PackError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function archivePath(name: string): string {
  if (!name || name.length > 512 || /[\\\x00-\x1f\x7f:%?#]/.test(name) || name.startsWith('/')) {
    throw new PackError('Недопустимый путь в ZIP. Используйте game.json и папку media/.');
  }
  const normalized = name.normalize('NFC');
  const parts = normalized.replace(/\/$/, '').split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.trim() !== part)) {
    throw new PackError('Недопустимый путь в ZIP: нельзя использовать .. или пустые части пути.');
  }
  if (normalized !== 'game.json' && !normalized.startsWith('media/')) {
    throw new PackError('В ZIP должны быть только game.json и файлы в папке media/.');
  }
  return normalized;
}

export function isPortableMediaPath(url: string): boolean {
  try { return url.startsWith('media/') && !url.endsWith('/') && archivePath(url) === url.normalize('NFC'); }
  catch { return false; }
}

export interface ArchiveFile { name: string; path: string; size: number }

// Archive paths never become filesystem paths: even staging uses fresh UUIDs.
export async function readArchive(archive: string, staging: string): Promise<Map<string, ArchiveFile>> {
  if ((await fs.stat(archive)).size > L.UPLOAD_BYTES) throw new PackError('ZIP слишком большой: максимум 200 МиБ.', 413);
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(archive, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, value) => {
      if (error || !value) reject(new PackError('Не удалось прочитать ZIP: архив повреждён или имеет неверный формат.'));
      else resolve(value);
    });
  });
  const files = new Map<string, ArchiveFile>();
  const names = new Set<string>();
  const offsets = new Set<number>();
  let declaredTotal = 0;
  let actualTotal = 0;
  try {
    if (zip.entryCount > L.ENTRIES) throw new PackError('В ZIP слишком много файлов: максимум 256 записей.');
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        zip.close();
        reject(error instanceof PackError ? error : new PackError('Не удалось прочитать ZIP: повреждённые данные или недопустимый путь.'));
      };
      zip.on('error', fail);
      zip.on('end', () => { if (!settled) { settled = true; resolve(); } });
      zip.on('entry', async (entry: yauzl.Entry) => {
        try {
          const name = archivePath(entry.fileName);
          const key = name.toLocaleLowerCase('en-US');
          if (names.has(key) || offsets.has(entry.relativeOffsetOfLocalHeader)) throw new PackError('В ZIP повторяются имена файлов или записи.');
          names.add(key); offsets.add(entry.relativeOffsetOfLocalHeader);
          if (names.size > L.ENTRIES) throw new PackError('В ZIP слишком много файлов: максимум 256 записей.');
          const mode = (entry.externalFileAttributes >>> 16) & 0xf000;
          const directory = name.endsWith('/');
          if ((mode && mode !== (directory ? 0x4000 : 0x8000)) || (entry.generalPurposeBitFlag & 1)) {
            throw new PackError('ZIP со ссылками, специальными или зашифрованными файлами не поддерживается.');
          }
          if (![0, 8].includes(entry.compressionMethod)) throw new PackError('Этот способ сжатия ZIP не поддерживается.');
          if (directory) {
            if (entry.uncompressedSize !== 0) throw new PackError('Повреждённая папка в ZIP.');
            zip.readEntry(); return;
          }
          const limit = name === 'game.json' ? L.JSON_BYTES : L.FILE_BYTES;
          if (entry.uncompressedSize > limit) throw new PackError(name === 'game.json' ? 'game.json слишком большой: максимум 5 МиБ.' : 'Файл медиа слишком большой: максимум 200 МиБ.', 413);
          declaredTotal += entry.uncompressedSize;
          if (declaredTotal > L.UNPACKED_BYTES) throw new PackError('Распакованный пакет слишком большой: максимум 500 МиБ.', 413);
          if (entry.uncompressedSize > 1024 * 1024 && entry.uncompressedSize / Math.max(entry.compressedSize, 1) > L.MAX_RATIO) {
            throw new PackError('ZIP имеет слишком высокую степень сжатия. Пересоберите его без сжатия.', 413);
          }
          const destination = path.join(staging, randomUUID());
          const stream = await new Promise<NodeJS.ReadableStream>((resolveStream, rejectStream) => {
            zip.openReadStream(entry, (error, value) => error || !value ? rejectStream(error) : resolveStream(value));
          });
          let size = 0;
          let checksum = 0;
          const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
            size += chunk.length; actualTotal += chunk.length; checksum = crc32(chunk, checksum);
            if (size > limit || actualTotal > L.UNPACKED_BYTES || size > entry.uncompressedSize) {
              callback(new PackError('Распакованный ZIP превышает допустимый размер.', 413));
            } else callback(null, chunk);
          } });
          await pipeline(stream, meter, createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
          if (size !== entry.uncompressedSize || checksum !== entry.crc32) throw new PackError('ZIP повреждён: размер или контрольная сумма файла не совпадает.');
          files.set(name, { name, path: destination, size });
          zip.readEntry();
        } catch (error) { fail(error); }
      });
      zip.readEntry();
    });
    if (!files.has('game.json')) throw new PackError('В ZIP нет game.json. Положите его в корень архива.');
    return files;
  } finally { zip.close(); }
}

export async function writeArchive(json: Buffer, files: Map<string, string>, destination: string): Promise<void> {
  if (json.length > L.JSON_BYTES || files.size + 1 > L.ENTRIES) throw new PackError('Пакет слишком большой для ZIP: уменьшите число файлов или размер game.json.', 413);
  const zip = new yazl.ZipFile();
  let size = 0;
  const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    size += chunk.length;
    if (size > L.UPLOAD_BYTES) callback(new PackError('ZIP слишком большой: максимум 200 МиБ.', 413));
    else callback(null, chunk);
  } });
  const finished = pipeline(zip.outputStream, meter, createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
  zip.on('error', error => (zip.outputStream as Readable).destroy(error));
  // Store entries without recompressing media; the exported ZIP is also valid
  // under the import compression limits, including highly repetitive JSON.
  zip.addBuffer(json, 'game.json', { compress: false });
  for (const [name, source] of files) zip.addFile(source, name, { compress: false });
  zip.end();
  await finished;
}