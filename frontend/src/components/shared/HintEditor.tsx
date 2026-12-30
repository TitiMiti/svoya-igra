import { LIMITS } from '@shared/limits';

export default function HintEditor({ hints, onChange }: { hints: string[]; onChange: (hints: string[]) => void }) {
  function move(index: number, direction: -1 | 1) {
    const updated = [...hints];
    [updated[index], updated[index + direction]] = [updated[index + direction], updated[index]];
    onChange(updated);
  }
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm text-gray-400 mb-1">Подсказки по порядку (не меняют стоимость вопроса)</legend>
      {hints.map((hint, index) => (
        <div key={index} className="flex gap-2 items-start">
          <label className="flex-1">
            <span className="text-xs text-gray-400">Подсказка {index + 1}</span>
            <textarea className="input-field h-20" value={hint} maxLength={LIMITS.HINT_LENGTH_MAX} placeholder="Текст подсказки" onChange={event => onChange(hints.map((value, i) => i === index ? event.target.value : value))} />
          </label>
          <div className="flex gap-1 pt-5">
            <button type="button" className="btn-ghost px-2" aria-label={`Поднять подсказку ${index + 1}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
            <button type="button" className="btn-ghost px-2" aria-label={`Опустить подсказку ${index + 1}`} disabled={index === hints.length - 1} onClick={() => move(index, 1)}>↓</button>
            <button type="button" className="btn-danger px-2" aria-label={`Удалить подсказку ${index + 1}`} onClick={() => onChange(hints.filter((_, i) => i !== index))}>×</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn-ghost text-sm" disabled={hints.length >= LIMITS.HINT_COUNT_MAX} onClick={() => onChange([...hints, ''])}>+ Добавить подсказку</button>
    </fieldset>
  );
}