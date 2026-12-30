import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import type { Board, Category, Question, FinalJeopardyBoard, Round } from '@shared/types';
import { createId } from '../utils/id';
import FinalJeopardyEditor from '../components/final/FinalJeopardyEditor';
import { hostFetch } from '../lib/hostAuth';
import ContentBlockEditor from '../components/shared/ContentBlockEditor';
import HintEditor from '../components/shared/HintEditor';
import GeoPointPicker from '../components/geo/GeoPointPicker';
import { isGeoPoint } from '@shared/geo';

const API = '/api';

function newQuestion(value: number): Question {
  return { id: createId(), value, content: [], answer: [], hints: [] };
}
function newCategory(pointValues: number[]): Category {
  return { id: createId(), name: '', questions: pointValues.map(newQuestion) };
}
function newRound(categoryCount: number, pointValues: number[], name?: string): Round {
  return {
    id: createId(),
    name,
    categories: Array.from({ length: categoryCount }, () => newCategory(pointValues)),
    pointValues,
  };
}
function duplicateRound(round: Round, doubleValues: boolean): Round {
  const pointValues = doubleValues ? round.pointValues.map(v => v * 2) : [...round.pointValues];
  return {
    id: createId(),
    name: round.name,
    pointValues,
    categories: round.categories.map(cat => ({
      id: createId(),
      name: cat.name,
      questions: cat.questions.map((q, i) => ({ ...q, id: createId(), value: pointValues[i] ?? q.value })),
    })),
  };
}

export default function Editor() {
  const { boardId } = useParams<{ boardId: string }>();
  const navigate = useNavigate();
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState('');
  const [roundIdx, setRoundIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<{ catIdx: number; qIdx: number } | null>(null);
  const [editingFinal, setEditingFinal] = useState(false);

  useEffect(() => {
    hostFetch(`${API}/boards/${boardId}?host=1`)
      .then(r => {
        if (!r.ok) throw new Error('Не удалось открыть доску. Проверьте код ведущего и обновите страницу.');
        return r.json();
      })
      .then(setBoard)
      .catch(error => setLoadError(error instanceof Error ? error.message : 'Не удалось открыть доску.'));
  }, [boardId]);

  const save = useCallback(async (b: Board) => {
    const invalidGeo = b.rounds.some(r => r.categories.some(category => category.questions.some(question =>
      question.kind === 'geo' && (!isGeoPoint(question.geo?.target) || question.isDailyDouble))));
    if (invalidGeo) {
      alert('Для каждого геовопроса выберите правильную точку на карте или установите координаты. Геовопрос не может быть вопросом со ставкой.');
      return false;
    }
    setSaving(true);
    try {
      const response = await hostFetch(`${API}/boards/${b.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(b),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? 'Не удалось сохранить доску');
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      return true;
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Не удалось сохранить доску');
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  if (!board) return <div className="flex items-center justify-center h-screen text-gray-400">{loadError || 'Загрузка...'}</div>;

  const round = board.rounds[roundIdx] ?? board.rounds[0];

  function updateRound(fn: (r: Round) => Round) {
    const rounds = [...board!.rounds];
    rounds[roundIdx] = fn(rounds[roundIdx]);
    setBoard({ ...board!, rounds });
  }

  function addCategory() {
    updateRound(r => ({ ...r, categories: [...r.categories, newCategory(r.pointValues)] }));
  }

  function removeCategory(idx: number) {
    if (!confirm('Удалить эту тему?')) return;
    updateRound(r => ({ ...r, categories: r.categories.filter((_, i) => i !== idx) }));
  }

  function updateCategoryName(idx: number, name: string) {
    updateRound(r => {
      const cats = [...r.categories];
      cats[idx] = { ...cats[idx], name };
      return { ...r, categories: cats };
    });
  }

  function updateQuestion(catIdx: number, qIdx: number, updates: Partial<Question>) {
    updateRound(r => {
      const cats = [...r.categories];
      const qs = [...cats[catIdx].questions];
      qs[qIdx] = { ...qs[qIdx], ...updates };
      cats[catIdx] = { ...cats[catIdx], questions: qs };
      return { ...r, categories: cats };
    });
  }

  function updatePointValue(i: number, value: number) {
    updateRound(r => {
      const pv = [...r.pointValues];
      pv[i] = value;
      const cats = r.categories.map(cat => ({
        ...cat,
        questions: cat.questions.map((q, qi) => qi === i ? { ...q, value } : q),
      }));
      return { ...r, pointValues: pv, categories: cats };
    });
  }

  function addRow() {
    updateRound(r => {
      const newVal = (r.pointValues[r.pointValues.length - 1] ?? 0) + 200;
      const pv = [...r.pointValues, newVal];
      const cats = r.categories.map(cat => ({ ...cat, questions: [...cat.questions, newQuestion(newVal)] }));
      return { ...r, pointValues: pv, categories: cats };
    });
  }

  function renameRound(name: string) {
    updateRound(r => ({ ...r, name }));
  }

  function addRound() {
    const prev = board!.rounds[board!.rounds.length - 1];
    const pointValues = prev.pointValues.map(v => v * 2);
    const name = board!.rounds.length === 1 ? 'Второй раунд' : undefined;
    const rounds = [...board!.rounds, newRound(prev.categories.length, pointValues, name)];
    setBoard({ ...board!, rounds });
    setRoundIdx(rounds.length - 1);
  }

  function duplicateCurrentRound(doubleValues: boolean) {
    const rounds = [...board!.rounds];
    rounds.splice(roundIdx + 1, 0, duplicateRound(round, doubleValues));
    setBoard({ ...board!, rounds });
    setRoundIdx(roundIdx + 1);
  }

  function moveRound(dir: -1 | 1) {
    const target = roundIdx + dir;
    if (target < 0 || target >= board!.rounds.length) return;
    const rounds = [...board!.rounds];
    [rounds[roundIdx], rounds[target]] = [rounds[target], rounds[roundIdx]];
    setBoard({ ...board!, rounds });
    setRoundIdx(target);
  }

  function removeRound() {
    if (board!.rounds.length <= 1) return;
    if (!confirm('Удалить этот раунд? Восстановить его не получится.')) return;
    const rounds = board!.rounds.filter((_, i) => i !== roundIdx);
    setBoard({ ...board!, rounds });
    setRoundIdx(Math.max(0, roundIdx - 1));
  }

  function saveFinalJeopardy(fj: FinalJeopardyBoard) {
    const b = { ...board!, finalJeopardy: fj };
    setBoard(b);
    save(b);
  }

  function removeFinalJeopardy() {
    const b = { ...board!, finalJeopardy: undefined };
    setBoard(b);
    save(b);
  }

  const activeQ = editingQuestion != null
    ? round.categories[editingQuestion.catIdx]?.questions[editingQuestion.qIdx]
    : null;

  return (
    <div className="retro-editor min-h-screen bg-jeopardy-dark flex flex-col">
      {/* Top bar */}
      <div className="bg-gray-900 border-b border-gray-700 px-4 py-3 flex items-center gap-4">
        <button onClick={() => navigate('/')} className="text-gray-400 hover:text-white">← Назад</button>
        <input
          className="input-field max-w-sm text-lg font-bold"
          value={board.name}
          onChange={e => setBoard({ ...board, name: e.target.value })}
          placeholder="Название игры"
        />
        <div className="ml-auto flex gap-3 items-center">
          {saved && <span className="text-green-400 text-sm">✓ Сохранено</span>}
          <button
            className={`btn-ghost text-sm ${board.finalJeopardy ? 'bg-jeopardy-gold text-jeopardy-dark' : ''}`}
            onClick={() => setEditingFinal(true)}
          >
            Финал{board.finalJeopardy ? ' ✓' : ''}
          </button>
          <button className="btn-primary" onClick={() => save(board)} disabled={saving}>
            {saving ? 'Сохранение...' : 'Сохранить'}
          </button>
          <button className="btn-ghost" onClick={() => navigate(`/host/${board.id}`)}>▶ Вести игру</button>
        </div>
      </div>

      {/* Round tabs */}
      <div className="px-4 py-2 bg-gray-900 border-b border-gray-800 flex gap-2 items-center flex-wrap">
        {board.rounds.map((r, i) => (
          <button
            key={r.id}
            onClick={() => setRoundIdx(i)}
            className={`text-sm px-3 py-1 rounded font-bold transition-colors ${i === roundIdx ? 'bg-jeopardy-gold text-jeopardy-dark' : 'bg-gray-800 text-gray-400 hover:text-white'}`}
          >
            {r.name || `Раунд ${i + 1}`}
          </button>
        ))}
        <button className="text-sm text-gray-400 hover:text-white px-2" onClick={addRound}>+ Добавить раунд</button>
        <div className="ml-auto flex gap-2 items-center">
          <input
            className="w-40 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm text-white"
            placeholder="Название раунда"
            value={round.name ?? ''}
            onChange={e => renameRound(e.target.value)}
          />
          <button className="text-xs text-gray-400 hover:text-white px-2 py-1" onClick={() => moveRound(-1)} disabled={roundIdx === 0}>←</button>
          <button className="text-xs text-gray-400 hover:text-white px-2 py-1" onClick={() => moveRound(1)} disabled={roundIdx === board.rounds.length - 1}>→</button>
          <button className="text-xs text-gray-400 hover:text-white px-2 py-1" onClick={() => duplicateCurrentRound(false)}>Копировать</button>
          <button className="text-xs text-gray-400 hover:text-white px-2 py-1" onClick={() => duplicateCurrentRound(true)}>Копировать ×2</button>
          <button
            className="text-xs text-red-400 hover:text-red-200 px-2 py-1 disabled:opacity-30 disabled:cursor-not-allowed"
            onClick={removeRound}
            disabled={board.rounds.length <= 1}
          >Удалить раунд</button>
        </div>
      </div>

      {/* Point values row */}
      <div className="px-4 py-2 bg-gray-900 border-b border-gray-800 flex gap-2 items-center">
        <span className="text-gray-400 text-sm mr-2">Цены вопросов:</span>
        {round.pointValues.map((v, i) => (
          <input
            key={i}
            type="number"
            className="w-20 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-jeopardy-gold text-center text-sm"
            value={v}
            onChange={e => updatePointValue(i, Number(e.target.value))}
          />
        ))}
        <button className="text-sm text-gray-400 hover:text-white ml-2" onClick={addRow}>+ Добавить строку</button>
      </div>

      {/* Board grid */}
      <div className="flex-1 overflow-auto p-4">
        <div className="overflow-x-auto">
          <table className="border-collapse w-full" style={{ minWidth: `${Math.max(round.categories.length, 1) * 160}px` }}>
            <thead>
              <tr>
                {round.categories.map((cat, ci) => (
                  <th key={cat.id} className="p-1">
                    <div className="relative">
                      <input
                        className="w-full bg-jeopardy-blue border-4 border-black text-jeopardy-gold font-black text-center py-3 px-2 uppercase text-sm focus:outline-none focus:border-jeopardy-gold"
                        value={cat.name}
                        onChange={e => updateCategoryName(ci, e.target.value)}
                        placeholder="ТЕМА"
                      />
                      <button
                        className="absolute top-1 right-1 text-red-400 hover:text-red-200 text-xs"
                        onClick={() => removeCategory(ci)}
                      >✕</button>
                    </div>
                  </th>
                ))}
                <th className="p-1 w-12">
                  <button
                    className="w-full bg-gray-800 border-2 border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 py-3 px-2 text-2xl font-bold transition-colors"
                    onClick={addCategory}
                  >+</button>
                </th>
              </tr>
            </thead>
            <tbody>
              {round.pointValues.map((pv, qi) => (
                <tr key={qi}>
                  {round.categories.map((cat, ci) => {
                    const q = cat.questions[qi];
                    if (!q) return <td key={ci} />;
                    const hasContent = q.content.length || q.answer.length;
                    return (
                      <td key={cat.id} className="p-1">
                        <button
                          className={`w-full aspect-video flex flex-col items-center justify-center border-4 border-black font-black text-xl transition-all hover:brightness-125 relative
                            ${hasContent ? 'bg-jeopardy-blue text-jeopardy-gold' : 'bg-gray-800 border-dashed border-gray-600 text-gray-500'}`}
                          style={{ minHeight: 80 }}
                          onClick={() => setEditingQuestion({ catIdx: ci, qIdx: qi })}
                        >
                          <span>{pv}</span>
                          {q.isDailyDouble && (
                            <span className="absolute top-1 right-1 text-xs bg-yellow-500 text-black px-1 rounded">Ставка</span>
                          )}
                          {q.kind === 'geo' && <span className="absolute top-1 right-1 text-xs bg-yellow-500 text-black px-1">Карта</span>}
                          {q.content.some(block => block.type !== 'text') && (
                            <span className="absolute bottom-1 right-1 text-xs">
                              Медиа
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Question editor panel */}
      {editingQuestion && activeQ && (
        <QuestionEditor
          key={activeQ.id}
          question={activeQ}
          onChange={updates => updateQuestion(editingQuestion.catIdx, editingQuestion.qIdx, updates)}
          onClose={async () => { if (await save(board)) setEditingQuestion(null); }}
        />
      )}

      {editingFinal && (
        <FinalJeopardyEditor
          finalJeopardy={board.finalJeopardy}
          onSave={saveFinalJeopardy}
          onRemove={removeFinalJeopardy}
          onClose={() => setEditingFinal(false)}
        />
      )}
    </div>
  );
}

function QuestionEditor({
  question, onChange, onClose
}: {
  question: Question;
  onChange: (u: Partial<Question>) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-900 border-2 border-jeopardy-gold rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-4 border-b border-gray-700">
          <h2 className="text-xl font-bold text-jeopardy-gold">Вопрос · {question.value}</h2>
          <button className="text-gray-400 hover:text-white text-2xl" aria-label="Сохранить и закрыть" onClick={onClose}>✕</button>
        </div>

        <div className="p-4 space-y-4">
          <label className="block">Тип вопроса
            <select className="input-field mt-1" aria-label="Тип вопроса" value={question.kind ?? 'standard'} onChange={event => {
              if (event.target.value === 'geo') onChange({ kind: 'geo', isDailyDouble: false });
              else onChange({ kind: 'standard', geo: undefined });
            }}>
              <option value="standard">Обычный вопрос</option>
              <option value="geo">Геовопрос — ближайшая точка</option>
            </select>
          </label>
          {question.kind === 'geo' && <section className="retro-hint space-y-3" aria-label="Правильная точка геовопроса">
            <h3 className="text-xl">Правильная точка</h3>
            <p className="text-sm">Игроки одновременно выбирают место. Ближайшие ответы получают полную стоимость вопроса. Правильная точка скрыта до раскрытия результата.</p>
            <GeoPointPicker label="Правильная точка" value={question.geo?.target ?? null}
              onChange={target => onChange({ geo: target ? { target } : undefined })} />
            {!question.geo?.target && <p className="text-red-700" role="status">Перед сохранением выберите правильную точку.</p>}
          </section>}
          <ContentBlockEditor label="Вопрос" blocks={question.content} onChange={content => onChange({ content })} />
          <ContentBlockEditor label="Ответ" blocks={question.answer} onChange={answer => onChange({ answer })} />
          <HintEditor hints={question.hints} onChange={hints => onChange({ hints })} />

          {/* Daily Double */}
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-5 h-5 accent-yellow-400"
              checked={!!question.isDailyDouble}
              disabled={question.kind === 'geo'}
              onChange={e => onChange({ isDailyDouble: e.target.checked })}
            />
            <span className="text-yellow-400 font-bold">Вопрос со ставкой</span>
          </label>
          {question.kind === 'geo' && <p className="text-sm">Геовопрос доступен без ставки. Текст, медиа, ответ и подсказки работают как обычно.</p>}
        </div>
      </div>
    </div>
  );
}
