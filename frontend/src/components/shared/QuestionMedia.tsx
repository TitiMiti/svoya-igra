import { useEffect, useRef, useState } from 'react';
import type { Question } from '@shared/types';
import { getYouTubeEmbedUrl } from '../../utils/media';

export default function QuestionMedia({ mediaType, mediaUrl, autoPlay = false }: Pick<Question, 'mediaType' | 'mediaUrl'> & { autoPlay?: boolean }) {
  const playback = useRef<HTMLMediaElement | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    const element = playback.current;
    return () => {
      if (!element) return;
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [mediaUrl, mediaType]);

  if (!mediaUrl) return null;
  const classes = 'max-h-64 max-w-2xl mb-4 rounded w-full mx-auto';
  return (
    <div className="w-full max-w-2xl mx-auto">
      {mediaType === 'image' && <img src={mediaUrl} alt="Иллюстрация к вопросу" className={`${classes} object-contain`} />}
      {mediaType === 'video' && <video key={mediaUrl} ref={node => { playback.current = node; }} src={mediaUrl} autoPlay={autoPlay} controls playsInline preload="metadata" onError={() => setFailed(true)} className={classes} />}
      {mediaType === 'audio' && <audio key={mediaUrl} ref={node => { playback.current = node; }} src={mediaUrl} autoPlay={autoPlay} controls preload="metadata" aria-label="Аудио к вопросу" onError={() => setFailed(true)} className="w-full mb-4" />}
      {mediaType === 'youtube' && <div className="mb-4 aspect-video"><iframe key={mediaUrl} title="Видео к вопросу" className="w-full h-full rounded" src={getYouTubeEmbedUrl(mediaUrl)} allow="autoplay; fullscreen" allowFullScreen /></div>}
      {failed && <p role="alert" className="text-red-300 text-sm mb-3">Браузер не смог воспроизвести файл. Попробуйте MP3, WAV или MP4.</p>}
    </div>
  );
}