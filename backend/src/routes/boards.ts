import { Router } from 'express';
import * as storage from '../storage/boardStorage.js';
import { requireHostPasscode, hasHostPasscode } from '../middleware/requireHostPasscode.js';
import { publicBoard } from '../publicBoard.js';
import { validateQuestionMedia } from '../validateQuestionMedia.js';
import portablePacksRouter from './portablePacks.js';

const router = Router();
router.use(portablePacksRouter);

router.get('/', async (_req, res) => {
  const boards = await storage.listBoards();
  res.json(boards);
});

router.get('/:id', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // Explicit author reads must fail on bad credentials rather than silently
  // loading a redacted board that an editor could then save over the original.
  if (req.query.host === '1') {
    let authorized = false;
    requireHostPasscode(req, res, () => { authorized = true; });
    if (!authorized) return;
  }
  const board = await storage.getBoard(req.params.id);
  if (!board) return res.status(404).json({ error: 'Board not found' });
  res.json(req.query.host === '1' || hasHostPasscode(req) ? board : publicBoard(board));
});

router.post('/', requireHostPasscode, async (req, res) => {
  const error = validateQuestionMedia(req.body);
  if (error) return res.status(400).json({ error });
  const board = await storage.createBoard(req.body);
  res.status(201).json(board);
});

router.put('/:id', requireHostPasscode, async (req, res) => {
  const error = validateQuestionMedia(req.body);
  if (error) return res.status(400).json({ error });
  const board = await storage.updateBoard(req.params.id, req.body);
  if (!board) return res.status(404).json({ error: 'Board not found' });
  res.json(board);
});

router.delete('/:id', requireHostPasscode, async (req, res) => {
  const ok = await storage.deleteBoard(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Board not found' });
  res.status(204).send();
});

export default router;
