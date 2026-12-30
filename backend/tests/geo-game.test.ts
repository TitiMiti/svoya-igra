import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { SOCKET_EVENTS as E } from '../src/shared/socketEvents.js';

test('simultaneous geography answers are private, identity-bound, reconnectable and awarded once; ordinary buzz resumes', { timeout: 20000 }, async () => {
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const data = await mkdtemp(path.join(scratch, 'geo-game-'));
  process.env.DATA_DIR = data; process.env.HOST_PASSCODE = 'geo-game-synthetic-only';
  const { default: router } = await import('../src/routes/boards.js');
  const { registerSocketHandlers } = await import('../src/socket/socketHandler.js');
  const { geoSecrets } = await import('../src/socket/gameManager/state.js');
  const app = express(); app.use(express.json()); app.use('/api/boards', router);
  const server = createServer(app); const io = new Server(server); registerSocketHandlers(io);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const clients: Socket[] = [];
  function receive(socket: Socket, event: string, match: (value: any) => boolean = () => true): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.off(event, listener); reject(new Error('Timed out: ' + event)); }, 2500);
      function listener(value: any) { if (!match(value)) return; clearTimeout(timer); socket.off(event, listener); resolve(value); }
      socket.on(event, listener);
    });
  }
  async function client() { const socket = connect(origin, { transports: ['websocket'], forceNew: true }); clients.push(socket); await receive(socket, 'connect'); return socket; }
  const ack = (socket: Socket, event: string, payload: any): Promise<any> => socket.timeout(2500).emitWithAck(event, payload);
  async function state(socket: Socket, roomCode: string) { return ack(socket, E.GET_STATE, { roomCode }); }
  let roomCode = '';
  try {
    const target = { lat: 12.3456789, lng: 98.7654321 };
    const boardData = { name: 'Synthetic simultaneous geography', rounds: [{ id: 'r', name: '', pointValues: [100, 200, 300, 400, 500], categories: [{ id: 'c', name: 'Synthetic', questions: [
      ...[1, 2, 3, 4].map(number => ({ id: 'geo-' + number, value: number * 100, kind: 'geo', geo: { target: number === 1 ? target : { lat: 0, lng: 0 } }, content: [{ id: 'clue', type: 'text', text: 'Place your point' }], answer: [{ id: 'answer', type: 'text', text: 'SECRET_GEOMETRY_ANSWER' }], hints: [[{ id: 'hint', type: 'text', text: 'Hint without a location' }]] })),
      { id: 'normal', value: 500, clue: 'Ordinary buzzer question', response: 'Ordinary response' },
    ] }] }] };
    const boardResponse = await fetch(origin + '/api/boards', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Host-Passcode': process.env.HOST_PASSCODE }, body: JSON.stringify(boardData) });
    assert.equal(boardResponse.status, 201); const board = await boardResponse.json();
    const host = await client(); let next = receive(host, E.HOST_CREATED);
    host.emit(E.HOST_CREATE, { boardId: board.id, passcode: process.env.HOST_PASSCODE }); roomCode = (await next).roomCode;
    const tv = await client(); next = receive(tv, E.GAME_STATE); tv.emit(E.BOARD_JOIN, { roomCode }); await next;
    const collecting: any[] = [];
    tv.on(E.GAME_STATE, value => { if (value.geo?.stage === 'collecting') collecting.push(value); });
    async function join(name: string) { const socket = await client(); const joined = receive(socket, E.PLAYER_JOINED); socket.emit(E.PLAYER_JOIN, { roomCode, name, color: '#ffffff' }); return { socket, ...await joined }; }
    const first = await join('First'), second = await join('Second'), third = await join('Third');
    for (const player of [first, second, third]) { assert.equal(player.rejoinToken.length, 43); assert.equal(player.player.rejoinToken, undefined); }
    const anonymous = await client();
    assert.equal((await ack(anonymous, E.GEO_SUBMIT, { questionId: 'geo-1', point: target })).ok, false);
    assert.equal((await ack(anonymous, E.GEO_GET_OWN, { questionId: 'geo-1' })).ok, false);
    assert.equal((await ack(first.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point: target })).ok, false, 'lobby cannot answer');
    host.emit(E.HOST_START, { roomCode }); await state(host, roomCode);
    async function open(id: string) { const opened = receive(host, E.GAME_STATE, value => value.activeQuestionId === id); host.emit(E.HOST_OPEN_QUESTION, { roomCode, questionId: id }); return opened; }
    async function dismiss() { const closed = receive(host, E.GAME_STATE, value => !value.activeQuestionId); host.emit(E.HOST_CLOSE_QUESTION, { roomCode }); return closed; }
    let current = await open('geo-1');
    assert.equal(current.geo.stage, 'collecting'); assert.equal(current.geo.target, null); assert.equal(current.activeQuestion.geo, undefined); assert.equal(current.activeQuestion.kind, 'geo');
    assert.deepEqual(current.geo.results, []); assert.equal(current.geo.contestants.length, 3);
    for (const point of [null, [], { lat: '1', lng: 2 }, { lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: NaN, lng: 0 }, { lat: 0, lng: Infinity }]) assert.equal((await ack(first.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point })).ok, false);
    assert.equal((await ack(first.socket, E.HOST_GEO_CLOSE, { roomCode, questionId: 'geo-1' })).ok, false);
    for (const event of [E.HOST_ENABLE_BUZZER, E.HOST_RESET_BUZZER, E.HOST_SHOW_RESPONSE]) host.emit(event, { roomCode });
    first.socket.emit(E.BUZZ); current = await state(host, roomCode);
    assert.equal(current.buzzerState, 'idle'); assert.equal(current.responseVisible, false); assert.deepEqual(current.buzzQueue, []);
    assert.equal((await ack(host, E.HOST_REVEAL_HINT, { roomCode, questionId: 'geo-1', expectedCount: 0 })).ok, true);
    const firstPoint = { lat: target.lat + 1, lng: target.lng };
    assert.equal((await ack(first.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point: firstPoint, playerId: second.player.id })).ok, true);
    assert.deepEqual((await ack(first.socket, E.GEO_GET_OWN, { questionId: 'geo-1' })).point, firstPoint);
    assert.equal((await ack(second.socket, E.GEO_GET_OWN, { questionId: 'geo-1', playerId: first.player.id })).point, null);
    assert.equal((await ack(first.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point: firstPoint })).alreadySubmitted, true);
    assert.equal((await ack(first.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point: target })).ok, false);
    assert.equal((await ack(second.socket, E.GEO_SUBMIT, { questionId: 'stale', point: target })).ok, false);
    const late = await join('Late');
    assert.equal((await ack(late.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point: target })).ok, false);
    assert.equal((await state(tv, roomCode)).geo.contestants.length, 3);
    const restored = await client();
    for (const rejoinToken of [undefined, 'x'.repeat(43), second.rejoinToken]) {
      next = receive(restored, 'error'); restored.emit(E.PLAYER_REJOIN, { roomCode, playerId: first.player.id, rejoinToken }); await next;
      assert.equal((await ack(restored, E.GEO_GET_OWN, { questionId: 'geo-1' })).ok, false);
    }
    first.socket.disconnect(); next = receive(restored, E.PLAYER_JOINED);
    restored.emit(E.PLAYER_REJOIN, { roomCode, playerId: first.player.id, rejoinToken: first.rejoinToken });
    assert.equal((await next).rejoinToken, first.rejoinToken);
    assert.deepEqual((await ack(restored, E.GEO_GET_OWN, { questionId: 'geo-1' })).point, firstPoint);
    const duplicateTab = await client(); next = receive(duplicateTab, E.PLAYER_JOINED);
    duplicateTab.emit(E.PLAYER_REJOIN, { roomCode, playerId: first.player.id, rejoinToken: first.rejoinToken }); await next;
    assert.equal((await ack(duplicateTab, E.GEO_SUBMIT, { questionId: 'geo-1', point: target })).ok, false, 'another tab cannot replace the final answer');
    assert.equal((await ack(second.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point: { lat: target.lat + 0.1, lng: target.lng } })).ok, true);
    assert.equal((await state(tv, roomCode)).geo.stage, 'collecting');
    assert.equal((await ack(third.socket, E.GEO_SUBMIT, { questionId: 'geo-1', point: { lat: target.lat + 2, lng: target.lng } })).ok, true);
    current = await state(tv, roomCode);
    assert.equal(current.geo.stage, 'revealed'); assert.deepEqual(current.geo.target, target);
    assert.deepEqual(current.geo.winnerIds, [second.player.id]); assert.equal(current.players.find((player: any) => player.id === second.player.id).score, 100);
    assert(Math.abs(current.geo.results[0].distanceMeters - 11119.508) < 0.1);
    assert.equal(current.activeQuestion.answer[0].text, 'SECRET_GEOMETRY_ANSWER');
    for (const snapshot of collecting) {
      const text = JSON.stringify(snapshot);
      assert.equal(snapshot.geo.target, null); assert.deepEqual(snapshot.geo.results, []); assert.equal(snapshot.activeQuestion.geo, undefined);
      assert(!text.includes(String(target.lat))); assert(!text.includes(String(target.lng))); assert(!text.includes('SECRET_GEOMETRY_ANSWER'));
      for (const player of [first, second, third, late]) assert(!text.includes(player.rejoinToken));
    }
    assert.equal((await ack(host, E.HOST_GEO_CLOSE, { roomCode, questionId: 'geo-1' })).alreadyRevealed, true);
    host.emit(E.HOST_SCORE, { roomCode, playerId: second.player.id, delta: 100, outcome: 'correct' });
    assert.equal((await state(host, roomCode)).players.find((player: any) => player.id === second.player.id).score, 100);
    host.emit(E.HOST_SET_SCORE, { roomCode, playerId: second.player.id, score: 777 }); await state(host, roomCode);
    await ack(host, E.HOST_GEO_CLOSE, { roomCode, questionId: 'geo-1' });
    const reloadHost = await client(); next = receive(reloadHost, E.GAME_STATE); reloadHost.emit(E.HOST_JOIN, { roomCode, passcode: process.env.HOST_PASSCODE });
    assert.equal((await next).players.find((player: any) => player.id === second.player.id).score, 777);
    await dismiss(); assert.equal(geoSecrets.has(roomCode), false);
    current = await open('geo-2'); assert.equal(current.geo.contestants.length, 4);
    for (const [socket, point] of [[restored, { lat: 0, lng: 0 }], [second.socket, { lat: 0.000004, lng: 0 }], [third.socket, { lat: 0.000011, lng: 0 }]] as const) assert.equal((await ack(socket, E.GEO_SUBMIT, { questionId: 'geo-2', point })).ok, true);
    assert.equal((await state(tv, roomCode)).geo.stage, 'collecting', 'late player participates in the next question');
    assert.equal((await ack(host, E.HOST_GEO_CLOSE, { roomCode, questionId: 'geo-2' })).ok, true);
    current = await state(tv, roomCode);
    assert.deepEqual(current.geo.winnerIds, [first.player.id, second.player.id], 'within one metre ties have stable roster order');
    assert.equal(current.geo.results.find((result: any) => result.playerId === late.player.id).distanceMeters, null);
    assert.equal(current.players.find((player: any) => player.id === first.player.id).score, 200);
    assert.equal(current.players.find((player: any) => player.id === second.player.id).score, 977);
    assert.equal(current.lastCorrectPlayerId, null);
    await dismiss(); await open('geo-3');
    await ack(restored, E.GEO_SUBMIT, { questionId: 'geo-3', point: { lat: 0, lng: 0 } });
    host.emit(E.HOST_REMOVE_PLAYER, { roomCode, playerId: first.player.id }); await state(host, roomCode);
    assert.equal((await ack(restored, E.GEO_SUBMIT, { questionId: 'geo-3', point: { lat: 0, lng: 0 } })).ok, false);
    await ack(second.socket, E.GEO_SUBMIT, { questionId: 'geo-3', point: { lat: 1, lng: 0 } });
    await ack(third.socket, E.GEO_SUBMIT, { questionId: 'geo-3', point: { lat: 0.1, lng: 0 } });
    host.emit(E.HOST_REMOVE_PLAYER, { roomCode, playerId: late.player.id }); current = await state(host, roomCode);
    assert.equal(current.geo.stage, 'revealed', 'removing the last missing participant finalizes');
    assert.deepEqual(current.geo.winnerIds, [third.player.id]);
    assert.equal(current.geo.results.find((result: any) => result.playerId === first.player.id).point, null);
    assert.equal(current.players.find((player: any) => player.id === third.player.id).score, 300);
    await dismiss(); await open('geo-4');
    host.emit(E.HOST_CLOSE_QUESTION, { roomCode }); current = await state(host, roomCode);
    assert.equal(current.activeQuestionId, 'geo-4', 'generic close reveals before dismissing');
    assert.equal(current.geo.stage, 'revealed'); assert.deepEqual(current.geo.winnerIds, []);
    assert(current.geo.results.every((result: any) => result.point === null && result.awardedPoints === 0));
    await dismiss(); current = await open('normal'); assert.equal(current.geo, null);
    host.emit(E.HOST_ENABLE_BUZZER, { roomCode }); await state(host, roomCode);
    next = receive(tv, E.BUZZ_WINNER); second.socket.emit(E.BUZZ); assert.equal((await next).playerId, second.player.id);
    host.emit(E.HOST_SCORE, { roomCode, playerId: second.player.id, delta: 500, outcome: 'correct' });
    assert.equal((await state(host, roomCode)).players.find((player: any) => player.id === second.player.id).score, 1477);
    await dismiss(); host.emit(E.HOST_END, { roomCode });
  } finally { clients.forEach(socket => socket.disconnect()); await new Promise<void>(resolve => io.close(() => resolve())); await rm(data, { recursive: true, force: true }); }
});