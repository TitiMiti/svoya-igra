import { useMemo } from 'react';
import type { GeoPublicState } from '@shared/types';
import GeoMap, { type GeoMapMarker } from './GeoMap';
import { pointLabel } from './GeoPointPicker';

function distanceLabel(distance: number | null): string {
  if (distance === null) return '—';
  return distance < 1000
    ? `${distance.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} м`
    : `${(distance / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} км`;
}

export default function GeoResults({ geo }: { geo: GeoPublicState }) {
  const markers = useMemo(() => {
    const result: GeoMapMarker[] = geo.target ? [{ id: 'target', point: geo.target, label: 'Правильная точка', badge: 'Ц', kind: 'target' }] : [];
    geo.results.forEach((entry, index) => {
      if (!entry.point) return;
      const player = geo.contestants.find(contestant => contestant.playerId === entry.playerId);
      result.push({ id: entry.playerId, point: entry.point, label: `${player?.playerName ?? 'Игрок'}: ${distanceLabel(entry.distanceMeters)}`,
        badge: String(index + 1), kind: entry.winner ? 'winner' : 'guess' });
    });
    return result;
  }, [geo.target, geo.results, geo.contestants]);
  if (geo.stage !== 'revealed') return null;
  const winners = geo.contestants.filter(player => geo.winnerIds.includes(player.playerId));
  return <section className="geo-results space-y-3" aria-label="Результаты геовопроса">
    <h3 className="text-2xl">{winners.length ? `Ближе всех: ${winners.map(player => player.playerName).join(', ')}` : 'Нет принятых ответов'}</h3>
    <p>{winners.length ? `Каждому победителю начислено ${geo.awardedValue} очков.` : 'Очки не начислены.'} Остальным — без штрафа.</p>
    <GeoMap markers={markers} fitMarkers label="Результаты: правильная точка и ответы игроков" />
    {geo.target && <p><strong>Ц — правильная точка:</strong> {pointLabel(geo.target)}</p>}
    <div className="geo-results-scroll">
      <table className="geo-results-table">
        <caption>Расстояния до правильной точки</caption>
        <thead><tr><th scope="col">Игрок</th><th scope="col">Точка</th><th scope="col">Расстояние</th><th scope="col">Очки</th></tr></thead>
        <tbody>{geo.results.map((entry, index) => {
          const player = geo.contestants.find(contestant => contestant.playerId === entry.playerId);
          return <tr key={entry.playerId} className={entry.winner ? 'geo-result-winner' : ''}>
            <th scope="row">{entry.point ? `${index + 1}. ` : ''}{player?.playerName ?? 'Игрок'}{entry.winner ? ' — победитель' : ''}{player?.withdrawn ? ' (выбыл)' : ''}</th>
            <td>{entry.point ? pointLabel(entry.point) : 'Не ответил'}</td>
            <td>{distanceLabel(entry.distanceMeters)}</td>
            <td>{entry.awardedPoints > 0 ? '+' : ''}{entry.awardedPoints}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className="text-sm">Побеждают все, кто не дальше ближайшего ответа более чем на {geo.tieToleranceMeters} м.</p>
  </section>;
}