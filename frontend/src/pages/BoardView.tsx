import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { socket } from '../socket';
import { useGameStore } from '../store/gameStore';
import type { Board, GameState, Question } from '@shared/types';
import { SOCKET_EVENTS } from '@shared/socketEvents';
import { playDailyDouble, playBuzzerReady, playBuzzIn, playQuestionOpen, playCorrect, playWrong } from '../utils/sounds';
import FinalBoardScreen from '../components/final/FinalBoardScreen';
import Leaderboard from '../components/shared/Leaderboard';
import { getRound, isRoundComplete } from '../utils/rounds';
import ContentBlocks from '../components/shared/ContentBlocks';
import HintList from '../components/shared/HintList';
import { formatMoney } from '../utils/format';
import type { BuzzWinnerPayload } from '@shared/buzzSounds';
import BoardSoundControls from '../components/shared/BoardSoundControls';
import GeoProgress from '../components/geo/GeoProgress';
import GeoResults from '../components/geo/GeoResults';

const API = '/api';

export default function BoardView() {
  return <><BoardSoundControls /><BoardContent /></>;
}

function BoardContent() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const { gameState, setGameState } = useGameStore();
  const [board, setBoard] = useState<Board | null>(null);
  const [showQuestion, setShowQuestion] = useState<Question | null>(null);
  const [buzzWinner, setBuzzWinner] = useState<{ playerName: string } | null>(null);
  const [roundSplash, setRoundSplash] = useState<{ index: number; name: string | null } | null>(null);
  const [roomClosed, setRoomClosed] = useState(false);
  const prevBuzzerState = useRef<string>('idle');
  const prevActiveId = useRef<string | null>(null);
  const answerPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!gameState?.responseVisible) return;
    const frame = requestAnimationFrame(() => answerPanel.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [gameState?.responseVisible, showQuestion?.id, showQuestion?.answer.length]);

  // Re-join the host:<roomCode> room after a socket reconnect (WiFi blip,
  // browser sleep, backend restart) so this board keeps receiving host-only state.
  useEffect(() => {
    if (!roomCode) return;
    function rejoin() { socket.emit(SOCKET_EVENTS.BOARD_JOIN, { roomCode }); }
    socket.on('connect', rejoin);
    return () => { socket.off('connect', rejoin); };
  }, [roomCode]);

  useEffect(() => {
    if (!roomCode) return;
    socket.emit(SOCKET_EVENTS.BOARD_JOIN, { roomCode });
    socket.on(SOCKET_EVENTS.GAME_STATE, (state: GameState) => {
      setGameState(state);
      if (!board && state.boardId) {
        fetch(`${API}/boards/${state.boardId}`).then(r => r.json()).then(setBoard);
      }
      // Play sound when buzzers first open
      if (state.buzzerState === 'open' && prevBuzzerState.current !== 'open') {
        playBuzzerReady();
      }
      prevBuzzerState.current = state.buzzerState;
    });
    socket.on(SOCKET_EVENTS.BUZZ_WINNER, ({ playerName, buzzSoundId }: BuzzWinnerPayload) => {
      setBuzzWinner({ playerName });
      playBuzzIn(buzzSoundId);
      setTimeout(() => setBuzzWinner(null), 1500);
    });
    socket.on(SOCKET_EVENTS.SCORE_RESULT, ({ correct }: { correct: boolean }) => {
      correct ? playCorrect() : playWrong();
    });
    socket.on(SOCKET_EVENTS.ROUND_CHANGED, ({ index, name }: { index: number; name: string | null }) => {
      setRoundSplash({ index, name });
      setTimeout(() => setRoundSplash(null), 3000);
    });
    socket.on(SOCKET_EVENTS.GAME_ENDED, () => setRoomClosed(true));
    socket.emit(SOCKET_EVENTS.GET_STATE, { roomCode });
    return () => {
      socket.off('game:state');
      socket.off('buzz:winner');
      socket.off('score:result');
      socket.off('round:changed');
      socket.off('game:ended');
    };
  }, [roomCode]);

  // Sync active question display + play DD sound
  useEffect(() => {
    if (!gameState || !board) return;
    setShowQuestion(gameState.activeQuestion ?? null);
    if (!gameState.activeQuestionId) { prevActiveId.current = null; return; }
    if (gameState.activeQuestionId === prevActiveId.current) return;
    prevActiveId.current = gameState.activeQuestionId;
    if (gameState.dailyDouble) playDailyDouble();
    else playQuestionOpen();
  }, [gameState, board]);

  if (roomClosed) {
    return (
      <div className="min-h-screen bg-jeopardy-dark flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-4xl font-black text-jeopardy-gold mb-4">Комната закрыта</h1>
          <p className="text-gray-400">Ведущий завершил игру.</p>
        </div>
      </div>
    );
  }

  if (!gameState || !board) {
    return (
      <div className="min-h-screen bg-jeopardy-dark flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-4xl font-black text-jeopardy-gold mb-4">Подключение…</h1>
          <p className="text-gray-400">Комната: {roomCode}</p>
        </div>
      </div>
    );
  }

  if (gameState.phase === 'finished') {
    return (
      <div className="min-h-screen bg-jeopardy-dark flex items-center justify-center py-12">
        <Leaderboard gameState={gameState} />
      </div>
    );
  }

  const answeredSet = new Set(gameState.answeredQuestions);
  const round = getRound(board, gameState);
  const roundComplete = isRoundComplete(board, gameState.answeredQuestions, gameState.currentRoundIndex);
  const isLastRound = gameState.currentRoundIndex >= board.rounds.length - 1;
  const isDDSplash = gameState.activeQuestionId && (
    !gameState.dailyDoubleRevealed || (gameState.dailyDouble != null && gameState.dailyDouble.stage !== 'ready')
  );

  return (
    <div className="retro-board min-h-screen bg-jeopardy-dark flex flex-col overflow-hidden">
      <header className="retro-board-title"><strong>СВОЯ ИГРА</strong><span>Раунд {gameState.currentRoundIndex + 1}{round.name ? ` · ${round.name}` : ''} · Комната {roomCode}</span></header>

      {/* Final Jeopardy takes over the whole screen once it starts */}
      {gameState.finalJeopardy && <FinalBoardScreen gameState={gameState} />}

      {/* Round splash — shown briefly when the host advances to a new round */}
      {roundSplash && !gameState.finalJeopardy && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center"
             style={{ background: '#0000aa' }}>
          <div className="text-jeopardy-gold font-black dd-reveal text-center"
               style={{ fontSize: 'clamp(36px, 9vw, 110px)', color: '#55ffff', letterSpacing: '0.06em' }}>
            {roundSplash.name ?? `Раунд ${roundSplash.index + 1}`}
          </div>
        </div>
      )}

      {/* End-of-round interstitial — shown when the round is done but it isn't the last one */}
      {!gameState.finalJeopardy && !roundSplash && roundComplete && !isLastRound && !gameState.activeQuestionId && (
        <div className="fixed inset-0 z-30 flex flex-col items-center justify-center bg-jeopardy-dark/95">
          <div className="text-jeopardy-gold font-black text-4xl mb-4" style={{ textShadow: '2px 2px 0 #000' }}>
            {round.name ? `«${round.name}» — раунд завершён` : 'Раунд завершён'}
          </div>
          <p className="text-gray-400 text-xl">Ждём следующий раунд…</p>
        </div>
      )}
      {/* Buzz winner overlay */}
      {buzzWinner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
          <div className="bg-jeopardy-blue border-8 border-jeopardy-gold rounded-2xl px-16 py-10 text-center flip-in">
            <div className="text-3xl text-white mb-2">ОТВЕЧАЕТ</div>
            <div className="text-6xl font-black text-jeopardy-gold" style={{ textShadow: '3px 3px 0 #000' }}>
              {buzzWinner.playerName}
            </div>
          </div>
        </div>
      )}

      {/* Daily Double splash — shown instead of clue until host reveals */}
      {isDDSplash && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center"
             style={{ background: '#0000aa' }}>
          <div className="text-jeopardy-gold font-black dd-reveal"
               style={{ fontSize: 'clamp(48px, 12vw, 140px)', color: '#55ffff', letterSpacing: '0.08em' }}>
            ВОПРОС
          </div>
          <div className="text-jeopardy-gold font-black dd-reveal"
               style={{ fontSize: 'clamp(48px, 12vw, 140px)', color: '#55ffff', letterSpacing: '0.08em' }}>
            СО СТАВКОЙ
          </div>
          <div className="mt-8 text-white text-xl font-bold opacity-60 animate-pulse">
            {showQuestion?.value} очков
          </div>
        </div>
      )}

      {/* Question overlay — shown after DD reveal or immediately for regular questions */}
      {showQuestion && !isDDSplash && !gameState.finalJeopardy && (
        <div className="retro-question fixed inset-0 z-40 flex flex-col items-center justify-center p-8 overflow-y-auto">
          <div className="text-jeopardy-gold font-black text-2xl mb-4 tracking-widest">
            {showQuestion.value} очков
            {showQuestion.isDailyDouble && (
              <span className="ml-4 bg-yellow-400 text-black px-3 py-1 text-xl">ВОПРОС СО СТАВКОЙ</span>
            )}
          </div>

          {/* Clue text */}
          <div className="text-white text-center text-3xl md:text-5xl font-black max-w-4xl leading-tight"
               style={{ textShadow: '2px 2px 0 #000' }}>
            <ContentBlocks blocks={showQuestion.content} playbackKey={`${showQuestion.id}:${gameState.revealedHintCount}:${gameState.responseVisible}`} />
          </div>

          <HintList autoScroll hints={gameState.revealedHints ?? []} playbackKey={`${showQuestion.id}:${gameState.revealedHintCount}:${gameState.responseVisible}`} />

          {gameState.geo && <div className="geo-question">
            <h2 className="text-2xl mb-3">Геовопрос — ближайшая точка</h2>
            {gameState.geo.stage === 'collecting' ? <>
              <p className="mb-3">Выберите и подтвердите точку на телефоне. Результат появится после всех ответов или по команде ведущего.</p>
              <GeoProgress geo={gameState.geo} />
            </> : <GeoResults geo={gameState.geo} />}
          </div>}

          {/* Answer — shown when host clicks "Show Answer" */}
          {gameState.responseVisible && (!gameState.geo || gameState.geo.stage === 'revealed') && (
            <div ref={answerPanel} className="content-reveal-target mt-8 fade-up bg-black/60 border-2 border-jeopardy-gold rounded-xl px-8 py-4 text-center max-w-3xl">
              <div className="text-gray-400 text-lg mb-1 uppercase tracking-widest">Ответ</div>
              <div className="text-jeopardy-gold font-black text-3xl md:text-4xl" style={{ textShadow: '2px 2px 0 #000' }}>
                <ContentBlocks blocks={showQuestion.answer} />
              </div>
            </div>
          )}

          {/* Buzzer state indicator */}
          {!gameState.geo && <div className="mt-6">
            {gameState.buzzerState === 'open' && (
              <div className="text-green-400 text-2xl font-bold">МОЖНО ОТВЕЧАТЬ</div>
            )}
            {gameState.buzzerState === 'locked' && gameState.buzzedPlayerName && (
              <div className="text-jeopardy-gold text-2xl font-bold">
                ⚡ {gameState.buzzedPlayerName}
              </div>
            )}
          </div>}

          {/* Buzz order panel */}
          {!gameState.geo && gameState?.buzzQueue && gameState.buzzQueue.length > 0 && (
            <div className="absolute bottom-4 right-4 bg-gray-900 bg-opacity-90 border border-gray-600 rounded-lg p-3 text-sm min-w-[160px]">
              <div className="text-xs text-gray-500 uppercase mb-2">Порядок нажатий</div>
              {gameState.buzzQueue.map((entry, i) => (
                <div
                  key={entry.playerId}
                  className={`flex items-center gap-2 py-0.5 ${
                    entry.attemptedAnswer ? 'text-gray-600 line-through' :
                    entry.playerId === gameState.buzzedPlayerId ? 'text-yellow-400 font-bold' :
                    'text-gray-300'
                  }`}
                >
                  <span className="text-gray-500 w-4 text-xs">{i + 1}.</span>
                  <span className="flex-1 text-xs">{entry.playerName}</span>
                  <span className="text-gray-500 text-xs tabular-nums">{entry.reactionMs} мс</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Board grid */}
      <div className="retro-grid flex-1 grid" style={{
        gridTemplateColumns: `repeat(${round.categories.length}, 1fr)`,
        gap: '4px',
        padding: '4px',
      }}>
        {/* Category headers */}
        {round.categories.map(cat => (
          <div
            key={cat.id}
            className="retro-category bg-jeopardy-blue border-4 border-black text-jeopardy-gold font-black text-center flex items-center justify-center p-2"
            style={{ minHeight: '80px', fontSize: 'clamp(10px, 1.5vw, 20px)', textTransform: 'uppercase', textShadow: '1px 1px 0 #000' }}
          >
            {cat.name || 'ТЕМА'}
          </div>
        ))}

        {/* Question cells */}
        {round.pointValues.map(pv => (
          round.categories.map(cat => {
            const q = cat.questions.find(q => q.value === pv);
            const isAnswered = q ? answeredSet.has(q.id) : false;
            return (
              <div
                key={`${cat.id}-${pv}`}
                className={`border-4 border-black flex items-center justify-center font-black text-center
                  ${isAnswered ? 'bg-jeopardy-dark text-gray-800' : 'bg-jeopardy-blue text-jeopardy-gold'}`}
                style={{ fontSize: 'clamp(18px, 3vw, 48px)', textShadow: isAnswered ? 'none' : '2px 2px 0 #000', minHeight: '60px' }}
              >
                {isAnswered ? '' : pv}
              </div>
            );
          })
        ))}
      </div>

      {/* Score bar */}
      <div className="retro-scorebar border-t-4 border-jeopardy-gold flex">
        {gameState.players.map(player => (
          <div
            key={player.id}
            className="flex-1 text-center py-2 border-r border-gray-700 last:border-0"
            style={{ borderBottomColor: player.color, borderBottomWidth: 4 }}
          >
            <div className="text-white font-bold text-sm truncate px-2">{player.name}</div>
            <div
              className={`retro-score font-black text-xl ${player.score < 0 ? 'retro-score-negative' : ''}`}
            >
              {formatMoney(player.score)}
            </div>
          </div>
        ))}
        {gameState.players.length === 0 && (
          <div className="flex-1 text-center py-2 text-gray-600 text-sm">Ждём игроков</div>
        )}
      </div>
    </div>
  );
}
