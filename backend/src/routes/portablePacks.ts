import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { requireHostPasscode } from '../middleware/requireHostPasscode.js';
import { getBoard } from '../storage/boardStorage.js';
import { PackError } from '../portableArchive.js';
import { importPortablePack, exportPortablePack, PACK_STAGING_DIR } from '../portablePack.js';
import { PACK_ZIP_LIMITS } from '../shared/portablePack.js';

const router = Router();
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      fs.mkdir(PACK_STAGING_DIR, { recursive: true, mode: 0o700 }).then(() => callback(null, PACK_STAGING_DIR), error => callback(error, ''));
    },
    filename: (_req, _file, callback) => callback(null, `upload-${randomUUID()}.zip`),
  }),
  limits: { fileSize: PACK_ZIP_LIMITS.UPLOAD_BYTES, files: 1, fields: 0 },
}).single('file');

let activeImports = 0;
router.post('/import-zip', requireHostPasscode, (req, res) => {
  if (activeImports >= 2) { res.status(429).json({ error: 'Дождитесь завершения другой загрузки пакета.' }); return; }
  activeImports++;
  upload(req, res, async uploadError => {
    try {
      if (uploadError) throw new PackError(uploadError.code === 'LIMIT_FILE_SIZE' ? 'ZIP слишком большой: максимум 200 МиБ.' : 'Не удалось загрузить ZIP. Выберите один файл архива.', uploadError.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      if (!req.file) throw new PackError('Выберите ZIP с game.json и папкой media/.');
      const board = await importPortablePack(req.file.path);
      res.status(201).json(board);
    } catch (error) {
      res.status(error instanceof PackError ? error.status : 500).json({ error: error instanceof PackError ? error.message : 'Не удалось сохранить пакет. Ничего не импортировано; попробуйте ещё раз.' });
    } finally {
      if (req.file) await fs.unlink(req.file.path).catch(() => undefined);
      activeImports--;
    }
  });
});

router.get('/:id/export.zip', requireHostPasscode, async (req, res) => {
  let pack: Awaited<ReturnType<typeof exportPortablePack>> | undefined;
  try {
    const board = await getBoard(req.params.id);
    if (!board) { res.status(404).json({ error: 'Пакет не найден.' }); return; }
    pack = await exportPortablePack(board);
    const filename = `${board.name.replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 100) || 'game'}.zip`;
    res.setHeader('Cache-Control', 'no-store');
    res.download(path.resolve(pack.path), filename, async error => {
      await pack?.cleanup();
      if (error && !res.headersSent) res.status(500).json({ error: 'Не удалось скачать ZIP. Попробуйте ещё раз.' });
    });
  } catch (error) {
    await pack?.cleanup();
    res.status(error instanceof PackError ? error.status : 500).json({ error: error instanceof PackError ? error.message : 'Не удалось подготовить ZIP. Попробуйте скачать JSON.' });
  }
});

export default router;