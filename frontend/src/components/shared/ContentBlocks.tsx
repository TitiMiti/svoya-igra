import { useEffect, useRef } from 'react';
import type { Content } from '@shared/types';
import QuestionMedia from './QuestionMedia';

// Every public/author surface renders exactly the same ordered content model.
export default function ContentBlocks({ blocks, playbackKey = '' }: { blocks: Content; playbackKey?: string | number }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = container.current;
    return () => { element?.querySelectorAll('audio,video').forEach(media => (media as HTMLMediaElement).pause()); };
  }, [playbackKey]);
  return <div ref={container} className="content-blocks space-y-3" data-content-blocks onPlayCapture={event => {
    document.querySelectorAll('audio,video').forEach(media => { if (media !== event.target) (media as HTMLMediaElement).pause(); });
  }}>
    {blocks.map(block => block.type === 'text'
      ? <div key={block.id} className="whitespace-pre-wrap break-words" data-block-type="text">{block.text}</div>
      : <figure key={block.id} data-block-type={block.type}>
          <QuestionMedia mediaType={block.type} mediaUrl={block.url} />
          {block.caption && <figcaption className="text-sm mt-1 whitespace-pre-wrap break-words">{block.caption}</figcaption>}
        </figure>)}
  </div>;
}