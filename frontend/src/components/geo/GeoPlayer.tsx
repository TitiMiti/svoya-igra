import { useEffect, useRef, useState } from 'react';
import type { GeoPoint, GeoPublicState } from '@shared/types';
import { SOCKET_EVENTS } from '@shared/socketEvents';
import { socket } from '../../socket';
import GeoPointPicker, { pointLabel } from './GeoPointPicker';
import GeoMap from './GeoMap';
import GeoProgress from './GeoProgress';
import GeoResults from './GeoResults';

interface OwnResponse { ok: boolean; error?: string; point: GeoPoint | null; submitted: boolean }

export default function GeoPlayer({ geo, myId }: { geo: GeoPublicState; myId: string }) {
  const [point, setPoint] = useState<GeoPoint | null>(null);
  const [ownPoint, setOwnPoint] = useState<GeoPoint | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [restored, setRestored] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const contestant = geo.contestants.find(player => player.playerId === myId);
  const locked = submitted || !!contestant?.hasGuessed;
  useEffect(() => () => { mounted.current = false; }, []);

  function recover() {
    setRestored(false);
    socket.timeout(7000).emit(SOCKET_EVENTS.GEO_GET_OWN, { questionId: geo.questionId }, (timeout: Error | null, result?: OwnResponse) => {
      if (!mounted.current) return;
      if (timeout || !result?.ok) {
        setError(result?.error ?? 'Не удалось восстановить ответ. Проверьте подключение и повторите.');
        return;
      }
      setOwnPoint(result.point);
      setSubmitted(result.submitted);
      if (result.submitted) setPoint(result.point);
      setRestored(true);
      setError('');
    });
  }

  // Another tab of this player can confirm an answer while this one is open.
  useEffect(() => {
    mounted.current = true;
    if (geo.stage !== 'collecting' || !contestant || contestant.withdrawn) return;
    recover();
    function disconnected() { setRestored(false); setPending(false); setError('Связь потеряна. Восстанавливаем вход и ваш ответ…'); }
    socket.on(SOCKET_EVENTS.PLAYER_JOINED, recover);
    socket.on('disconnect', disconnected);
    return () => {
      mounted.current = false;
      socket.off(SOCKET_EVENTS.PLAYER_JOINED, recover);
      socket.off('disconnect', disconnected);
    };
  }, [geo.questionId, geo.stage, myId, contestant?.withdrawn, contestant?.hasGuessed]);

  function submit() {
    if (!point || pending || locked || !restored || !socket.connected) return;
    setPending(true); setError('');
    socket.timeout(7000).emit(SOCKET_EVENTS.GEO_SUBMIT, { questionId: geo.questionId, point }, (timeout: Error | null, result?: { ok: boolean; error?: string }) => {
      if (!mounted.current) return;
      setPending(false);
      if (timeout || !result?.ok) {
        setError(result?.error ?? 'Подтверждение не получено. Проверяем, принят ли ответ…');
        recover();
        return;
      }
      setSubmitted(true); setOwnPoint(point);
    });
  }

  if (geo.stage === 'revealed') return <GeoResults geo={geo} />;
  if (!contestant || contestant.withdrawn) return <section className="space-y-3">
    <h2 className="text-2xl">Вы наблюдаете за геовопросом</h2>
    <p>{contestant?.withdrawn ? 'Вы выбыли из этого вопроса.' : 'Вы вошли после начала вопроса. Сможете отвечать со следующего.'}</p>
    <GeoProgress geo={geo} />
  </section>;
  return <section className="geo-player space-y-4" aria-label="Ваш ответ на геовопрос">
    <h2 className="text-2xl">Поставьте точку на карте</h2>
    {locked ? <>
      <p role="status">✓ Точка принята. Изменить ответ уже нельзя.</p>
      {ownPoint ? <>
        <GeoMap markers={[{ id: 'own', point: ownPoint, label: 'Ваш подтверждённый ответ', badge: '●' }]} label="Ваш подтверждённый ответ на карте" />
        <p>Ваш ответ: {pointLabel(ownPoint)}</p>
      </> : <p>Восстанавливаем вашу точку…</p>}
      <p>Ждём остальные ответы или завершение вопроса ведущим.</p>
    </> : restored ? <>
      <GeoPointPicker value={point} onChange={setPoint} disabled={pending} />
      <p>Подтвердите выбранную точку. После подтверждения изменить её нельзя.</p>
      <button type="button" className="btn-primary w-full" onClick={submit} disabled={!point || pending || !socket.connected}>
        {pending ? 'Подтверждаем…' : 'Подтвердить точку'}
      </button>
    </> : <p role="status">Проверяем ваш ответ…</p>}
    {error && <div role="alert"><p>{error}</p><button className="btn-ghost" disabled={!socket.connected} onClick={recover}>Восстановить мой ответ</button></div>}
    <GeoProgress geo={geo} />
  </section>;
}