/** A share origin never carries the host credential, room path or query. */
export function shareOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.hostname.startsWith('.') || url.hostname.includes('*') || ['0.0.0.0', '[::]'].includes(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

export function roomLinks(origin: string, roomCode: string) {
  const safe = shareOrigin(origin);
  if (!safe || !/^[A-Z0-9]{4,12}$/.test(roomCode)) throw new Error('Некорректный адрес или код комнаты.');
  return { board: `${safe}/board/${roomCode}`, buzz: `${safe}/buzz/${roomCode}` };
}