import { useEffect, useState } from 'react';
import { socket } from '../../socket';
import type { Board, GameState } from '@shared/types';
import { SOCKET_EVENTS } from '@shared/socketEvents';
import { useCountdown } from './useCountdown';
import ContentBlocks from '../shared/ContentBlocks';
import QuestionHints from '../host/QuestionHints';

interface HostState {
  wagers: Record<string, number>;
  answers: Record<string, string>;
  drafts: Record<string, string>;
}

export default function HostFinalPanel({ roomCode, gameState, board }: { roomCode: string; gameState: GameState; board: Board }) {
  const fj = gameState.finalJeopardy!;
  const [hostState, setHostState] = useState<HostState>({ wagers: {}, answers: {}, drafts: {} });
  const [overridePlayerId, setOverridePlayerId] = useState<string | null>(null);
  const [overrideWager, setOverrideWager] = useState('');
  const [overrideAnswer, setOverrideAnswer] = useState('');
  const remainingMs = useCountdown(fj.deadline, fj.serverNow, 'second');

  useEffect(() => {
    socket.on(SOCKET_EVENTS.FJ_HOST_STATE, (s: HostState) => setHostState(s));
    return () => { socket.off('fj:host-state'); };
  }, []);

  const currentContestantId = fj.contestants[fj.revealIndex]?.playerId ?? null;
  const currentContestant = fj.contestants.find(c => c.playerId === currentContestantId) ?? null;
  const isLast = fj.revealIndex >= fj.contestants.length - 1;

  function applyOverride(playerId: string) {
    const wager = overrideWager.trim() !== '' ? Number(overrideWager) : undefined;
    const answer = overrideAnswer.trim() !== '' ? overrideAnswer : undefined;
    socket.emit(SOCKET_EVENTS.HOST_FJ_SET_FOR_PLAYER, { roomCode, playerId, wager, answer });
    setOverridePlayerId(null);
    setOverrideWager('');
    setOverrideAnswer('');
  }

  return (
    <div className="space-y-3">
      <div className="text-jeopardy-gold font-black text-lg">Финал</div>
      <div className="text-xs text-gray-500 uppercase">{{ intro: 'Начало', wagering: 'Ставки', clue: 'Вопрос', answering: 'Ответы', locked: 'Время вышло', reveal: 'Проверка', response: 'Правильный ответ', final: 'Результаты' }[fj.stage]}</div>

      {board.finalJeopardy && (
        <div className="bg-green-950 border border-green-700 rounded p-3 text-sm text-green-300">
          <div className="text-xs text-gray-500 uppercase mb-1">Правильный ответ</div>
          <ContentBlocks blocks={board.finalJeopardy.answer} playbackKey={fj.stage} />
        </div>
      )}

      {board.finalJeopardy && ['clue', 'answering'].includes(fj.stage) && <QuestionHints isFinal roomCode={roomCode} questionId="final" hints={board.finalJeopardy.hints} revealedHintCount={fj.revealedHintCount} />}

      {fj.stage === 'answering' && remainingMs != null && (
        <div className="text-center text-3xl font-black text-jeopardy-gold tabular-nums">
          {Math.ceil(remainingMs / 1000)} с
        </div>
      )}

      {/* Contestant table */}
      <div className="space-y-1">
        {fj.contestants.map(c => {
          const wager = hostState.wagers[c.playerId];
          const answer = hostState.answers[c.playerId];
          const draft = hostState.drafts[c.playerId];
          const isCurrent = c.playerId === currentContestantId && fj.stage === 'reveal';
          return (
            <div key={c.playerId} className={`bg-gray-800 rounded p-2 text-xs ${isCurrent ? 'ring-2 ring-jeopardy-gold' : ''}`}>
              <div className="flex justify-between items-center">
                <span className="font-bold">{c.playerName}</span>
                <span className="text-gray-500">макс. {c.maxWager}</span>
              </div>
              <div className="text-gray-400 mt-1">
                Ставка: <span className="text-white">{wager !== undefined ? wager : '—'}</span>
              </div>
              <div className="text-gray-400 truncate">
                Ответ: <span className="text-white">{answer || (draft ? `(пишет) ${draft}` : '—')}</span>
              </div>
              {overridePlayerId === c.playerId ? (
                <div className="flex gap-1 mt-1">
                  <input className="input-field text-xs py-0.5 w-16" placeholder="Ставка" value={overrideWager} onChange={e => setOverrideWager(e.target.value)} />
                  <input className="input-field text-xs py-0.5 flex-1" placeholder="Ответ" value={overrideAnswer} onChange={e => setOverrideAnswer(e.target.value)} />
                  <button className="text-xs bg-jeopardy-gold text-jeopardy-dark px-2 rounded" onClick={() => applyOverride(c.playerId)}>ОК</button>
                </div>
              ) : (
                <button className="text-xs text-gray-500 hover:text-white mt-1" onClick={() => setOverridePlayerId(c.playerId)}>Изменить…</button>
              )}
            </div>
          );
        })}
      </div>

      {/* Stage-specific controls */}
      <div className="space-y-2 pt-2 border-t border-gray-700">
        {fj.stage === 'intro' && (
          <button className="w-full bg-jeopardy-gold text-jeopardy-dark font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_REVEAL_CATEGORY, { roomCode })}>
            Показать тему
          </button>
        )}

        {fj.stage === 'wagering' && (() => {
          const missing = fj.contestants.filter(c => !c.hasWagered);
          return (
            <button
              className={`w-full font-bold py-2 rounded ${missing.length ? 'bg-orange-600 hover:bg-orange-500 text-white' : 'bg-jeopardy-gold text-jeopardy-dark'}`}
              onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_REVEAL_CLUE, { roomCode, force: missing.length > 0 })}
            >
              {missing.length ? `Открыть вопрос · без ставки: ${missing.length}, по 0 очков` : 'Показать вопрос'}
            </button>
          );
        })()}

        {fj.stage === 'clue' && (
          <button className="w-full bg-green-600 hover:bg-green-500 text-white font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_START_TIMER, { roomCode })}>
            Запустить таймер
          </button>
        )}

        {fj.stage === 'locked' && (
          <button className="w-full bg-jeopardy-gold text-jeopardy-dark font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_BEGIN_REVEAL, { roomCode })}>
            Проверить ответы
          </button>
        )}

        {fj.stage === 'reveal' && currentContestant && (
          <div className="space-y-2">
            <div className="text-center text-sm text-gray-400">Ответ игрока: <span className="text-white font-bold">{currentContestant.playerName}</span></div>
            {fj.revealStep === 'name' && (
              <button className="w-full bg-gray-700 hover:bg-gray-600 text-white font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_REVEAL_STEP, { roomCode })}>
                Показать ставку
              </button>
            )}
            {fj.revealStep === 'wager' && (
              <button className="w-full bg-gray-700 hover:bg-gray-600 text-white font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_REVEAL_STEP, { roomCode })}>
                Показать ответ
              </button>
            )}
            {fj.revealStep === 'answer' && (
              <div className="flex gap-2">
                <button className="flex-1 bg-green-600 hover:bg-green-500 text-white font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_JUDGE, { roomCode, playerId: currentContestant.playerId, correct: true })}>
                  ✓ Верно
                </button>
                <button className="flex-1 bg-red-600 hover:bg-red-500 text-white font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_JUDGE, { roomCode, playerId: currentContestant.playerId, correct: false })}>
                  ✗ Неверно
                </button>
              </div>
            )}
            {fj.revealStep === 'judged' && (
              <div className="space-y-2">
                <button className="text-xs text-gray-500 hover:text-red-400 w-full" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_UNDO, { roomCode })}>↺ Отменить оценку</button>
                {!isLast ? (
                  <button className="w-full bg-jeopardy-gold text-jeopardy-dark font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_NEXT, { roomCode })}>
                    Следующий игрок
                  </button>
                ) : (
                  <button className="w-full bg-jeopardy-gold text-jeopardy-dark font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_SHOW_RESPONSE, { roomCode })}>
                    Показать правильный ответ
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {fj.stage === 'response' && (
          <button className="w-full bg-jeopardy-gold text-jeopardy-dark font-bold py-2 rounded" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_SCOREBOARD, { roomCode })}>
            Результаты игры
          </button>
        )}

        {fj.stage === 'final' && (
          <div className="flex gap-2">
            <button className="flex-1 btn-danger" onClick={() => socket.emit(SOCKET_EVENTS.HOST_FJ_EXIT, { roomCode })}>
              Вернуться к табло
            </button>
            <button
              className="flex-1 bg-jeopardy-gold text-jeopardy-dark font-bold py-2 rounded"
              onClick={() => { if (confirm('Завершить игру и показать результаты?')) socket.emit(SOCKET_EVENTS.HOST_END_GAME, { roomCode }); }}
            >
              Завершить игру
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
