import { useEffect, useState, type ReactNode } from 'react';
import { getStoredPasscode, setStoredPasscode } from '../../lib/hostAuth';

export default function HostAccess({ children }: { children: ReactNode }) {
  const [allowed, setAllowed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  async function check(value: string) {
    setChecking(true);
    try {
      const response = await fetch('/api/host/access', { headers: { 'X-Host-Passcode': value } });
      if (response.ok) { setStoredPasscode(value); setAllowed(true); }
      else setError(value ? 'Код не подошёл. Попробуйте ещё раз.' : '');
    } catch { setError('Не удалось связаться с сервером.'); }
    setChecking(false);
  }
  useEffect(() => { void check(getStoredPasscode() ?? ''); }, []);
  if (allowed) return <>{children}</>;
  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-jeopardy-dark">
      <form className="retro-panel w-full max-w-md p-6 space-y-4" onSubmit={event => { event.preventDefault(); void check(code); }}>
        <h1 className="text-3xl font-bold">Своя игра</h1>
        <p>Вход ведущего</p>
        <label className="block">Код доступа
          <input className="input-field mt-2" type="password" autoComplete="current-password" value={code} onChange={event => setCode(event.target.value)} autoFocus required />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="btn-primary w-full" disabled={checking}>{checking ? 'Проверяем…' : 'Войти'}</button>
        <p className="text-sm">Игрокам код не нужен — откройте ссылку комнаты, которую даст ведущий.</p>
        <p className="text-sm text-gray-400">При локальном запуске путь к файлу host-access.txt с вашим кодом указан в терминале.</p>
      </form>
    </main>
  );
}