import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import path from 'path';
import { existsSync } from 'fs';
import { fileURLToPath } from 'url';
import boardsRouter from './routes/boards.js';
import mediaRouter from './routes/media.js';
import { registerSocketHandlers } from './socket/socketHandler.js';
import { CONTENT_TYPE_BY_EXT } from './mediaTypes.js';
import { seedDemoBoard } from './storage/seedDemo.js';
import { requireHostPasscode } from './middleware/requireHostPasscode.js';
import { shareOrigin } from './shared/connection.js';
import { desktopNetworkPolicy } from './desktopNetwork.js';
import { desktopLifecycle } from './desktopLifecycle.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '127.0.0.1';
const DATA_DIR = process.env.DATA_DIR ?? './data';
if (!process.env.HOST_PASSCODE && !['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  throw new Error('LAN access requires HOST_PASSCODE; use npm start for automatic local setup');
}
const configuredOrigin = process.env.SHARE_ORIGIN || process.env.PUBLIC_ORIGIN;
const connectionOrigin = shareOrigin(configuredOrigin);
if (configuredOrigin && !connectionOrigin) throw new Error('SHARE_ORIGIN/PUBLIC_ORIGIN must be an http(s) origin without credentials, path or query');
const desktop = desktopNetworkPolicy(process.env, PORT);

const app = express();
const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: desktop?.cors ?? { origin: '*', methods: ['GET', 'POST'] },
  ...(desktop ? { allowRequest: (request, callback) => callback(null, desktop.allows(request)) } : {}),
});
const desktopReady = desktop ? desktopLifecycle(httpServer, io) : null;

if (desktop) app.use(desktop.middleware);
app.use(desktop ? cors(desktop.cors) : cors());
app.use(express.json({ limit: '10mb' }));

// Serve uploaded media files
const mediaPath = path.resolve(DATA_DIR, 'media');
app.use('/media', express.static(mediaPath, {
  index: false,
  setHeaders: (res, filePath) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', CONTENT_TYPE_BY_EXT[ext] ?? 'application/octet-stream');
  },
}));

// API routes
app.use('/api/boards', boardsRouter);
app.use('/api/media', mediaRouter);
app.get('/api/host/access', requireHostPasscode, (_req, res) => res.json({ ok: true }));
// Origin is configured by the host-side launcher, never taken from Host or
// X-Forwarded-Host headers, and contains no host credentials.
app.get('/api/connection', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ shareOrigin: connectionOrigin });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', build: process.env.BUILD_SHA ?? 'development', timestamp: new Date().toISOString() });
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(400).json({ error: err.message });
});

registerSocketHandlers(io);

// Serve built React frontend in production (after `npm run build`)
const publicPath = path.resolve(__dirname, '../public');
if (existsSync(publicPath)) {
  app.use(express.static(publicPath));
  // SPA fallback — any non-API route returns index.html
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/media') || req.path.startsWith('/socket.io')) {
      return next();
    }
    res.sendFile(path.join(publicPath, 'index.html'));
  });
}

await seedDemoBoard();

httpServer.listen(PORT, HOST, () => {
  desktopReady?.();
  if (process.env.LAUNCHER_MANAGED === 'true') return;
  console.log(`\n>> Своя игра — server running`);
  console.log(`   Local:   http://localhost:${PORT}`);
  if (connectionOrigin) console.log(`   Share:   ${connectionOrigin}`);
  console.log(`   Data:    ${path.resolve(DATA_DIR)}\n`);
});
