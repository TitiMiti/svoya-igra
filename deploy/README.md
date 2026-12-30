# Личный стенд

Примеры рассчитаны на build-box. Перед установкой проверьте, что домен, порт и имя службы свободны. Копируйте собранные `backend/dist`, `backend/public`, production `backend/node_modules` и `backend/package.json` в `/var/lib/happy-agent/stands/svoya-igra/backend`.

В закрытом `.env` стенда (права 600) задайте `HOST=127.0.0.1`, `PORT=3520`, `NODE_ENV=production`, абсолютный `DATA_DIR` и случайный `HOST_PASSCODE`. Каталог data создайте заранее. Пример службы — `svoya-igra.service`, файл нового сайта — `svoya-igra.caddy`. Секрет в эти шаблоны не подставлять.

Установите службу в `~/.config/systemd/user/`, выполните `systemctl --user daemon-reload` и `systemctl --user enable --now svoya-igra`. Проверьте `/api/health` на loopback. После проверки нового Caddy-конфига примените его штатным reload Caddy. Существующие сайты и DNS не меняйте.

Логи: `journalctl --user -u svoya-igra`. Резервная копия — весь каталог `data`; активные комнаты находятся только в памяти. Для обновления сначала соберите и проверьте новую версию, затем замените build и перезапустите только эту службу с разрешения владельца.