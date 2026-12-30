export default function HintList({ hints }: { hints: string[] }) {
  if (!hints.length) return null;
  return (
    <ol aria-label="Раскрытые подсказки" aria-live="polite" className="w-full max-w-4xl max-h-[28vh] overflow-y-auto mt-5 space-y-2 text-left">
      {hints.map((hint, index) => <li key={index} className="retro-hint bg-black/40 border border-jeopardy-gold/60 rounded px-4 py-2 text-white text-lg md:text-2xl whitespace-pre-wrap break-words"><span className="text-jeopardy-gold">Подсказка {index + 1}: </span>{hint}</li>)}
    </ol>
  );
}