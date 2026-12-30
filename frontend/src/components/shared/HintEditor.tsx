import type { Content } from '@shared/types';
import { LIMITS } from '@shared/limits';
import ContentBlockEditor from './ContentBlockEditor';

export default function HintEditor({ hints, onChange }: { hints: Content[]; onChange: (hints: Content[]) => void }) {
  function move(index: number, offset: number) {
    const result = [...hints]; [result[index], result[index + offset]] = [result[index + offset], result[index]]; onChange(result);
  }
  return <fieldset className="space-y-4 min-w-0">
    <legend className="text-xl">Подсказки по порядку</legend>
    {hints.map((hint, index) => <div key={index} className="retro-hint space-y-3">
      <div className="flex gap-2 flex-wrap">
        <button type="button" className="btn-ghost px-2" aria-label={`Поднять подсказку ${index + 1}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
        <button type="button" className="btn-ghost px-2" aria-label={`Опустить подсказку ${index + 1}`} disabled={index === hints.length - 1} onClick={() => move(index, 1)}>↓</button>
        <button type="button" className="btn-danger text-sm" aria-label={`Удалить подсказку ${index + 1}`} onClick={() => onChange(hints.filter((_, i) => i !== index))}>Удалить подсказку</button>
      </div>
      <ContentBlockEditor key={`hint-${index}-${hint[0]?.id ?? 'empty'}`} label={`Подсказка ${index + 1}`} blocks={hint} onChange={blocks => onChange(hints.map((value, i) => i === index ? blocks : value))} />
    </div>)}
    <button type="button" className="btn-ghost text-sm" disabled={hints.length >= LIMITS.HINT_COUNT_MAX} onClick={() => onChange([...hints, []])}>+ Добавить подсказку</button>
    <p className="text-sm">Раскрываются ведущим по одной и не меняют стоимость вопроса.</p>
  </fieldset>;
}