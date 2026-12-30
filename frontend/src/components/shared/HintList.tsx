import type { Content } from '@shared/types';
import { useEffect, useRef } from 'react';
import ContentBlocks from './ContentBlocks';

export default function HintList({ hints, playbackKey = '', autoScroll = false }: { hints: Content[]; playbackKey?: string | number; autoScroll?: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!autoScroll || !hints.length) return;
    const frame = requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: 'start', behavior: 'auto' }));
    return () => cancelAnimationFrame(frame);
  }, [hints.length, autoScroll]);
  if (!hints.length) return null;
  return <ol ref={list} aria-label="Раскрытые подсказки" aria-live="polite" className="w-full max-w-4xl mt-5 space-y-2 text-left">
    {hints.map((hint, index) => <li key={index} className="content-reveal-target retro-hint text-lg md:text-2xl">
      <div>Подсказка {index + 1}</div><ContentBlocks blocks={hint} playbackKey={playbackKey} />
    </li>)}
  </ol>;
}