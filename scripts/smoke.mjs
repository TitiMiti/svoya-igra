import assert from 'node:assert/strict';
import { io } from '../frontend/node_modules/socket.io-client/build/esm/index.js';

const url = process.env.GAME_URL ?? 'http://127.0.0.1:3520';
const passcode = process.env.HOST_PASSCODE ?? '';
const headers = { 'Content-Type': 'application/json', 'X-Host-Passcode': passcode };
const clients = [];
let boardId, roomCode, host;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function event(socket, name, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(name, receive); reject(new Error(`Timeout: ${name}`)); }, 5000);
    function receive(payload) { if (predicate(payload)) { clearTimeout(timer); socket.off(name, receive); resolve(payload); } }
    socket.on(name, receive);
  });
}
async function connect() {
  const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: false, autoConnect: false });
  clients.push(socket);
  const ready = event(socket, 'connect'); socket.connect(); await ready;
  return socket;
}
async function act(name, payload, predicate) {
  const updated = event(host, 'game:state', predicate);
  host.emit(name, { roomCode, ...payload });
  return updated;
}
async function api(path, init = {}) { return fetch(url + path, { ...init, headers: { ...headers, ...init.headers } }); }

try {
  assert.equal((await fetch(url + '/api/health')).status, 200);
  if (passcode) assert.equal((await fetch(url + '/api/host/access')).status, 401);
  const board = {
    name: `Smoke ${Date.now()}`, rounds: [{ id: 'r1', name: 'Проверка', pointValues: [100, 200], categories: [{
      id: 'c1', name: 'Категория', questions: [
        { id: 'q1', value: 100, clue: 'Вопрос один', response: 'SECRET_RESPONSE_1', hints: ['HINT_FIRST', 'SECRET_HINT_SECOND'] },
        { id: 'q2', value: 200, clue: 'Вопрос два', response: 'SECRET_RESPONSE_2' },
      ],
    }] }],
  };
  const created = await api('/api/boards', { method: 'POST', body: JSON.stringify(board) });
  assert.equal(created.status, 201); boardId = (await created.json()).id;
  assert.equal((await api(`/api/boards/${boardId}?host=1`)).status, 200);
  const publicBoard = JSON.stringify(await (await fetch(url + `/api/boards/${boardId}`)).json());
  assert(!publicBoard.includes('SECRET_') && !publicBoard.includes('HINT_FIRST'));

  host = await connect();
  if (passcode) {
    const refused = event(host, 'error'); host.emit('host:create', { boardId }); await refused;
  }
  const createdRoom = event(host, 'host:created');
  host.emit('host:create', { boardId, passcode }); roomCode = (await createdRoom).roomCode;
  const tv = await connect();
  const tvJoined = event(tv, 'game:state'); tv.emit('board:join', { roomCode }); await tvJoined;
  const denied = event(tv, 'error'); tv.emit('host:start', { roomCode }); await denied;

  const one = await connect(), two = await connect();
  const joinedOne = event(one, 'player:joined'); one.emit('player:join', { roomCode, name: 'Первый', color: '#00aaaa', buzzSoundId: 'click' });
  const firstJoin = await joinedOne;
  const first = firstJoin.player;
  const joinedTwo = event(two, 'player:joined'); two.emit('player:join', { roomCode, name: 'Второй', color: '#0000aa' }); await joinedTwo;
  await act('host:start', {}, state => state.phase === 'playing');
  await act('host:open-question', { questionId: 'q1', isDailyDouble: false }, state => state.activeQuestionId === 'q1');
  let observed = event(tv, 'game:state'); tv.emit('get:state', { roomCode });
  let state = await observed;
  assert.equal(state.activeQuestion.content[0].text, 'Вопрос один');
  assert(!JSON.stringify(state).includes('SECRET_'));

  state = await act('host:reveal-hint', { questionId: 'q1', expectedCount: 0 }, state => state.revealedHintCount === 1);
  assert.equal(state.revealedHints[0][0].text, 'HINT_FIRST');
  assert(!JSON.stringify(state).includes('SECRET_HINT_SECOND'));
  const spectator = await connect();
  observed = event(spectator, 'game:state'); spectator.emit('board:join', { roomCode });
  assert.equal((await observed).revealedHintCount, 1);

  await act('host:set-lockout', { ms: 0 });
  await act('host:enable-buzzer', {}, state => state.buzzerState === 'open');
  const winners = [];
  tv.on('buzz:winner', payload => winners.push(payload));
  one.emit('buzz'); two.emit('buzz');
  await sleep(180);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].playerId, first.id);
  assert.equal(winners[0].buzzSoundId, first.buzzSoundId);
  await act('host:score', { playerId: first.id, delta: 100, outcome: 'correct' }, state => state.players.find(p => p.id === first.id)?.score === 100);

  one.disconnect();
  const again = await connect();
  observed = event(again, 'player:joined'); again.emit('player:rejoin', { roomCode, playerId: first.id, rejoinToken: firstJoin.rejoinToken });
  const rejoined = (await observed).player;
  assert.equal(rejoined.id, first.id); assert.equal(rejoined.buzzSoundId, first.buzzSoundId); assert.equal(rejoined.score, 100);
  await act('host:show-response', {}, state => state.responseVisible);
  observed = event(tv, 'game:state'); tv.emit('get:state', { roomCode });
  assert.equal((await observed).activeQuestion.answer[0].text, 'SECRET_RESPONSE_1');
  await act('host:close-question', {}, state => !state.activeQuestionId);
  state = await act('host:open-question', { questionId: 'q2', isDailyDouble: false }, state => state.activeQuestionId === 'q2');
  assert.equal(state.revealedHintCount, 0); assert.deepEqual(state.revealedHints, []);
  assert(!JSON.stringify(state).includes('SECRET_'));

  const wav = new Uint8Array(48);
  const view = new DataView(wav.buffer); const text = (offset, value) => wav.set(new TextEncoder().encode(value), offset);
  text(0, 'RIFF'); view.setUint32(4, 40, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, 4, true);
  const form = new FormData(); form.append('file', new Blob([wav], { type: 'audio/wav' }), 'smoke.wav');
  const uploaded = await fetch(url + '/api/media/upload', { method: 'POST', headers: { 'X-Host-Passcode': passcode }, body: form });
  assert.equal(uploaded.status, 200);
  const media = await uploaded.json(); assert.equal(media.mediaType, 'audio');
  const audio = await fetch(url + media.url); assert.equal(audio.status, 200); assert(audio.headers.get('content-type').startsWith('audio/'));
  await api(`/api/media/${media.filename}`, { method: 'DELETE' });
  console.log('PASS: host access, public secrets, two players, one winner, personal sound, score, reconnect, hints, audio upload.');
} finally {
  if (host?.connected && roomCode) { host.emit('host:end', { roomCode }); await sleep(50); }
  clients.forEach(socket => socket.disconnect());
  if (boardId) await api(`/api/boards/${boardId}`, { method: 'DELETE' });
}