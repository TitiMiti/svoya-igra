import { useState } from 'react';
import { getSoundSettings, setSoundSettings, soundsReady, unlockSounds } from '../../utils/sounds';

export default function BoardSoundControls() {
  const [settings, setSettings] = useState(getSoundSettings);
  const [ready, setReady] = useState(soundsReady);
  const [error, setError] = useState('');

  const enabled = ready && soundsReady() && !settings.muted;

  async function toggle() {
    if (!soundsReady()) {
      const unlocked = await unlockSounds();
      setReady(unlocked);
      if (unlocked) update({ muted: false });
      setError(unlocked ? '' : 'Звук недоступен. Попробуйте ещё раз.');
    } else update({ muted: enabled });
  }

  function update(next: Partial<typeof settings>) {
    setSoundSettings(next);
    setSettings(getSoundSettings());
  }

  return (
    <aside className="fixed top-2 right-2 z-[80] bg-black text-white border border-gray-500 p-2 text-sm" aria-label="Звуковые сигналы">
      <div className="flex items-center gap-2 flex-wrap">
        <button className="btn-ghost sound-toggle px-2" aria-label={enabled ? 'Выключить звук' : 'Включить звук'} title={enabled ? 'Выключить звук' : 'Включить звук'} aria-pressed={enabled} onClick={toggle} onFocus={() => setReady(soundsReady())}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="miter" shapeRendering="crispEdges" aria-hidden="true">
            <path d="M3 9h4l5-4v14l-5-4H3z" />
            {enabled ? <path d="M16 8h2v8h-2M20 5h2v14h-2" /> : <path d="M2 2l20 20" />}
          </svg>
        </button>
        <label className="flex items-center gap-1 text-xs">
          Громкость
          <input type="range" min="0" max="100" value={Math.round(settings.volume * 100)}
            aria-label="Громкость звуковых сигналов" className="w-20"
            onChange={event => update({ volume: Number(event.target.value) / 100 })} />
        </label>
      </div>
      {error && <p role="status">{error}</p>}
    </aside>
  );
}