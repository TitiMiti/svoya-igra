import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { io as connect } from 'socket.io-client';

// Uses the actual built server handlers over real Socket.IO connections.
// Run after npm run build: node --test frontend/tests/buzzer-sounds.test.mjs
const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const { Server } = requireBackend('socket.io');

function receive(socket, event, predicate = () => true) {
  const sockets = Array.isArray(socket) ? socket : [socket];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sockets.forEach(client => client.off(event, handler));
      reject(new Error(`Timed out waiting for ${event}`));
    }, 4000);
    function handler(value) {
      if (!predicate(value)) return;
      clearTimeout(timer);
      sockets.forEach(client => client.off(event, handler));
      resolve(value);
    }
    sockets.forEach(client => client.on(event, handler));
  });
}

test('presets, winner arbitration, early lockout, queue handoff, and rejoin use server player settings', async t => {
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(path.join(scratch, 'buzzer-sounds-'));
  process.env.DATA_DIR = dataDir;
  process.env.HOST_PASSCODE ||= 'buzzer-test-passcode';
  const { registerSocketHandlers } = await import('../../backend/dist/socket/socketHandler.js');
  const { createBoard } = await import('../../backend/dist/storage/boardStorage.js');
  const { SOCKET_EVENTS: E } = await import('../../backend/dist/shared/socketEvents.js');
  const http = createServer();
  const io = new Server(http);
  registerSocketHandlers(io);
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${http.address().port}`;
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    await new Promise(resolve => io.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  async function client() {
    const socket = connect(url, { transports: ['websocket'], forceNew: true });
    sockets.push(socket);
    await receive(socket, 'connect');
    return socket;
  }
  const host = await client();
  const board = await createBoard({ name: 'SFX acceptance', rounds: [{ id: 'r1', pointValues: [100, 200, 300], categories: [
    { id: 'c1', name: 'Test', questions: [1, 2, 3].map(index => ({ id: `q${index}`, value: index * 100, clue: 'Question', response: 'Answer' })) },
  ] }] });
  const created = receive(host, E.HOST_CREATED);
  host.emit(E.HOST_CREATE, { boardId: board.id, passcode: process.env.HOST_PASSCODE });
  const { roomCode } = await created;
  async function hostState(event, payload = {}, predicate) {
    const received = receive(host, E.GAME_STATE, predicate);
    host.emit(event, { roomCode, ...payload });
    return received;
  }
  const spectator = await client();
  const joinedBoard = receive(spectator, E.GAME_STATE);
  spectator.emit(E.BOARD_JOIN ?? E.HOST_JOIN, { roomCode });
  await joinedBoard;
  const winners = [];
  spectator.on(E.BUZZ_WINNER, payload => winners.push(payload));

  const first = await client();
  const second = await client();
  const invalid = await client();
  for (const buzzSoundId of ['unknown', '__proto__', null, { id: 'zap' }, ['pop'], 7]) {
    const rejected = receive(invalid, 'error');
    invalid.emit(E.PLAYER_JOIN, { roomCode, name: 'Invalid', color: '#ffffff', buzzSoundId });
    assert.match((await rejected).message, /сигнал/);
  }
  const empty = await hostState(E.GET_STATE);
  assert.equal(empty.players.length, 0, 'invalid IDs must not create players');

  const rejoinTokens = new Map();
  async function join(socket, name, buzzSoundId) {
    const joined = receive(socket, E.PLAYER_JOINED);
    socket.emit(E.PLAYER_JOIN, { roomCode, name, color: '#ffffff', ...(buzzSoundId === undefined ? {} : { buzzSoundId }) });
    const result = await joined;
    rejoinTokens.set(result.player.id, result.rejoinToken);
    return result.player;
  }
  const alice = await join(first, 'Alice', 'zap');
  const bob = await join(second, 'Bob', 'static');
  assert.equal(alice.buzzSoundId, 'zap');
  assert.equal(bob.buzzSoundId, 'static');
  const legacy = await client();
  assert.equal((await join(legacy, 'Legacy')).buzzSoundId, 'click');
  const otherPreset = await client();
  assert.equal((await join(otherPreset, 'Pop', 'pop')).buzzSoundId, 'pop');
  await hostState(E.HOST_START, {}, state => state.phase === 'playing');
  await hostState(E.HOST_OPEN_QUESTION, { questionId: 'q1', isDailyDouble: false }, state => state.activeQuestionId === 'q1');

  const tooEarly = receive(first, E.BUZZ_LOCKED_OUT);
  first.emit(E.BUZZ);
  assert.ok((await tooEarly).until > Date.now());
  assert.equal(winners.length, 0, 'early press must never announce a winner');
  await hostState(E.HOST_ENABLE_BUZZER);
  const stillLocked = receive(first, E.BUZZ_LOCKED_OUT);
  first.emit(E.BUZZ);
  await stillLocked;
  assert.equal(winners.length, 0, 'lockout must survive opening buzzers');
  const winner = receive(spectator, E.BUZZ_WINNER);
  // Extra client data cannot change a server-owned preset.
  second.emit(E.BUZZ, { buzzSoundId: 'pop' });
  const announcement = await winner;
  assert.equal(announcement.playerId, bob.id);
  assert.equal(announcement.buzzSoundId, 'static');
  assert.equal(winners.length, 1);

  const queued = receive(first, E.BUZZ_QUEUED);
  first.emit(E.BUZZ);
  await queued;
  assert.equal(winners.length, 1, 'a queued player must not emit a second initial winner');
  const promoted = receive(spectator, E.BUZZ_WINNER);
  host.emit(E.HOST_WRONG_REOPEN, { roomCode, playerId: bob.id, delta: -100 });
  assert.equal((await promoted).buzzSoundId, 'zap', 'queue promotion must use the promoted player preset');
  assert.equal(winners.at(-1).playerId, alice.id);

  first.disconnect();
  const reconnected = await client();
  const rejoined = receive(reconnected, E.PLAYER_JOINED);
  reconnected.emit(E.PLAYER_REJOIN, { roomCode, playerId: alice.id, rejoinToken: rejoinTokens.get(alice.id), buzzSoundId: 'pop' });
  const recovered = await rejoined;
  assert.equal(recovered.player.id, alice.id);
  assert.equal(recovered.player.buzzSoundId, 'zap', 'rejoin must preserve the server choice');
  assert.equal(recovered.state.players.find(player => player.id === alice.id).buzzSoundId, 'zap');
  await hostState(E.HOST_SET_LOCKOUT, { ms: 0 });
  await hostState(E.HOST_CLOSE_QUESTION, {}, state => !state.activeQuestionId);
  await hostState(E.HOST_OPEN_QUESTION, { questionId: 'q2' }, state => state.activeQuestionId === 'q2');
  await hostState(E.HOST_ENABLE_BUZZER, {}, state => state.buzzerState === 'open');
  const afterRejoin = receive(spectator, E.BUZZ_WINNER);
  reconnected.emit(E.BUZZ);
  assert.equal((await afterRejoin).buzzSoundId, 'zap');

  // Two clients attempt the same open window; only one initial winner is broadcast.
  await hostState(E.HOST_CLOSE_QUESTION, {}, state => !state.activeQuestionId);
  await hostState(E.HOST_OPEN_QUESTION, { questionId: 'q3' }, state => state.activeQuestionId === 'q3');
  await hostState(E.HOST_ENABLE_BUZZER, {}, state => state.buzzerState === 'open');
  const beforeRace = winners.length;
  const raced = receive(spectator, E.BUZZ_WINNER);
  const queueResult = receive([second, reconnected], E.BUZZ_QUEUED);
  second.emit(E.BUZZ);
  reconnected.emit(E.BUZZ);
  const raceWinner = await raced;
  await queueResult;
  const finalState = await hostState(E.GET_STATE);
  assert.equal(winners.length, beforeRace + 1);
  assert.equal(finalState.buzzQueue.length, 2);
  assert.equal(raceWinner.buzzSoundId, raceWinner.playerId === bob.id ? 'static' : 'zap');

  const ended = receive(host, E.GAME_ENDED);
  host.emit(E.HOST_END, { roomCode });
  await ended;
});