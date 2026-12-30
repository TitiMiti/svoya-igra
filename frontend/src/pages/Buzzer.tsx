import { useEffect, useRef, useState, type PointerEvent, type MouseEvent, type KeyboardEvent } from 'react';
import { useParams } from 'react-router-dom';
import { socket } from '../socket';
import { useGameStore } from '../store/gameStore';
import type { GameState, Player } from '@shared/types';
import { BUZZ_SOUNDS, DEFAULT_BUZZ_SOUND, type BuzzSoundId, type BuzzWinnerPayload } from '@shared/buzzSounds';
import { SOCKET_EVENTS } from '@shared/socketEvents';
import { LIMITS } from '@shared/limits';
import PlayerFinal from '../components/final/PlayerFinal';
import DDPlayerWager from '../components/dailydouble/DDPlayerWager';
import Leaderboard from '../components/shared/Leaderboard';
import { randomPlayerColor } from '../utils/colors';
import { formatMoney } from '../utils/format';
import { getSoundSettings, playBuzzIn, unlockSounds } from '../utils/sounds';
import GeoPlayer from '../components/geo/GeoPlayer';
import ContentBlocks from '../components/shared/ContentBlocks';
import HintList from '../components/shared/HintList';

type BuzzerPhase = 'join' | 'lobby' | 'waiting' | 'armed' | 'open' | 'winner' | 'too-late' | 'locked-out' | 'finished' | 'closed';

function rejoinKey(roomCode: string | undefined) {
  return `jeopardy:player:${roomCode ?? ''}`;
}

function rejoinTokenKey(roomCode: string | undefined) {
  return `jeopardy:player-token:${roomCode ?? ''}`;
}

function forgetPlayer(roomCode: string | undefined) {
  try { localStorage.removeItem(rejoinKey(roomCode)); localStorage.removeItem(rejoinTokenKey(roomCode)); } catch { /* Storage can be disabled. */ }
}

export default function Buzzer() {
  const { roomCode } = useParams<{ roomCode: string }>();
  const { gameState, setGameState, setMyPlayer } = useGameStore();
  const [phase, setPhase] = useState<BuzzerPhase>('join');
  const [name, setName] = useState('');
  const [buzzSoundId, setBuzzSoundId] = useState<BuzzSoundId>(DEFAULT_BUZZ_SOUND);
  const [previewStatus, setPreviewStatus] = useState('');
  const previewUntil = useRef(0);
  const [error, setError] = useState('');
  const [winnerName, setWinnerName] = useState('');
  const [myId, setMyId] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState('');
  const [editNameError, setEditNameError] = useState('');
  const rejoining = useRef(false);

  // Kept in sync with `phase`/`myId` state below so the socket-handler effect
  // can read the current values without needing them in its dependency
  // array — the handlers only use them inside closures, they don't need to
  // be redefined (and the socket listeners re-registered) every time phase
  // or myId changes.
  const phaseRef = useRef(phase);
  const myIdRef = useRef(myId);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { myIdRef.current = myId; }, [myId]);

  // Try to rejoin (e.g. after a phone screen sleeps and drops the socket).
  useEffect(() => {
    if (!roomCode) return;
    function tryRejoin() {
      if (!socket.connected) return;
      try {
        const savedId = localStorage.getItem(rejoinKey(roomCode));
        const rejoinToken = localStorage.getItem(rejoinTokenKey(roomCode));
        if (savedId && rejoinToken) {
          rejoining.current = true;
          socket.emit(SOCKET_EVENTS.PLAYER_REJOIN, { roomCode, playerId: savedId, rejoinToken });
        } else if (savedId) {
          forgetPlayer(roomCode);
          setError('Сохранённый вход устарел. Введите имя, чтобы войти заново.');
        }
      } catch { setError('Браузер не сохраняет вход. После обновления страницы потребуется войти заново.'); }
    }
    tryRejoin();
    socket.on('connect', tryRejoin);
    return () => { socket.off('connect', tryRejoin); };
  }, [roomCode]);

  useEffect(() => {
    socket.on(SOCKET_EVENTS.GAME_STATE, (state: GameState) => {
      setGameState(state);
      if (state.phase === 'finished') { setPhase('finished'); return; }
      const currentPhase = phaseRef.current;
      const transient = currentPhase === 'winner' || currentPhase === 'too-late' || currentPhase === 'locked-out';
      if (!state.finalJeopardy && currentPhase !== 'join' && currentPhase !== 'lobby' && currentPhase !== 'finished' && currentPhase !== 'closed' && !transient) {
        if (state.buzzerState === 'open') setPhase('open');
        else if (state.activeQuestionId) setPhase('armed');
        else setPhase('waiting');
      }
    });
    socket.on(SOCKET_EVENTS.PLAYER_JOINED, ({ player, state, rejoinToken }: { player: Player; state: GameState; rejoinToken: string }) => {
      rejoining.current = false;
      setError('');
      setMyId(player.id);
      myIdRef.current = player.id;
      setName(player.name);
      setBuzzSoundId(player.buzzSoundId);
      setMyPlayer(player);
      setGameState(state);
      setPhase(state.phase === 'finished' ? 'finished'
        : state.buzzerState === 'open' ? 'open'
        : state.activeQuestionId ? 'armed' : 'waiting');
      if (roomCode) {
        try {
          localStorage.setItem(rejoinKey(roomCode), player.id);
          localStorage.setItem(rejoinTokenKey(roomCode), rejoinToken);
        } catch { /* Joining works even if the browser cannot persist credentials. */ }
      }
    });
    socket.on(SOCKET_EVENTS.BUZZ_WINNER, ({ playerId, playerName }: BuzzWinnerPayload) => {
      if (playerId === myIdRef.current) {
        try { navigator.vibrate?.(60); } catch { /* Optional on supported phones. */ }
        setWinnerName(playerName);
        setPhase('winner');
      } else {
        setWinnerName(playerName);
        setPhase('too-late');
      }
      setTimeout(() => setPhase(prev => prev === 'winner' || prev === 'too-late' ? 'waiting' : prev), 5000);
    });
    socket.on(SOCKET_EVENTS.BUZZ_LOCKED_OUT, ({ until }: { until: number }) => {
      setPhase('locked-out');
      const delay = Math.max(0, until - Date.now());
      setTimeout(() => setPhase(prev => prev === 'locked-out' ? 'armed' : prev), delay);
    });
    socket.on(SOCKET_EVENTS.BUZZER_OPEN, () => setPhase('open'));
    socket.on(SOCKET_EVENTS.BUZZER_LOCKED, () => setPhase(prev => prev === 'winner' || prev === 'too-late' || prev === 'locked-out' ? prev : 'waiting'));
    socket.on(SOCKET_EVENTS.GAME_ENDED, () => setPhase('closed'));
    socket.on('error', ({ message }: { message: string }) => {
      if (rejoining.current) {
        rejoining.current = false;
        forgetPlayer(roomCode);
        setPhase('join');
        setMyId('');
        myIdRef.current = '';
        setError(`Не удалось восстановить вход: ${message}. Введите имя, чтобы войти заново.`);
      } else setError(message);
    });
    return () => {
      socket.off(SOCKET_EVENTS.GAME_STATE);
      socket.off(SOCKET_EVENTS.PLAYER_JOINED);
      socket.off(SOCKET_EVENTS.BUZZ_WINNER);
      socket.off(SOCKET_EVENTS.BUZZ_LOCKED_OUT);
      socket.off(SOCKET_EVENTS.BUZZER_OPEN);
      socket.off(SOCKET_EVENTS.BUZZER_LOCKED);
      socket.off(SOCKET_EVENTS.GAME_ENDED);
      socket.off('error');
    };
  }, [roomCode]);

  function joinGame() {
    if (!name.trim()) { setError('Введите имя'); return; }
    setError('');
    socket.emit(SOCKET_EVENTS.PLAYER_JOIN, { roomCode, name: name.trim(), color: randomPlayerColor(), buzzSoundId });
  }

  async function previewSound() {
    if (Date.now() < previewUntil.current) return;
    previewUntil.current = Date.now() + 300;
    if (!await unlockSounds()) {
      setPreviewStatus('Звук недоступен. Попробуйте ещё раз.');
      return;
    }
    const settings = getSoundSettings();
    if (settings.muted || settings.volume === 0) {
      setPreviewStatus('Звук отключён в настройках этого браузера.');
      return;
    }
    playBuzzIn(buzzSoundId);
    setPreviewStatus(`Сигнал: ${BUZZ_SOUNDS.find(sound => sound.id === buzzSoundId)?.label}`);
  }

  function buzz() {
    if (useGameStore.getState().gameState?.geo) return;
    if (phase !== 'open' && phase !== 'armed') return;
    socket.emit(SOCKET_EVENTS.BUZZ);
    if (phase === 'open') setPhase('waiting');
  }

  // Pointer presses fire immediately. Their subsequent compatibility click
  // must not send a second buzz; detail=0 retains keyboard/assistive clicks.
  function pointerBuzz(event: PointerEvent<HTMLButtonElement>) {
    if (event.isPrimary && event.button === 0) buzz();
  }

  function clickBuzz(event: MouseEvent<HTMLButtonElement>) {
    if (event.detail === 0) buzz();
  }

  function preventKeyRepeat(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  }

  function startEditName() {
    setEditNameValue(name);
    setEditNameError('');
    setEditingName(true);
  }

  function cancelEditName() {
    setEditingName(false);
    setEditNameError('');
  }

  function saveEditName() {
    const trimmed = editNameValue.trim();
    if (!trimmed) { setEditNameError('Введите имя'); return; }
    socket.emit(SOCKET_EVENTS.PLAYER_RENAME, { newName: trimmed }, (res: { ok: boolean; error?: string }) => {
      if (res.ok) {
        setName(trimmed);
        setEditingName(false);
        setEditNameError('');
      } else {
        setEditNameError(res.error ?? 'Не удалось изменить имя');
      }
    });
  }

  const myScore = gameState?.players.find(p => p.id === myId)?.score ?? 0;
  const isDDWagering = !!(gameState?.dailyDouble && gameState.dailyDouble.playerId === myId
    && gameState.dailyDouble.stage === 'wagering' && gameState.dailyDouble.hasDevice);

  return (
    <div className="retro-buzzer min-h-screen bg-jeopardy-dark flex flex-col items-center justify-center p-4 select-none">

      {/* Room code display */}
      <div className="text-gray-500 text-sm mb-6 text-center">
        Комната: <span className="text-jeopardy-gold font-bold tracking-widest">{roomCode}</span>
      </div>

      {/* JOIN phase */}
      {phase === 'join' && (
        <div className="w-full max-w-sm">
          <h1 className="text-4xl font-black text-jeopardy-gold text-center mb-8" style={{ textShadow: '2px 2px 0 #000' }}>
            СВОЯ ИГРА
          </h1>
          <input
            autoFocus
            className="input-field text-xl py-4 text-center mb-4"
            placeholder="Ваше имя"
            aria-label="Ваше имя"
            maxLength={LIMITS.PLAYER_NAME_MAX}
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && joinGame()}
          />
          <label htmlFor="buzz-sound" className="block text-sm text-gray-300 mb-2">Ваш звуковой сигнал</label>
          <div className="flex gap-2 mb-2">
            <select id="buzz-sound" className="input-field flex-1 min-w-0" value={buzzSoundId}
              onChange={event => { setBuzzSoundId(event.target.value as BuzzSoundId); setPreviewStatus(''); }}>
              {BUZZ_SOUNDS.map(sound => <option key={sound.id} value={sound.id}>{sound.label}</option>)}
            </select>
            <button type="button" className="btn-ghost" onClick={previewSound}>Прослушать</button>
          </div>
          <p className="text-gray-400 text-xs mb-3">При победе сигнал прозвучит на общем экране.</p>
          <p className="text-gray-300 text-xs mb-3" role="status">{previewStatus}</p>
          {error && <p className="text-red-400 text-center mb-3">{error}</p>}
          <button className="btn-primary w-full text-xl py-4" onClick={joinGame}>
            Войти в игру
          </button>
        </div>
      )}

      {/* Room closed by the host */}
      {phase === 'closed' && (
        <div className="text-center">
          <h2 className="text-3xl font-black text-jeopardy-gold mb-2">Комната закрыта</h2>
          <p className="text-gray-400">Ведущий завершил игру.</p>
        </div>
      )}

      {/* Game finished — leaderboard */}
      {phase === 'finished' && gameState && (
        <Leaderboard gameState={gameState} compact myId={myId} />
      )}

      {/* Final Jeopardy takes over once it starts */}
      {phase !== 'join' && phase !== 'finished' && phase !== 'closed' && gameState?.finalJeopardy && myId && (
        <PlayerFinal gameState={gameState} myId={myId} />
      )}

      {phase !== 'join' && phase !== 'finished' && phase !== 'closed' && !gameState?.finalJeopardy && gameState?.geo && myId && (
        <div className="geo-phone-question space-y-4">
          <h1 className="text-2xl">Геовопрос · {gameState.activeQuestion?.value ?? gameState.geo.awardedValue} очков</h1>
          {gameState.activeQuestion && <ContentBlocks blocks={gameState.activeQuestion.content} playbackKey={gameState.geo.questionId} />}
          <HintList hints={gameState.revealedHints ?? []} playbackKey={`${gameState.geo.questionId}:${gameState.revealedHintCount}`} />
          <GeoPlayer key={`${gameState.geo.questionId}:${myId}`} geo={gameState.geo} myId={myId} />
          {gameState.geo.stage === 'revealed' && gameState.responseVisible && gameState.activeQuestion && <section className="retro-hint">
            <h2 className="text-xl">Ответ</h2><ContentBlocks blocks={gameState.activeQuestion.answer} />
          </section>}
        </div>
      )}

      {/* Daily Double wager — only the assigned contestant sees this */}
      {phase !== 'join' && !gameState?.geo && !gameState?.finalJeopardy && isDDWagering && gameState?.dailyDouble && (
        <DDPlayerWager dailyDouble={gameState.dailyDouble} />
      )}

      {/* Inline name editor — lobby only, shown once regardless of sub-phase */}
      {phase !== 'join' && phase !== 'finished' && phase !== 'closed' && gameState?.phase === 'lobby' && myId && (
        <div className="mb-4 w-full max-w-xs">
          {editingName ? (
            <div className="flex flex-col gap-2">
              <input
                autoFocus
                className="input-field text-sm text-center"
                value={editNameValue}
                onChange={e => setEditNameValue(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') saveEditName(); if (e.key === 'Escape') cancelEditName(); }}
                maxLength={LIMITS.PLAYER_NAME_MAX}
              />
              {editNameError && <p className="text-red-400 text-xs text-center">{editNameError}</p>}
              <div className="flex gap-2 justify-center">
                <button className="btn-primary text-xs py-1 px-3" onClick={saveEditName}>Сохранить</button>
                <button className="btn-ghost text-xs py-1 px-3" onClick={cancelEditName}>Отмена</button>
              </div>
            </div>
          ) : (
            <button
              className="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2 mx-auto block"
              onClick={startEditName}
            >
              ✎ Изменить имя
            </button>
          )}
        </div>
      )}

      {/* WAITING phase */}
      {!gameState?.geo && !gameState?.finalJeopardy && !isDDWagering && phase === 'waiting' && (
        <div className="text-center">
          <p className="text-3xl font-black text-white mb-2">{name}</p>
          <p className="text-jeopardy-gold font-black text-2xl mb-8">
            {formatMoney(myScore)}
          </p>
          <div className="retro-buzzer-pad w-48 h-48 rounded-full bg-gray-800 border-8 border-gray-600 flex items-center justify-center mx-auto">
            <span className="text-gray-500 text-xl font-bold text-center px-4">Ожидание…</span>
          </div>
        </div>
      )}

      {/* ARMED phase — question is active but buzzer isn't open yet; pressing still reaches the server */}
      {!gameState?.geo && !gameState?.finalJeopardy && !isDDWagering && phase === 'armed' && (
        <div className="text-center">
          <p className="text-3xl font-black text-white mb-2">{name}</p>
          <p className="text-jeopardy-gold font-black text-2xl mb-8">
            {formatMoney(myScore)}
          </p>
          <button
            className="retro-buzzer-pad w-48 h-48 rounded-full bg-gray-800 border-8 border-gray-600 flex items-center justify-center mx-auto cursor-pointer"
            style={{ fontSize: '1.25rem', fontWeight: 900, color: '#6b7280', touchAction: 'manipulation' }}
            onPointerDown={pointerBuzz}
            onClick={clickBuzz}
            onKeyDown={preventKeyRepeat}
          >
            Ждите…
          </button>
          <p className="text-gray-500 font-bold mt-6">Приготовьтесь</p>
        </div>
      )}

      {/* LOCKED-OUT phase — pressed too early */}
      {!gameState?.geo && !gameState?.finalJeopardy && phase === 'locked-out' && (
        <div className="text-center flip-in">
          <div className="retro-buzzer-pad w-48 h-48 rounded-full bg-red-900 border-8 border-red-500 flex items-center justify-center mx-auto animate-pulse">
            <span className="text-red-300 text-2xl font-black">Рано!</span>
          </div>
        </div>
      )}

      {/* OPEN phase — buzzer ready */}
      {!gameState?.geo && !gameState?.finalJeopardy && !isDDWagering && phase === 'open' && (
        <div className="text-center">
          <p className="text-3xl font-black text-white mb-2">{name}</p>
          <p className="text-jeopardy-gold font-black text-2xl mb-8">
            {formatMoney(myScore)}
          </p>
          <button
            className="retro-buzzer-pad w-56 h-56 rounded-full border-8 border-jeopardy-gold bg-jeopardy-blue flex items-center justify-center mx-auto buzzer-active cursor-pointer"
            style={{ fontSize: '1.5rem', fontWeight: 900, color: '#FFD700', touchAction: 'manipulation' }}
            onPointerDown={pointerBuzz}
            onClick={clickBuzz}
            onKeyDown={preventKeyRepeat}
          >
            ОТВЕТИТЬ!
          </button>
          <p className="text-green-400 font-bold mt-6 animate-pulse">Можно нажимать!</p>
        </div>
      )}

      {/* WINNER phase */}
      {!gameState?.geo && !gameState?.finalJeopardy && phase === 'winner' && (
        <div className="text-center flip-in">
          <div className="text-6xl mb-4">⚡</div>
          <h2 className="text-4xl font-black text-jeopardy-gold mb-2" style={{ textShadow: '2px 2px 0 #000' }}>
            ВЫ ПЕРВЫЙ!
          </h2>
          <p className="text-white text-xl">{name}</p>
        </div>
      )}

      {/* TOO LATE phase */}
      {!gameState?.geo && !gameState?.finalJeopardy && phase === 'too-late' && (
        <div className="text-center flip-in">
          <div className="text-6xl mb-4">❌</div>
          <h2 className="text-3xl font-black text-red-400 mb-2">Вас опередили!</h2>
          <p className="text-gray-400">Первым нажал {winnerName}</p>
        </div>
      )}

      {/* Players list (compact) */}
      {!gameState?.finalJeopardy && gameState && gameState.players.length > 0 && phase !== 'join' && phase !== 'finished' && phase !== 'closed' && (
        <div className="mt-12 w-full max-w-sm">
          <h3 className="text-gray-500 text-xs uppercase tracking-widest mb-2 text-center">Счёт</h3>
          <div className="space-y-1">
            {[...gameState.players].sort((a, b) => b.score - a.score).map(p => (
              <div key={p.id} className="flex justify-between items-center px-3 py-1 rounded bg-gray-900">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full" style={{ background: p.color }} />
                  <span className={`text-sm ${p.id === myId ? 'text-white font-bold' : 'text-gray-400'}`}>{p.name}</span>
                </div>
                <span className="font-bold text-sm" style={{ color: p.score < 0 ? '#aa0000' : '#0000aa' }}>
                  {formatMoney(p.score)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
