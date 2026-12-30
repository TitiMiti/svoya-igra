import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useRef } from 'react';
import { socket } from './socket';
import { useGameStore } from './store/gameStore';
import Dashboard from './pages/Dashboard';
import Editor from './pages/Editor';
import Host from './pages/Host';
import BoardView from './pages/BoardView';
import Buzzer from './pages/Buzzer';
import HostAccess from './components/shared/HostAccess';
import type { GameState, Player } from '@shared/types';
import { SOCKET_EVENTS } from '@shared/socketEvents';

export default function App() {
  const { setGameState, setConnected } = useGameStore();
  const mediaStage = useRef('');

  useEffect(() => {
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on(SOCKET_EVENTS.GAME_STATE, (state: GameState) => {
      const stage = JSON.stringify([state.roomCode, state.activeQuestionId, state.responseVisible, state.revealedHintCount, state.finalJeopardy?.stage, state.finalJeopardy?.revealedHintCount]);
      if (stage !== mediaStage.current) {
        document.querySelectorAll('audio,video').forEach(media => (media as HTMLMediaElement).pause());
        document.querySelectorAll<HTMLIFrameElement>('[data-content-blocks] iframe').forEach(frame => { frame.src = frame.src; });
        mediaStage.current = stage;
      }
      setGameState(state);
    });
    socket.on(SOCKET_EVENTS.PLAYER_JOINED, ({ player, state }: { player: Player; state: GameState }) => {
      useGameStore.getState().setMyPlayer(player);
      setGameState(state);
    });
    socket.connect();
    return () => { socket.disconnect(); };
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HostAccess><Dashboard /></HostAccess>} />
        <Route path="/editor/:boardId" element={<HostAccess><Editor /></HostAccess>} />
        <Route path="/host/:boardId" element={<HostAccess><Host /></HostAccess>} />
        <Route path="/board/:roomCode" element={<BoardView />} />
        <Route path="/buzz/:roomCode" element={<Buzzer />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
