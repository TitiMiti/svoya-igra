import { useState } from 'react';
import type { FinalJeopardyBoard } from '@shared/types';
import { contentHasValue } from '@shared/content';
import ContentBlockEditor from '../shared/ContentBlockEditor';
import HintEditor from '../shared/HintEditor';

export default function FinalJeopardyEditor({ finalJeopardy, onSave, onRemove, onClose }: {
  finalJeopardy?: FinalJeopardyBoard; onSave: (value: FinalJeopardyBoard) => void; onRemove: () => void; onClose: () => void;
}) {
  const [value, setValue] = useState<FinalJeopardyBoard>(finalJeopardy ?? { category: '', content: [], answer: [], hints: [], timerSeconds: 30 });
  return <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
    <div className="bg-gray-900 border-2 border-jeopardy-gold w-full max-w-2xl max-h-[90vh] overflow-y-auto min-w-0">
      <div className="flex items-center justify-between p-4 border-b border-black">
        <h2 className="text-xl">Финальный вопрос</h2><button aria-label="Закрыть финальный редактор" onClick={onClose}>✕</button>
      </div>
      <div className="p-4 space-y-5">
        <label className="block">Тема<input aria-label="Тема финала" className="input-field" value={value.category} onChange={event => setValue({ ...value, category: event.target.value })} /></label>
        <ContentBlockEditor label="Вопрос" blocks={value.content} onChange={content => setValue({ ...value, content })} />
        <ContentBlockEditor label="Ответ" blocks={value.answer} onChange={answer => setValue({ ...value, answer })} />
        <HintEditor hints={value.hints} onChange={hints => setValue({ ...value, hints })} />
        <label className="block">Время на ответ, секунды<input aria-label="Время на ответ, секунды" type="number" min="5" max="300" className="input-field w-32 block" value={value.timerSeconds ?? 30} onChange={event => setValue({ ...value, timerSeconds: Number(event.target.value) })} /></label>
      </div>
      <div className="flex flex-wrap gap-3 justify-between p-4 border-t border-black">
        {finalJeopardy && <button className="btn-danger" onClick={() => { onRemove(); onClose(); }}>Удалить финал</button>}
        <button className="btn-primary" disabled={!value.category.trim() || !contentHasValue(value.content)} onClick={() => { onSave(value); onClose(); }}>Сохранить финал</button>
      </div>
    </div>
  </div>;
}