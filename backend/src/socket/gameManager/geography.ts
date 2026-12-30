import type { GeoPoint, GeoPublicState } from '../../types.js';
import { GEO_TIE_TOLERANCE_METERS, geoDistanceMeters, isGeoPoint } from '../../shared/geo.js';
import { sessions, questionSources, geoSecrets, refreshPublicQuestion } from './state.js';

type Reply = { ok: boolean; error?: string; alreadySubmitted?: boolean; alreadyRevealed?: boolean };

export function startGeoQuestion(roomCode: string): boolean {
  const session = sessions.get(roomCode);
  const source = questionSources.get(roomCode);
  if (!session || session.phase !== 'playing' || source?.id !== session.activeQuestionId || source.kind !== 'geo' || !isGeoPoint(source.geo?.target) || source.isDailyDouble) return false;
  geoSecrets.set(roomCode, { questionId: source.id, target: { lat: source.geo.target.lat, lng: source.geo.target.lng }, guesses: new Map() });
  session.geo = {
    questionId: source.id, stage: 'collecting', target: null, results: [], winnerIds: [],
    awardedValue: source.value, tieToleranceMeters: GEO_TIE_TOLERANCE_METERS,
    contestants: session.players.map(player => ({ playerId: player.id, playerName: player.name, color: player.color, hasGuessed: false, withdrawn: false })),
  };
  return true;
}

function currentRound(roomCode: string, questionId: unknown) {
  const session = sessions.get(roomCode);
  const secrets = geoSecrets.get(roomCode);
  if (!session || session.phase !== 'playing' || session.finalJeopardy || typeof questionId !== 'string' || session.activeQuestionId !== questionId || session.geo?.questionId !== questionId || secrets?.questionId !== questionId) return null;
  return { session, secrets, geo: session.geo };
}

function refreshWithdrawn(roomCode: string, geo: GeoPublicState) {
  const session = sessions.get(roomCode)!;
  for (const contestant of geo.contestants) if (!session.players.some(player => player.id === contestant.playerId)) contestant.withdrawn = true;
}

export function closeGeoQuestion(roomCode: string, questionId: unknown): Reply {
  const round = currentRound(roomCode, questionId);
  if (!round) return { ok: false, error: 'Геовопрос уже не активен' };
  const { session, secrets, geo } = round;
  if (geo.stage === 'revealed') return { ok: true, alreadyRevealed: true };
  refreshWithdrawn(roomCode, geo);
  const measured = geo.contestants.map((contestant, index) => {
    const point = !contestant.withdrawn ? secrets.guesses.get(contestant.playerId) ?? null : null;
    return { playerId: contestant.playerId, point: point ? { ...point } : null, distanceMeters: point ? geoDistanceMeters(secrets.target, point) : null, winner: false, awardedPoints: 0, index };
  });
  const minimum = Math.min(...measured.flatMap(result => result.distanceMeters === null ? [] : [result.distanceMeters]));
  // Set the stage before applying scores. Repeated closes and retried submits
  // see the finalized stage and cannot award twice or overwrite manual edits.
  geo.stage = 'revealed';
  for (const result of measured) {
    result.winner = result.distanceMeters !== null && result.distanceMeters <= minimum + GEO_TIE_TOLERANCE_METERS;
    if (!result.winner) continue;
    const player = session.players.find(player => player.id === result.playerId)!;
    result.awardedPoints = geo.awardedValue;
    player.score += geo.awardedValue;
    player.stats ??= { correct: 0, wrong: 0, buzzes: 0, earlyBuzzes: 0 };
    player.stats.correct += 1;
  }
  geo.winnerIds = measured.filter(result => result.winner).map(result => result.playerId);
  session.lastCorrectPlayerId = geo.winnerIds.length === 1 ? geo.winnerIds[0] : null;
  geo.results = measured.sort((a, b) => Number(b.winner) - Number(a.winner) || (a.winner && b.winner ? a.index - b.index : (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity)) || a.index - b.index)
    .map(({ index: _index, ...result }) => result);
  geo.target = { ...secrets.target };
  session.responseVisible = true;
  refreshPublicQuestion(session);
  return { ok: true };
}

export function completeGeoIfReady(roomCode: string): boolean {
  const session = sessions.get(roomCode);
  const geo = session?.geo;
  if (!geo || geo.stage !== 'collecting') return false;
  refreshWithdrawn(roomCode, geo);
  if (!geo.contestants.every(contestant => contestant.withdrawn || contestant.hasGuessed)) return false;
  return closeGeoQuestion(roomCode, geo.questionId).ok;
}

export function submitGeoGuess(roomCode: string, playerId: string, questionId: unknown, point: unknown): Reply {
  const round = currentRound(roomCode, questionId);
  if (!round) return { ok: false, error: 'Геовопрос уже не активен' };
  const { session, secrets, geo } = round;
  refreshWithdrawn(roomCode, geo);
  const contestant = geo.contestants.find(candidate => candidate.playerId === playerId);
  if (!contestant || contestant.withdrawn || !session.players.some(player => player.id === playerId)) return { ok: false, error: 'Вы не участвуете в этом геовопросе. Можно ответить на следующий' };
  if (!isGeoPoint(point)) return { ok: false, error: 'Укажите точку: широта от −90 до 90, долгота от −180 до 180' };
  const previous = secrets.guesses.get(playerId);
  if (previous) return previous.lat === point.lat && previous.lng === point.lng ? { ok: true, alreadySubmitted: true } : { ok: false, error: 'Точка уже подтверждена. Изменить ответ нельзя' };
  if (geo.stage !== 'collecting') return { ok: false, error: 'Приём ответов завершён' };
  secrets.guesses.set(playerId, { lat: point.lat, lng: point.lng });
  contestant.hasGuessed = true;
  completeGeoIfReady(roomCode);
  return { ok: true };
}

export function ownGeoGuess(roomCode: string, playerId: string, questionId: unknown): { ok: boolean; error?: string; point: GeoPoint | null; submitted: boolean } {
  const round = currentRound(roomCode, questionId);
  const player = round?.session.players.find(player => player.id === playerId);
  const contestant = round?.geo.contestants.find(candidate => candidate.playerId === playerId && !candidate.withdrawn);
  if (!round || !player || !contestant) return { ok: false, error: 'Вы не участвуете в этом геовопросе', point: null, submitted: false };
  const point = round.secrets.guesses.get(playerId);
  return { ok: true, point: point ? { ...point } : null, submitted: !!point };
}