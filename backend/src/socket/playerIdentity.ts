import { randomBytes, timingSafeEqual } from 'node:crypto';

// Rejoin credentials belong only to the joining device, never to Player or
// GameState (both are public). Public player IDs are not credentials.
const identities = new Map<string, Map<string, string>>();

export function issuePlayerIdentity(roomCode: string, playerId: string): string {
  let room = identities.get(roomCode);
  if (!room) { room = new Map(); identities.set(roomCode, room); }
  const token = randomBytes(32).toString('base64url');
  room.set(playerId, token);
  return token;
}

export function validPlayerIdentity(roomCode: string, playerId: unknown, token: unknown): token is string {
  if (typeof playerId !== 'string' || typeof token !== 'string' || token.length !== 43) return false;
  const expected = identities.get(roomCode)?.get(playerId);
  return !!expected && Buffer.byteLength(token) === Buffer.byteLength(expected) && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

export function removePlayerIdentity(roomCode: string, playerId: string) { identities.get(roomCode)?.delete(playerId); }
export function clearPlayerIdentities(roomCode: string) { identities.delete(roomCode); }