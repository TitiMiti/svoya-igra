import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';

await mkdir(path.resolve('../.context'), { recursive: true });
const dataDir = await mkdtemp(path.resolve('../.context/media-hints-test-'));
process.env.DATA_DIR = dataDir;
process.env.HOST_PASSCODE = 'functional-test-passcode';
const { default: boardsRouter } = await import('../src/routes/boards.js');
const { default: mediaRouter } = await import('../src/routes/media.js');
const { registerSocketHandlers } = await import('../src/socket/socketHandler.js');
const { SOCKET_EVENTS: E } = await import('../src/shared/socketEvents.js');
const gm = await import('../src/socket/gameManager.js');
const { questionSources } = await import('../src/socket/gameManager/state.js');
const { CONTENT_TYPE_BY_EXT } = await import('../src/mediaTypes.js');
const { normalizeBoard } = await import('../src/storage/boardStorage.js');

const app = express();
app.use(express.json());
app.use('/api/boards', boardsRouter);
app.use('/api/media', mediaRouter);
app.use('/media', express.static(path.join(dataDir, 'media'), {
  setHeaders: (response, file) => response.setHeader('Content-Type', CONTENT_TYPE_BY_EXT[path.extname(file)] ?? 'application/octet-stream'),
}));
app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => response.status(400).json({ error: error.message }));
const server = createServer(app);
const io = new Server(server);
registerSocketHandlers(io);
const clients: Socket[] = [];
let base: string;

before(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  clients.forEach(socket => socket.disconnect());
  await new Promise<void>(resolve => io.close(() => resolve()));
  await rm(dataDir, { recursive: true, force: true });
});

function receive(socket: Socket, event: string, matches: (payload: any) => boolean = () => true): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(event, listener); reject(new Error(`Timed out: ${event}`)); }, 3000);
    function listener(payload: any) {
      if (!matches(payload)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    }
    socket.on(event, listener);
  });
}
async function client() {
  const socket = connect(base, { transports: ['websocket'], forceNew: true });
  clients.push(socket);
  await receive(socket, 'connect');
  return socket;
}
async function ack(socket: Socket, event: string, payload: any): Promise<{ ok: boolean; error?: string }> {
  return socket.timeout(3000).emitWithAck(event, payload);
}
async function state(socket: Socket, roomCode: string) {
  const next = receive(socket, E.GAME_STATE);
  socket.emit(E.GET_STATE, { roomCode });
  return next;
}
async function action(socket: Socket, roomCode: string, event: string, payload: any = {}) {
  const expected: Record<string, (state: any) => boolean> = {
    [E.HOST_START]: state => state.phase === 'playing',
    [E.HOST_OPEN_QUESTION]: state => state.activeQuestionId === payload.questionId,
    [E.HOST_CLOSE_QUESTION]: state => state.activeQuestionId === null,
    [E.HOST_REVEAL_DD]: state => state.dailyDoubleRevealed,
    [E.HOST_DD_PICK_PLAYER]: state => state.dailyDouble?.playerId === payload.playerId,
    [E.HOST_SHOW_RESPONSE]: state => state.responseVisible,
    [E.HOST_END_GAME]: state => state.phase === 'finished',
    [E.HOST_RESUME_GAME]: state => state.phase === 'playing',
  };
  const next = receive(socket, E.GAME_STATE, expected[event]);
  socket.emit(event, { roomCode, ...payload });
  return next;
}
function request(url: string, method = 'GET', body?: any, authorized = true) {
  return fetch(`${base}${url}`, {
    method,
    headers: { ...(authorized ? { 'X-Host-Passcode': process.env.HOST_PASSCODE! } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
function boardData() {
  return {
    name: 'Audio and hints',
    rounds: [{ id: 'round-1', pointValues: [100, 200], categories: [{ id: 'category-1', name: 'Media', questions: [
      { id: 'audio-question', value: 100, clue: 'Listen carefully', response: 'SECRET ANSWER', mediaType: 'audio', mediaUrl: '/media/example.wav', hints: ['FIRST HINT', 'SECRET SECOND HINT'] },
      { id: 'dd-question', value: 200, clue: 'SECRET DD CLUE', response: 'SECRET DD ANSWER', mediaType: 'image', mediaUrl: '/media/secret.png', isDailyDouble: true, hints: ['DD HINT'] },
    ] }] }, { id: 'round-2', pointValues: [100], categories: [{ id: 'category-2', name: 'Legacy', questions: [{ id: 'old-question', value: 100, clue: 'Plain text', response: 'OLD ANSWER' }] }] }],
    finalJeopardy: { category: 'SECRET FINAL CATEGORY', clue: 'SECRET FINAL CLUE', response: 'SECRET FINAL ANSWER', mediaType: 'audio', mediaUrl: '/media/final.wav' },
  };
}
async function createBoard() {
  const response = await request('/api/boards', 'POST', boardData());
  assert.equal(response.status, 201);
  return response.json();
}
const text = (blocks: any[]) => blocks.filter(block => block.type === 'text').map(block => block.text).join('\n');

test('public HTTP reads expose only the grid; authorized author reads retain audio, hints and answers', async () => {
  const board = await createBoard();
  const publicResponse = await request(`/api/boards/${board.id}`, 'GET', undefined, false);
  assert.equal(publicResponse.headers.get('cache-control'), 'no-store');
  const publicJson = await publicResponse.json();
  const serialized = JSON.stringify(publicJson);
  for (const secret of ['SECRET', 'FIRST HINT', 'DD HINT', '/media/', 'Listen carefully', 'isDailyDouble']) assert(!serialized.includes(secret), secret);
  assert.equal(publicJson.rounds[0].categories[0].questions[0].value, 100);
  assert(publicJson.finalJeopardy);
  assert.equal((await request(`/api/boards/${board.id}?host=1`, 'GET', undefined, false)).status, 401);
  const hostBoard = await (await request(`/api/boards/${board.id}?host=1`)).json();
  assert.deepEqual(hostBoard.rounds[0].categories[0].questions[0].hints.map(text), ['FIRST HINT', 'SECRET SECOND HINT']);
  assert.equal(hostBoard.rounds[0].categories[0].questions[0].content[0].type, 'audio');
  assert.equal(text((await (await request(`/api/boards/${board.id}`)).json()).finalJeopardy.answer), 'SECRET FINAL ANSWER');
});

test('board writes validate hint values, count and length without rejecting old boards', async () => {
  for (const hints of ['invalid', [123], [''], ['x'.repeat(501)], Array(21).fill('hint')]) {
    const data = boardData();
    (data.rounds[0].categories[0].questions[0] as any).hints = hints;
    assert.equal((await request('/api/boards', 'POST', data)).status, 400);
  }
  const legacy = { name: 'Old board', pointValues: [100], categories: [{ id: 'legacy', name: 'Old', questions: [{ id: 'q-old', value: 100, clue: 'Text', response: 'Answer' }] }] };
  assert.equal(normalizeBoard(legacy).rounds.length, 1);
  assert.equal((await request('/api/boards', 'POST', legacy)).status, 201);
  assert.equal((await request('/api/boards', 'POST', boardData(), false)).status, 401);
});

test('audio uploads accept common phone/browser MIME aliases, preserve serving MIME and require host credentials', async () => {
  for (const [mime, extension, servedMime] of [
    ['audio/mpeg', '.mp3', 'audio/mpeg'], ['audio/wav', '.wav', 'audio/wav'],
    ['audio/x-wav', '.wav', 'audio/wav'], ['audio/ogg', '.ogg', 'audio/ogg'],
    ['audio/mp4', '.m4a', 'audio/mp4'], ['audio/x-m4a', '.m4a', 'audio/mp4'],
  ]) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(64)], { type: mime }), `clip${extension}`);
    const response = await fetch(`${base}/api/media/upload`, { method: 'POST', headers: { 'X-Host-Passcode': process.env.HOST_PASSCODE! }, body: form });
    assert.equal(response.status, 200);
    const uploaded = await response.json();
    assert.equal(uploaded.mediaType, 'audio');
    assert(uploaded.filename.endsWith(extension));
    const media = await fetch(`${base}${uploaded.url}`);
    assert.equal(media.status, 200);
    assert.equal(media.headers.get('content-type'), servedMime);
  }
  for (const [mime, status, authorized] of [['application/javascript', 400, true], ['audio/wav', 401, false]] as const) {
    const form = new FormData();
    form.append('file', new Blob(['test'], { type: mime }), 'upload');
    const response = await fetch(`${base}/api/media/upload`, { method: 'POST', headers: authorized ? { 'X-Host-Passcode': process.env.HOST_PASSCODE! } : {}, body: form });
    assert.equal(response.status, status);
  }
});

test('Socket.IO reveals only the next hint, rejects players/stale requests, reconnects safely, and resets between questions', async () => {
  const board = await createBoard();
  const host = await client();
  const created = receive(host, E.HOST_CREATED);
  host.emit(E.HOST_CREATE, { boardId: board.id, passcode: process.env.HOST_PASSCODE });
  const { roomCode } = await created;
  const playerSocket = await client();
  const joined = receive(playerSocket, E.PLAYER_JOINED);
  playerSocket.emit(E.PLAYER_JOIN, { roomCode, name: 'Player', color: '#ffffff' });
  const { player, rejoinToken } = await joined;
  await action(host, roomCode, E.HOST_START);
  let current = await action(host, roomCode, E.HOST_OPEN_QUESTION, { questionId: 'audio-question', isDailyDouble: true, boardHighValue: 99999 });
  assert.equal(current.dailyDouble, null, 'DD status comes from server question, not client flag');
  assert.equal(current.activeQuestion.content[0].type, 'audio');
  assert.deepEqual(current.activeQuestion.answer, []);
  assert.deepEqual(current.activeQuestion.hints, []);
  assert(!JSON.stringify(current).includes('SECRET'));
  assert.equal((await ack(playerSocket, E.HOST_REVEAL_HINT, { roomCode, questionId: 'audio-question', expectedCount: 0 })).ok, false);
  for (const payload of [{ questionId: 'audio-question', expectedCount: -1 }, { questionId: 'audio-question', expectedCount: '0' }, { questionId: 'dd-question', expectedCount: 0 }]) {
    assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, ...payload })).ok, false);
  }
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'audio-question', expectedCount: 0 })).ok, true);
  current = await state(playerSocket, roomCode);
  assert.deepEqual(current.revealedHints.map(text), ['FIRST HINT']);
  assert.equal(current.revealedHintCount, 1);
  assert(!JSON.stringify(current).includes('SECRET'));
  assert.equal(current.players[0].score, 0, 'hints do not alter points');
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'audio-question', expectedCount: 0 })).ok, false, 'duplicate count cannot reveal another hint');

  playerSocket.disconnect();
  const reconnected = await client();
  const rejoined = receive(reconnected, E.PLAYER_JOINED);
  reconnected.emit(E.PLAYER_REJOIN, { roomCode, playerId: player.id, rejoinToken });
  const restored = (await rejoined).state;
  assert.deepEqual(restored.revealedHints.map(text), ['FIRST HINT']);
  assert(!JSON.stringify(restored).includes('SECRET'));
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'audio-question', expectedCount: 1 })).ok, true);
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'audio-question', expectedCount: 2 })).ok, false);
  current = await action(host, roomCode, E.HOST_SHOW_RESPONSE);
  assert.equal(text(current.activeQuestion.answer), 'SECRET ANSWER');
  assert(!JSON.stringify(current).includes('SECRET DD ANSWER'));
  current = await action(host, roomCode, E.HOST_CLOSE_QUESTION);
  assert.equal(current.activeQuestion, null);
  assert.equal(current.revealedHintCount, 0);
  assert.deepEqual(current.revealedHints, []);
  assert.equal(questionSources.has(roomCode), false);

  current = await action(host, roomCode, E.HOST_OPEN_QUESTION, { questionId: 'dd-question', isDailyDouble: false });
  assert.equal(current.activeQuestion, null, 'DD clue/media stay hidden during wagering');
  assert(!JSON.stringify(current).includes('SECRET'));
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'dd-question', expectedCount: 0 })).ok, false);
  await action(host, roomCode, E.HOST_REVEAL_DD);
  assert.equal((await state(reconnected, roomCode)).activeQuestion, null, 'DD reveal alone cannot bypass wagering');
  await action(host, roomCode, E.HOST_DD_PICK_PLAYER, { playerId: player.id });
  assert.equal((await ack(reconnected, E.DD_WAGER, { amount: 0 })).ok, true);
  current = await state(host, roomCode);
  assert.equal(text(current.activeQuestion.content), 'SECRET DD CLUE');
  assert.deepEqual(current.activeQuestion.answer, []);
  assert.deepEqual(current.revealedHints, []);
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'dd-question', expectedCount: 0 })).ok, true);
  await action(host, roomCode, E.HOST_CLOSE_QUESTION);
  assert.equal((await ack(host, E.HOST_NEXT_ROUND, { roomCode })).ok, true);
  current = await state(host, roomCode);
  assert.equal(current.revealedHintCount, 0);
  assert.equal(current.activeQuestion, null);
  current = await action(host, roomCode, E.HOST_OPEN_QUESTION, { questionId: 'old-question' });
  assert.equal(text(current.activeQuestion.content), 'Plain text');
  assert.deepEqual(current.revealedHints, []);
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'old-question', expectedCount: 0 })).ok, false);
  current = await action(host, roomCode, E.HOST_END_GAME);
  assert.equal(current.revealedHintCount, 0);
  assert.equal(current.activeQuestion, null);
  current = await action(host, roomCode, E.HOST_RESUME_GAME);
  assert.equal(current.activeQuestion, null);
  assert.deepEqual(current.revealedHints, []);
  assert.equal(questionSources.has(roomCode), false);
  gm.deleteSession(roomCode);
});

function mixed(prefix: string) {
  return [
    { id: `${prefix}-text`, type: 'text', text: `${prefix} TEXT` },
    { id: `${prefix}-image`, type: 'image', url: `/media/${prefix}.png`, caption: `${prefix} caption` },
    { id: `${prefix}-audio`, type: 'audio', url: `/media/${prefix}.wav` },
    { id: `${prefix}-video`, type: 'video', url: `/media/${prefix}.mp4` },
    { id: `${prefix}-tail`, type: 'text', text: `${prefix} END` },
  ];
}
function mixedBoard() {
  return { name: 'Mixed blocks', schemaVersion: 2, rounds: [{ id: 'r', pointValues: [100, 200], categories: [{
    id: 'c', name: 'Blocks', questions: [
      { id: 'mixed', value: 100, content: mixed('question'), answer: mixed('SECRET-answer'), hints: [mixed('hint-one'), mixed('SECRET-hint-two')] },
      { id: 'next', value: 200, content: mixed('next'), answer: [], hints: [] },
    ],
  }] }], finalJeopardy: { category: 'Mixed final', content: mixed('final-question'), answer: mixed('SECRET-final-answer'), hints: [mixed('final-hint-one'), mixed('SECRET-final-hint-two')] } };
}

test('v1/v2 import and export preserve every block, ordering and stable IDs; new disk writes are canonical', async () => {
  const legacy = boardData();
  const normalized = normalizeBoard(legacy);
  assert.deepEqual(normalizeBoard(normalized), normalized);
  const question = normalized.rounds[0].categories[0].questions[0];
  assert.equal(question.content[0].type, 'audio');
  assert.equal(text(question.content), 'Listen carefully');
  assert.equal(text(question.answer), 'SECRET ANSWER');
  assert.deepEqual(question.hints.map(text), ['FIRST HINT', 'SECRET SECOND HINT']);
  assert.equal('clue' in question, false);
  const legacySingle = { name: 'Single-round legacy', categories: [{ id: 'legacy-c', name: 'Old', questions: [{ id: 'legacy-q', value: 100, clue: 'Legacy question', response: 'Legacy answer', hints: ['Legacy hint'] }] }], pointValues: [100] };
  const legacyCreated = await (await request('/api/boards', 'POST', legacySingle)).json();
  legacySingle.categories[0].questions[0].clue = 'Edited legacy question';
  assert.equal((await request(`/api/boards/${legacyCreated.id}`, 'PUT', legacySingle)).status, 200);
  const legacySaved = await (await request(`/api/boards/${legacyCreated.id}?host=1`)).json();
  assert.equal(text(legacySaved.rounds[0].categories[0].questions[0].content), 'Edited legacy question');
  assert.equal(text(legacySaved.rounds[0].categories[0].questions[0].answer), 'Legacy answer');
  assert.equal(text(legacySaved.rounds[0].categories[0].questions[0].hints[0]), 'Legacy hint');
  for (const original of [normalized, mixedBoard()]) {
    const response = await request('/api/boards', 'POST', original);
    assert.equal(response.status, 201);
    const board = await response.json();
    const exported = await (await request(`/api/boards/${board.id}?host=1`)).json();
    assert.deepEqual(exported.rounds, board.rounds);
    assert.deepEqual(exported.finalJeopardy, board.finalJeopardy);
    const imported = await (await request('/api/boards', 'POST', exported)).json();
    assert.deepEqual(imported.rounds, exported.rounds);
    assert.deepEqual(imported.finalJeopardy, exported.finalJeopardy);
    const saved = JSON.parse(await readFile(path.join(dataDir, 'boards', `${imported.id}.json`), 'utf8'));
    assert.equal(saved.schemaVersion, 2);
    for (const field of ['"clue":', '"response":', '"mediaType":', '"mediaUrl":']) assert(!JSON.stringify(saved).includes(field), field);
    // Saving a canonical board must not resurrect old fields or reorder media.
    assert.equal((await request(`/api/boards/${imported.id}`, 'PUT', saved)).status, 200);
    assert.deepEqual((await (await request(`/api/boards/${imported.id}?host=1`)).json()).rounds, saved.rounds);
  }
});

test('block validation rejects unsafe URLs, duplicate IDs and invalid nested structures for all three containers', async () => {
  for (const invalid of [
    [{ id: 'x', type: 'audio', url: 'javascript:alert(1)' }],
    [{ id: 'x', type: 'text', text: 'a' }, { id: 'x', type: 'text', text: 'b' }],
    [{ id: 'x', type: 'html', text: '<script>bad</script>' }],
    [{ id: 'x', type: 'text', text: 'x'.repeat(10001) }],
    {}, [123],
  ]) for (const container of ['content', 'answer', 'hints']) {
    const board = mixedBoard();
    const question = board.rounds[0].categories[0].questions[0] as any;
    question[container] = container === 'hints' ? [invalid] : invalid;
    assert.equal((await request('/api/boards', 'POST', board)).status, 400, container);
  }
});

test('mixed question, answer and hints stay private until reveal, survive rejoin and reset; finals use the same contract', async () => {
  const data = mixedBoard();
  const board = await (await request('/api/boards', 'POST', data)).json();
  const publicJson = await (await request(`/api/boards/${board.id}`, 'GET', undefined, false)).json();
  assert(!JSON.stringify(publicJson).includes('/media/'));
  assert(!JSON.stringify(publicJson).includes('SECRET'));
  const host = await client(); const observer = await client(); const playerSocket = await client();
  let next = receive(host, E.HOST_CREATED);
  host.emit(E.HOST_CREATE, { boardId: board.id, passcode: process.env.HOST_PASSCODE });
  const { roomCode } = await next;
  next = receive(observer, E.GAME_STATE); observer.emit(E.BOARD_JOIN, { roomCode }); await next;
  next = receive(playerSocket, E.PLAYER_JOINED); playerSocket.emit(E.PLAYER_JOIN, { roomCode, name: 'Mixed player', color: '#ffffff', buzzSoundId: 'zap' });
  const { player, rejoinToken } = await next;
  await action(host, roomCode, E.HOST_START);
  let current = await action(host, roomCode, E.HOST_OPEN_QUESTION, { questionId: 'mixed' });
  assert.deepEqual(current.activeQuestion.content, mixed('question'));
  assert.deepEqual(current.activeQuestion.answer, []);
  assert(!JSON.stringify(current).includes('SECRET'));
  const hint = { roomCode, questionId: 'mixed', expectedCount: 0 };
  assert.equal((await ack(observer, E.HOST_REVEAL_HINT, hint)).ok, false);
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, hint)).ok, true);
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, hint)).ok, false);
  current = await state(observer, roomCode);
  assert.deepEqual(current.revealedHints, [mixed('hint-one')]);
  assert(!JSON.stringify(current).includes('SECRET'));
  playerSocket.disconnect(); const reconnected = await client();
  next = receive(reconnected, E.PLAYER_JOINED); reconnected.emit(E.PLAYER_REJOIN, { roomCode, playerId: player.id, rejoinToken });
  current = (await next).state;
  assert.deepEqual(current.revealedHints, [mixed('hint-one')]);
  assert.equal(current.players[0].buzzSoundId, 'zap');
  assert(!JSON.stringify(current).includes('SECRET'));
  assert.equal((await ack(host, E.HOST_REVEAL_HINT, { ...hint, expectedCount: 1 })).ok, true);
  current = await action(host, roomCode, E.HOST_SHOW_RESPONSE);
  assert.deepEqual(current.activeQuestion.answer, mixed('SECRET-answer'));
  assert(!JSON.stringify(current).includes('SECRET-final'));
  await action(host, roomCode, E.HOST_CLOSE_QUESTION);
  current = await action(host, roomCode, E.HOST_OPEN_QUESTION, { questionId: 'next' });
  assert.deepEqual(current.revealedHints, []); assert.deepEqual(current.activeQuestion.answer, []);
  await action(host, roomCode, E.HOST_CLOSE_QUESTION);

  async function finalAction(event: string, stage: string, payload = {}) {
    const result = receive(host, E.GAME_STATE, value => value.finalJeopardy?.stage === stage);
    host.emit(event, { roomCode, ...payload }); return result;
  }
  current = await finalAction(E.HOST_FJ_START, 'intro');
  assert(!JSON.stringify(current).includes('final-question'));
  assert.equal((await ack(host, E.HOST_FJ_REVEAL_HINT, { roomCode, expectedCount: 0 })).ok, false);
  await finalAction(E.HOST_FJ_REVEAL_CATEGORY, 'wagering');
  current = await finalAction(E.HOST_FJ_REVEAL_CLUE, 'clue', { force: true });
  assert.deepEqual(current.finalJeopardy.content, mixed('final-question'));
  assert(!JSON.stringify(current).includes('SECRET'));
  assert.equal((await ack(observer, E.HOST_FJ_REVEAL_HINT, { roomCode, expectedCount: 0 })).ok, false);
  assert.equal((await ack(host, E.HOST_FJ_REVEAL_HINT, { roomCode, expectedCount: 0 })).ok, true);
  assert.equal((await ack(host, E.HOST_FJ_REVEAL_HINT, { roomCode, expectedCount: 0 })).ok, false);
  current = await state(observer, roomCode);
  assert.deepEqual(current.finalJeopardy.revealedHints, [mixed('final-hint-one')]);
  assert(!JSON.stringify(current).includes('SECRET'));
  const again = await client(); next = receive(again, E.GAME_STATE); again.emit(E.BOARD_JOIN, { roomCode });
  assert.deepEqual((await next).finalJeopardy.revealedHints, [mixed('final-hint-one')]);
  current = await finalAction(E.HOST_FJ_SHOW_RESPONSE, 'response');
  assert.deepEqual(current.finalJeopardy.answer, mixed('SECRET-final-answer'));
  assert(!JSON.stringify(current).includes('SECRET-final-hint-two'));
  gm.deleteSession(roomCode);
});