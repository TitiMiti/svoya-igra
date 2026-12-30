import { useEffect, useRef, useState } from 'react';
import { AI_PACK_PROMPT } from '@shared/aiPackPrompt';

export default function AiPackPromptDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const firstButtonRef = useRef<HTMLButtonElement>(null);
  const lastButtonRef = useRef<HTMLButtonElement>(null);
  const [prompt, setPrompt] = useState(AI_PACK_PROMPT);
  const [status, setStatus] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current!;
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => { dialog.close(); previousFocus?.focus(); };
  }, []);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus('Промпт скопирован. Передайте его своей нейросети.');
    } catch {
      textRef.current?.focus();
      textRef.current?.select();
      setStatus('Не удалось скопировать автоматически. Текст выделен: нажмите Ctrl+C / ⌘C или выберите «Копировать» в меню телефона.');
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="retro-prompt-dialog"
      aria-labelledby="ai-prompt-title"
      aria-describedby="ai-prompt-instructions"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const boundary = event.shiftKey ? firstButtonRef.current : lastButtonRef.current;
        if (document.activeElement === boundary) {
          event.preventDefault();
          (event.shiftKey ? lastButtonRef.current : firstButtonRef.current)?.focus();
        }
      }}
    >
      <div className="retro-prompt-heading">
        <h2 id="ai-prompt-title">Промпт для нейросети</h2>
        <button ref={firstButtonRef} autoFocus className="btn-ghost" onClick={onClose} aria-label="Закрыть диалог">✕</button>
      </div>
      <p id="ai-prompt-instructions">Скопируйте промпт → передайте своей нейросети → сохраните её ответ в файл .json → выберите «Загрузить JSON».</p>
      <p className="retro-prompt-note">Настройки в квадратных скобках можно изменить прямо здесь. Перед игрой проверьте вопросы и ответы в редакторе.</p>
      <label htmlFor="ai-pack-prompt">Текст промпта</label>
      <textarea
        ref={textRef}
        id="ai-pack-prompt"
        className="input-field retro-prompt-text"
        value={prompt}
        spellCheck={false}
        onChange={event => { setPrompt(event.target.value); setStatus(''); }}
      />
      <p className="retro-prompt-status" role="status">{status}</p>
      <div className="retro-prompt-actions">
        <button className="btn-primary" onClick={copyPrompt}>Скопировать</button>
        <button ref={lastButtonRef} className="btn-ghost" onClick={onClose}>Закрыть</button>
      </div>
    </dialog>
  );
}