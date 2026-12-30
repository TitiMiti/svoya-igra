import { useState } from 'react';
import { socket } from '../../socket';
import { SOCKET_EVENTS } from '@shared/socketEvents';

export default function QuestionHints({ roomCode, questionId, hints, revealedHintCount }: { roomCode: string; questionId: string; hints: string[]; revealedHintCount: number }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  if (!hints.length) return null;
  function reveal() {
    setPending(true);
    setError('');
    socket.timeout(5000).emit(SOCKET_EVENTS.HOST_REVEAL_HINT, { roomCode, questionId, expectedCount: revealedHintCount }, (timeout: Error | null, result?: { ok: boolean; error?: string }) => {
      setPending(false);
      if (timeout || !result?.ok) setError(result?.error ?? 'Нет связи с сервером. Повторите попытку.');
    });
  }
  return (
    <div className="space-y-2 mt-4">
      <div className="text-sm text-gray-400">Подсказки: {revealedHintCount} / {hints.length}</div>
      <ol className="max-h-48 overflow-y-auto space-y-1">
        {hints.map((hint, index) => <li key={index} className={`retro-hint text-sm p-2 rounded ${index < revealedHintCount ? 'bg-green-950 text-green-300' : 'bg-gray-800 text-gray-300'}`}><span>{index < revealedHintCount ? '✓ ' : `${index + 1}. `}</span>{hint}</li>)}
      </ol>
      <button className="btn-ghost text-sm w-full" onClick={reveal} disabled={pending || revealedHintCount >= hints.length}>{pending ? 'Раскрываем...' : revealedHintCount >= hints.length ? 'Все подсказки раскрыты' : 'Показать следующую подсказку'}</button>
      {error && <p role="alert" className="text-red-300 text-xs">{error}</p>}
      <p className="text-xs text-gray-500">Стоимость вопроса не меняется.</p>
    </div>
  );
}