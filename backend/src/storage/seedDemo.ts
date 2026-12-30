import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeBoard } from './boardStorage.js';

// First-run material is original and deliberately contains no music or remote assets.
export async function seedDemoBoard() {
  if (process.env.SEED_DEMO === 'false') return;
  const root = path.resolve(process.env.DATA_DIR ?? './data');
  const boards = path.join(root, 'boards');
  const media = path.join(root, 'media');
  await fs.mkdir(boards, { recursive: true });
  if ((await fs.readdir(boards)).some(file => file.endsWith('.json'))) return;
  await fs.mkdir(media, { recursive: true });

  // A 240 ms filtered noise burst, no pitches or melody.
  const samples = 10584;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  let noise = 7293;
  let filtered = 0;
  for (let i = 0; i < samples; i++) {
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    filtered = filtered * .72 + (noise / 4294967296 * 2 - 1) * .28;
    wav.writeInt16LE(Math.round(filtered * (1 - i / samples) ** 2 * 18000), 44 + i * 2);
  }
  await fs.writeFile(path.join(media, 'demo-noise.wav'), wav);

  // Simple own illustration, stored as PNG to use the normal image allowlist.
  const { deflateSync } = await import('node:zlib');
  function crc32(buffer: Buffer) {
    let crc = -1;
    for (const byte of buffer) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ -1) >>> 0;
  }
  function chunk(type: string, data: Buffer) {
    const body = Buffer.concat([Buffer.from(type), data]);
    const result = Buffer.alloc(data.length + 12);
    result.writeUInt32BE(data.length); body.copy(result, 4); result.writeUInt32BE(crc32(body), result.length - 4);
    return result;
  }
  const width = 480, height = 300;
  const pixels = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = (x - 240) ** 2 + (y - 150) ** 2 < 90 ** 2;
    const offset = y * (width * 3 + 1) + 1 + x * 3;
    pixels.set(inside ? [255, 202, 48] : [0, 110, 125], offset);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  await fs.writeFile(path.join(media, 'demo-circle.png'), Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]));

  const values = [100, 200, 300];
  const q = (id: string, value: number, clue: string, response: string, extra = {}) => ({ id, value, clue, response, ...extra });
  const board = {
    id: 'demo-party', name: 'Пробная игра: собираемся за столом',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    rounds: [{ id: 'demo-round', name: 'Разминка', pointValues: values, categories: [
      { id: 'demo-text', name: 'На разминку', questions: [
        q('demo-text-100', 100, 'Какой месяц завершает календарный год?', 'Декабрь', { hints: ['Зима уже началась.', 'В нём встречают Новый год.'] }),
        q('demo-text-200', 200, 'Сколько сторон у шестиугольника?', 'Шесть', { hints: ['Ответ спрятан в названии.'] }),
        q('demo-text-300', 300, 'Как называется прибор для измерения температуры?', 'Термометр'),
      ] },
      { id: 'demo-image', name: 'Смотрим', questions: [
        q('demo-image-100', 100, 'Какая фигура изображена на картинке?', 'Круг', { mediaType: 'image', mediaUrl: '/media/demo-circle.png', hints: ['У неё нет углов.'] }),
        q('demo-image-200', 200, 'Какого цвета фигура?', 'Жёлтого', { mediaType: 'image', mediaUrl: '/media/demo-circle.png' }),
        q('demo-image-300', 300, 'Как называют линию, ограничивающую круг?', 'Окружность'),
      ] },
      { id: 'demo-audio', name: 'Слушаем', questions: [
        q('demo-audio-100', 100, 'Это музыкальная мелодия или короткий шумовой эффект?', 'Короткий шумовой эффект', { mediaType: 'audio', mediaUrl: '/media/demo-noise.wav', hints: ['У звука нет напеваемой мелодии.'] }),
        q('demo-audio-200', 200, 'Как называется отражённый звук?', 'Эхо'),
        q('demo-audio-300', 300, 'В какой единице измеряют частоту звука?', 'Герц', { hints: ['Единица названа в честь физика.'] }),
      ] },
    ] }],
  };
  const canonical = normalizeBoard(board);
  // Show that answers and hints can contain the very same media as questions.
  canonical.rounds[0].categories[1].questions[0].answer.push({ id: 'demo-answer-image', type: 'image', url: '/media/demo-circle.png', caption: 'Круг — без углов' });
  canonical.rounds[0].categories[2].questions[0].hints[0].push({ id: 'demo-hint-audio', type: 'audio', url: '/media/demo-noise.wav' });
  await fs.writeFile(path.join(boards, `${board.id}.json`), JSON.stringify(canonical, null, 2));
}