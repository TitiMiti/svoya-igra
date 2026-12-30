import { useState } from 'react';
import type { GeoPublicState, Question } from '@shared/types';
import { SOCKET_EVENTS } from '@shared/socketEvents';
import { socket } from '../../socket';
import ContentBlocks from '../shared/ContentBlocks';
import GeoProgress from './GeoProgress';
import GeoResults from './GeoResults';

export default function GeoHostPanel({ question, geo, roomCode, responseVisible, onShowAnswer, onClose }: {
  question: Question; geo: GeoPublicState; roomCode: string; responseVisible: boolean;
  onShowAnswer: () => void; onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  function finish() {
    setPending(true); setError('');
    socket.timeout(7000).emit(SOCKET_EVENTS.HOST_GEO_CLOSE, { roomCode, questionId: geo.questionId }, (timeout: Error | null, result?: { ok: boolean; error?: string }) => {
      setPending(false);
      if (timeout || !result?.ok) setError(result?.error ?? 'Не удалось завершить сбор ответов. Повторите попытку.');
    });
  }
  return <div className="geo-host space-y-3">
    <h3 className="text-xl">Геовопрос · {question.value} очков</h3>
    <ContentBlocks blocks={question.content} playbackKey={question.id} />
    {geo.stage === 'collecting' ? <>
      <p className="text-sm">Каждый участник подтверждает одну точку. Ближайшие ответы получают полную стоимость без штрафов остальным.</p>
      <GeoProgress geo={geo} />
      <p className="text-sm">Все ответят — результат раскроется автоматически. Можно завершить раньше, в том числе если кто-то потерял связь.</p>
      <button className="btn-primary w-full" onClick={finish} disabled={pending}>{pending ? 'Завершаем…' : 'Завершить ответы и показать результат'}</button>
    </> : <>
      <GeoResults geo={geo} />
      <div className="retro-hint"><h4>Ответ</h4><ContentBlocks blocks={question.answer} playbackKey={question.id} /></div>
      {!responseVisible && <button className="btn-ghost w-full" onClick={onShowAnswer}>Показать ответ на табло</button>}
      <button className="btn-ghost w-full" onClick={onClose}>Закрыть вопрос</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}