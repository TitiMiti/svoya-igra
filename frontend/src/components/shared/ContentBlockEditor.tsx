import { useEffect, useRef, useState } from 'react';
import type { Content, ContentBlock } from '@shared/types';
import { createId } from '../../utils/id';
import { LIMITS } from '@shared/limits';
import { hostFetch } from '../../lib/hostAuth';
import { MEDIA_ACCEPT, prepareMediaUpload } from '../../utils/media';
import ContentBlocks from './ContentBlocks';

export default function ContentBlockEditor({ label, blocks, onChange }: { label: string; blocks: Content; onChange: (blocks: Content) => void }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(false);
  const latest = useRef(blocks); latest.current = blocks;
  const changed = useRef(onChange); changed.current = onChange;
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  function update(id: string, patch: Partial<ContentBlock>) { onChange(blocks.map(block => block.id === id ? { ...block, ...patch } as ContentBlock : block)); }
  function move(index: number, offset: number) {
    const result = [...blocks]; [result[index], result[index + offset]] = [result[index + offset], result[index]]; onChange(result);
  }
  async function upload(file: File) {
    setUploading(true); setError('');
    try {
      const form = new FormData(); form.append('file', prepareMediaUpload(file));
      const response = await hostFetch('/api/media/upload', { method: 'POST', body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Не удалось загрузить файл');
      if (!active.current) return;
      if (latest.current.length >= LIMITS.CONTENT_BLOCKS_MAX) throw new Error('В этом разделе уже слишком много блоков');
      changed.current([...latest.current, { id: createId(), type: result.mediaType, url: result.url }]);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Не удалось загрузить файл'); }
    finally { setUploading(false); }
  }
  return <fieldset className="block-editor space-y-3 min-w-0" aria-label={label}>
    <legend className="font-bold text-xl">{label}</legend>
    <div className="flex gap-2 flex-wrap">
      <button type="button" className="btn-ghost text-sm" disabled={blocks.length >= LIMITS.CONTENT_BLOCKS_MAX || uploading} onClick={() => onChange([...blocks, { id: createId(), type: 'text', text: '' }])}>+ Текст</button>
      <label className="btn-ghost text-sm">+ Текст из файла<input aria-label={`Загрузить текст: ${label}`} type="file" accept="text/plain,.txt" className="hidden" disabled={uploading || blocks.length >= LIMITS.CONTENT_BLOCKS_MAX} onChange={async event => {
        const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
        if (file.size > LIMITS.CONTENT_TEXT_MAX * 4) { setError('Текстовый файл слишком большой'); return; }
        const text = await file.text();
        if (text.length > LIMITS.CONTENT_TEXT_MAX) { setError('Текстовый файл слишком большой'); return; }
        if (active.current && latest.current.length < LIMITS.CONTENT_BLOCKS_MAX) changed.current([...latest.current, { id: createId(), type: 'text', text }]);
      }} /></label>
      <label className={`btn-ghost text-sm ${uploading ? 'opacity-50' : ''}`}>{uploading ? 'Загрузка…' : '+ Фото / видео / аудио'}
        <input aria-label={`Загрузить медиа: ${label}`} type="file" accept={MEDIA_ACCEPT} className="hidden" disabled={uploading || blocks.length >= LIMITS.CONTENT_BLOCKS_MAX} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = ''; }} />
      </label>
      <button type="button" className="btn-ghost text-sm" disabled={blocks.length >= LIMITS.CONTENT_BLOCKS_MAX || uploading} onClick={() => onChange([...blocks, { id: createId(), type: 'youtube', url: '' }])}>+ YouTube</button>
      <button type="button" className="btn-ghost text-sm" aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? 'Редактировать' : 'Предпросмотр'}</button>
    </div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {preview ? <div className="retro-hint"><ContentBlocks blocks={blocks} /></div> : <div className="space-y-3">
      {!blocks.length && <p className="text-sm">Добавьте текст или загрузите файл. Блоки можно сочетать и переставлять.</p>}
      {blocks.map((block, index) => <div key={block.id} className="content-block-editor border-2 border-black p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-sm">{index + 1}. {{ text: 'Текст', image: 'Изображение', video: 'Видео', audio: 'Аудио', youtube: 'YouTube' }[block.type]}</span>
          <div className="flex gap-1">
            <button type="button" className="btn-ghost px-2" aria-label={`Поднять блок ${index + 1}: ${label}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
            <button type="button" className="btn-ghost px-2" aria-label={`Опустить блок ${index + 1}: ${label}`} disabled={index === blocks.length - 1} onClick={() => move(index, 1)}>↓</button>
            <button type="button" className="btn-danger px-2" aria-label={`Удалить блок ${index + 1}: ${label}`} onClick={() => onChange(blocks.filter(item => item.id !== block.id))}>×</button>
          </div>
        </div>
        {block.type === 'text' ? <textarea aria-label={`Текст блока ${index + 1}: ${label}`} className="input-field min-h-24" value={block.text} maxLength={LIMITS.CONTENT_TEXT_MAX} onChange={event => update(block.id, { text: event.target.value })} />
          : <>
              {block.type === 'youtube' && <input aria-label={`Ссылка видео: ${label}`} className="input-field" placeholder="https://www.youtube.com/watch?v=..." value={block.url} onChange={event => update(block.id, { url: event.target.value })} />}
              <ContentBlocks blocks={[block]} />
              <input aria-label={`Подпись блока ${index + 1}: ${label}`} className="input-field" placeholder="Подпись — необязательно" value={block.caption ?? ''} maxLength={1000} onChange={event => update(block.id, { caption: event.target.value })} />
            </>}
      </div>)}
    </div>}
  </fieldset>;
}