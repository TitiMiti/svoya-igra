import type { Content } from '@shared/types';
import ContentBlocks from './ContentBlocks';

export default function HintList({ hints, playbackKey = '' }: { hints: Content[]; playbackKey?: string | number }) {
  if (!hints.length) return null;
  return <ol aria-label="Раскрытые подсказки" aria-live="polite" className="w-full max-w-4xl mt-5 space-y-2 text-left">
    {hints.map((hint, index) => <li key={index} className="retro-hint text-lg md:text-2xl">
      <div>Подсказка {index + 1}</div><ContentBlocks blocks={hint} playbackKey={playbackKey} />
    </li>)}
  </ol>;
}