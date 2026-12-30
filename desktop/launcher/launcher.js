const api = window.gameLauncher;
let initial = true;
const $ = id => document.getElementById(id);
const labels = { stopped: 'Игра остановлена.', starting: 'Запуск игры...', running: 'Игра работает.', stopping: 'Остановка игры...' };
function render(state) {
  if (state.closing) { $('status').textContent = 'Приложение закрывается. После закрытия начнётся удаление данных.'; return; }
  if (state.error) { $('error').textContent = state.error; return; }
  $('error').textContent = '';
  const selected = $('network').value;
  $('network').replaceChildren(new Option('Только этот компьютер', ''), ...state.networks.map(item => new Option(`${item.name} — ${item.address}`, item.address)));
  $('network').value = initial && state.networks.length === 1 ? state.networks[0].address : selected;
  initial = false;
  $('network').disabled = state.status !== 'stopped';
  $('start').disabled = state.status !== 'stopped';
  $('stop').disabled = state.status !== 'running';
  for (const id of ['open-host', 'open-tv', 'copy-lan', 'copy-code', 'show-code']) $(id).disabled = state.status !== 'running';
  $('clear-data').disabled = state.status !== 'stopped';
  $('remove-all-data').disabled = state.status !== 'stopped';
  $('status').textContent = labels[state.status];
  $('address').textContent = state.port ? `На этом компьютере: ${state.localOrigin}${state.lanOrigin ? ` · Для устройств: ${state.lanOrigin}` : ' · Доступ с телефонов выключен.'}` : '';
  $('data-info').textContent = `Сохранённых наборов: ${state.summary.boards}. Данные остаются после закрытия и обновления программы.`;
  $('version').textContent = `Версия ${state.version}. Без интернета работают локальные вопросы и медиа. Карты, YouTube и внешние ссылки требуют интернет.`;
}
for (const id of ['start', 'stop', 'open-host', 'open-tv', 'copy-lan', 'copy-code', 'show-code', 'data', 'clear-data', 'remove-all-data', 'notices']) {
  $(id).addEventListener('click', async () => {
    try {
      const payload = id === 'start' ? { address: $('network').value } : id === 'clear-data' ? { confirmation: $('confirmation').value } : id === 'remove-all-data' ? { confirmation: $('full-confirmation').value } : undefined;
      render(await api.invoke(id, payload));
      if (id === 'copy-code') $('status').textContent = 'Код скопирован. Вставьте его на странице ведущего. Через минуту буфер очистится, если вы не скопируете что-то ещё.';
      if (id === 'copy-lan') $('status').textContent = 'Адрес скопирован. Ссылки конкретной комнаты и табло находятся в панели ведущего.';
    } catch { $('error').textContent = 'Не удалось выполнить действие. Повторите попытку.'; }
  });
}
api.onState(render);
api.invoke('state').then(render).catch(() => { $('error').textContent = 'Не удалось получить состояние приложения.'; });