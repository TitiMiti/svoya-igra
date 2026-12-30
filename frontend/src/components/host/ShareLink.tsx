import { useId, useRef, useState } from 'react';

export default function ShareLink({ label, url }: { label: string; url: string }) {
  const [status, setStatus] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(url);
      setStatus('Скопировано');
    } catch {
      input.current?.focus();
      input.current?.select();
      try {
        if (document.execCommand('copy')) { setStatus('Скопировано'); return; }
      } catch { /* Keep the complete URL selected for manual copy. */ }
      setStatus('Ссылка выделена — скопируйте её вручную.');
    }
  }
  return (
    <div className="bg-gray-800 rounded p-2">
      <div className="flex items-center gap-2">
      <div className="flex-1 min-w-0">
        <label htmlFor={id} className="text-xs text-gray-400">{label}</label>
        <input id={id} ref={input} value={url} readOnly onFocus={event => event.currentTarget.select()} className="block w-full min-w-0 text-xs text-gray-300 bg-transparent font-mono" />
      </div>
      <button type="button" className="text-xs btn-ghost py-1 px-2 flex-shrink-0" onClick={() => { void copy(); }} aria-label={`Копировать: ${label}`}>
        Копировать
      </button>
      </div>
      {status && <p role="status" className="text-xs mt-1">{status}</p>}
    </div>
  );
}
