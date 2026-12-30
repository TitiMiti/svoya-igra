import { useState } from 'react';
import { getSoundSettings, setSoundSettings, soundsReady, unlockSounds } from '../../utils/sounds';

export default function BoardSoundControls() {
  const [settings, setSettings] = useState(getSoundSettings);
  const [ready, setReady] = useState(soundsReady);
  const [error, setError] = useState('');

  async function enable() {
    const enabled = await unlockSounds();
    setReady(enabled);
    setError(enabled ? '' : 'Звук недоступен. Попробуйте ещё раз.');
  }

  function update(next: Partial<typeof settings>) {
    setSoundSettings(next);
    setSettings(getSoundSettings());
  }

  return (
    <aside className="fixed top-2 right-2 z-[80] bg-black text-white border border-gray-500 p-2 text-sm" aria-label="Звуковые сигналы">
      <div className="flex items-center gap-2 flex-wrap">
        <button className="btn-ghost text-xs" onClick={enable} onFocus={() => setReady(soundsReady())}>
          {ready && soundsReady() ? 'Звук включён' : 'Включить звук'}
        </button>
        <button className="btn-ghost text-xs" aria-pressed={settings.muted} onClick={() => update({ muted: !settings.muted })}>
          {settings.muted ? 'Без звука' : 'Выключить звук'}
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