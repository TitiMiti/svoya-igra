import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { hostFetch } from '../lib/hostAuth';
import AiPackPromptDialog from '../components/shared/AiPackPromptDialog';
const API = '/api';

type BoardSummary = { id: string; name: string; roundCount: number; hasFinal: boolean; createdAt: string; updatedAt: string };

export default function Dashboard() {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [showAiPrompt, setShowAiPrompt] = useState(false);
  const [importing, setImporting] = useState(false);
  const [packageError, setPackageError] = useState('');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  async function fetchBoards() {
    const res = await fetch(`${API}/boards`);
    const data = await res.json();
    setBoards(data);
    setLoading(false);
  }

  useEffect(() => { fetchBoards(); }, []);

  async function handleCreate() {
    if (!newName.trim()) return;
    const res = await hostFetch(`${API}/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    });
    const board = await res.json();
    setCreating(false);
    setNewName('');
    navigate(`/editor/${board.id}`);
  }

  async function handleDelete(id: string, name: string) {
    if (!confirm(`Удалить «${name}»? Восстановить пакет будет нельзя.`)) return;
    await hostFetch(`${API}/boards/${id}`, { method: 'DELETE' });
    setBoards(prev => prev.filter(b => b.id !== id));
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPackageError(''); setImporting(true);
    try {
      let res: Response;
      if (file.name.toLowerCase().endsWith('.zip')) {
        if (file.size > 200 * 1024 * 1024) throw new Error('ZIP слишком большой: максимум 200 МиБ.');
        const form = new FormData(); form.append('file', file);
        res = await hostFetch(`${API}/boards/import-zip`, { method: 'POST', body: form });
      } else if (file.name.toLowerCase().endsWith('.json')) {
        if (file.size > 10 * 1024 * 1024) throw new Error('JSON слишком большой: максимум 10 МиБ.');
        let data;
        try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
        catch { throw new Error('Не удалось прочитать JSON. Проверьте синтаксис файла.'); }
        res = await hostFetch(`${API}/boards`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...data, id: undefined, createdAt: undefined, updatedAt: undefined }),
        });
      } else throw new Error('Выберите пакет .zip или .json.');
      const board = await res.json();
      if (!res.ok) throw new Error(board.error || 'Не удалось загрузить пакет.');
      navigate(`/editor/${board.id}`);
    } catch (error) { setPackageError(error instanceof Error ? error.message : 'Не удалось загрузить пакет. Попробуйте ещё раз.'); }
    finally { setImporting(false); }
  }

  async function handleExport(id: string, name: string) {
    setPackageError('');
    try {
    const res = await hostFetch(`${API}/boards/${id}?host=1`);
    const board = await res.json();
    if (!res.ok) throw new Error(board.error || 'Не удалось скачать JSON.');
    const blob = new Blob([JSON.stringify(board, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.replace(/\s+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    } catch (error) { setPackageError(error instanceof Error ? error.message : 'Не удалось скачать JSON.'); }
  }

  async function handleZipExport(id: string, name: string) {
    setPackageError(''); setExportingId(id);
    try {
      const res = await hostFetch(`${API}/boards/${id}/export.zip`);
      if (!res.ok) {
        const data = await res.json(); throw new Error(data.error || 'Не удалось скачать ZIP.');
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a'); link.href = url;
      link.download = `${name.replace(/[\\/\s]+/g, '_') || 'game'}.zip`;
      link.click(); URL.revokeObjectURL(url);
    } catch (error) { setPackageError(error instanceof Error ? error.message : 'Не удалось скачать ZIP. Попробуйте ещё раз.'); }
    finally { setExportingId(null); }
  }

  return (
    <div className="retro-dashboard min-h-screen bg-jeopardy-dark p-6">
      {/* Header */}
      <div className="max-w-5xl mx-auto">
        <header className="retro-masthead">
          <h1 className="text-5xl font-black text-center mb-2 tracking-widest">СВОЯ ИГРА</h1>
          <p className="text-center">Выберите пакет вопросов</p>
        </header>

        {/* Actions row */}
        <div className="flex gap-3 mb-8 justify-center flex-wrap">
          <button className="btn-primary text-lg px-6 py-3" onClick={() => setCreating(true)}>
            + Новый пакет
          </button>
          <button className="btn-ghost text-lg px-6 py-3" disabled={importing} onClick={() => importRef.current?.click()}>
            {importing ? 'Загрузка пакета…' : 'Загрузить пакет'}
          </button>
          <button className="btn-ghost text-lg px-6 py-3" onClick={() => setShowAiPrompt(true)}>
            Промпт для нейросети
          </button>
          <input ref={importRef} type="file" accept=".json,.zip" className="hidden" disabled={importing} onChange={handleImport} />
        </div>
        <p className="text-center mb-4">ZIP с game.json и папкой media/ — до 200 МиБ. Можно загрузить и отдельный JSON.</p>
        {packageError && <p role="alert" className="bg-red-700 text-white p-3 mb-4">{packageError}</p>}

        {showAiPrompt && <AiPackPromptDialog onClose={() => setShowAiPrompt(false)} />}

        {/* Create modal */}
        {creating && (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
            <div className="bg-gray-900 border-2 border-jeopardy-gold rounded-xl p-8 w-96">
              <h2 className="text-2xl font-bold text-jeopardy-gold mb-4">Новый пакет</h2>
              <input
                autoFocus
                className="input-field mb-4"
                placeholder="Название пакета"
                aria-label="Название пакета"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleCreate(); if (e.key === 'Escape') setCreating(false); }}
              />
              <div className="flex gap-3">
                <button className="btn-primary flex-1" onClick={handleCreate}>Создать</button>
                <button className="btn-ghost flex-1" onClick={() => setCreating(false)}>Отмена</button>
              </div>
            </div>
          </div>
        )}

        {/* Board list */}
        {loading ? (
          <p className="text-center text-gray-400">Загрузка пакетов…</p>
        ) : boards.length === 0 ? (
          <div className="retro-empty text-center py-20">
            <p className="text-gray-400 text-xl mb-4">Пакетов пока нет</p>
            <p className="text-gray-500">Создайте свой пакет или загрузите готовый ZIP / JSON.</p>
          </div>
        ) : (
          <section aria-label="Пакеты вопросов">
          <div className="retro-section-label">Пакеты · {boards.length}</div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {boards.map(board => (
              <BoardCard
                key={board.id}
                board={board}
                onEdit={() => navigate(`/editor/${board.id}`)}
                onHost={() => navigate(`/host/${board.id}`)}
                onExport={() => handleExport(board.id, board.name)}
                onZipExport={() => handleZipExport(board.id, board.name)}
                exporting={exportingId === board.id}
                onDelete={() => handleDelete(board.id, board.name)}
              />
            ))}
          </div>
          </section>
        )}
        <footer className="retro-footer"><span>СВОЯ ИГРА</span><span>Ведущий запускает игру · игроки отвечают с телефона</span></footer>
      </div>
    </div>
  );
}

function BoardCard({
  board, onEdit, onHost, onExport, onZipExport, exporting, onDelete
}: {
  board: BoardSummary;
  onEdit: () => void;
  onHost: () => void;
  onExport: () => void;
  onZipExport: () => void;
  exporting: boolean;
  onDelete: () => void;
}) {
  const updated = new Date(board.updatedAt).toLocaleDateString('ru-RU');
  return (
    <div className="retro-board-card bg-gray-900 border-2 border-jeopardy-blue rounded-xl p-5 flex flex-col gap-3">
      <div>
        <h3 className="text-xl font-bold text-white truncate">{board.name}</h3>
        <p className="text-gray-400 text-sm">Изменён {updated}</p>
        <p className="text-gray-500 text-xs mt-1">Раундов: {board.roundCount}{board.hasFinal ? ' · Финал ✓' : ''}</p>
      </div>
      <div className="flex gap-2 flex-wrap">
        <button className="btn-primary text-sm py-1 px-3" onClick={onHost}>▶ Играть</button>
        <button className="btn-ghost text-sm py-1 px-3" onClick={onEdit}>Править</button>
        <button className="btn-ghost text-sm py-1 px-3" onClick={onExport}>↓ JSON</button>
        <button className="btn-ghost text-sm py-1 px-3" disabled={exporting} onClick={onZipExport}>{exporting ? 'Готовим ZIP…' : 'Скачать ZIP'}</button>
        <button className="btn-danger text-sm py-1 px-3" aria-label={`Удалить пакет «${board.name}»`} onClick={onDelete}>✕</button>
      </div>
    </div>
  );
}
