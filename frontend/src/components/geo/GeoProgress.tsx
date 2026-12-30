import type { GeoPublicState } from '@shared/types';

export default function GeoProgress({ geo }: { geo: GeoPublicState }) {
  const eligible = geo.contestants.filter(player => !player.withdrawn);
  const guessed = eligible.filter(player => player.hasGuessed).length;
  return <section className="geo-progress" aria-label="Прогресс геовопроса">
    <p className="text-xl" role="status">Ответили: {guessed} из {eligible.length}</p>
    <ul className="geo-contestants">
      {geo.contestants.map(player => <li key={player.playerId}>
        <span>{player.playerName}</span>
        <span>{player.withdrawn ? 'Выбыл' : player.hasGuessed ? '✓ Точка принята' : 'Выбирает точку'}</span>
      </li>)}
    </ul>
    {!geo.contestants.length && <p>Участников нет. Ведущий может завершить вопрос.</p>}
  </section>;
}