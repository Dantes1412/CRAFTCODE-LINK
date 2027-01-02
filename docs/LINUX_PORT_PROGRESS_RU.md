# Журнал Linux-порта CRAFTCODE LINK

Рабочая сессия: 30.12.2026 (ночь), машины `.40` (Windows, ведущий) и `.250`
(Omarchy 4.6.3, целевая). Ветка `feature/linux-port` от `main` b2dfefb, форк
`https://github.com/Dantes1412/CRAFTCODE-LINK`.

## 0. Сводка статуса

| Пункт | Статус | Где подтверждено |
| --- | --- | --- |
| Electron 45.2.3 запускается на .250 (Wayland/Hyprland) | **PASS** | окно `CRAFTCODE LINK` (class `craftcode-link`), скриншот, CDP |
| Создание профиля LINK на .250 (GNOME Keyring) | **PASS** | `link-direct-v1.bin`, профиль `SmokeLinux`, UI «Мой профиль» |
| Keystore-обёртка и тесты | **PASS** | `tests/keystore.test.cjs` 6/6, `node --check` |
| Дружба .40↔.250 по карточке CCF1 | **PASS** | `state: friend`, `status: online`, маршрут `lan` (после правила UFW 45864/udp) |
| Личный чат .250→.40 и .40→.250 | **PASS** | `chat-history`: `delivered`/`received` в обе стороны |
| Передача файлов .250→.40 и .40→.250 | **PASS** | файлы в `Downloads/CRAFTCODE LINK/DM-…`, SHA-256 совпал |
| Звонок-комната .40↔.250 | **PASS (сигналинг/комната)** | обе стороны «Комната · SmokeLinux», «На связи», 2/8 |
| Демонстрация экрана .250→.40 (PipeWire/портал) | **PASS** | Windows: `Экран · SmokeLinux В эфире 1920×1080 · 22,5 FPS · приём`, кадр декодирован |
| Демонстрация экрана .40→.250 | **PASS** | Linux: `Экран · WinSmoke В эфире`, `remoteVideo` 1920×1080, кадр декодирован |
| Голос/микрофон .250 | **NOT TESTED** | наличие микрофона на .250 не проверялось; звук в звонке не тестировался |
| Диагностический ZIP на обеих сторонах | **PASS** | 5 файлов, SHA256SUMS, `platform linux/win32`, redaction OK |
| `npm test` на Linux | **PASS, 0 падений** | 30.12.2026 (продолжение): tests 1281, pass 1266, fail 0, skip 15; см. §9–§10 |
| Сборка Linux-пакета `scripts/package-linux.cjs` | **PASS (собрано и запущено)** | standalone + AppDir + 4 Go-хелпера; см. §6, §10 |
| `makepkg`/AppImage | **PASS** | `makepkg` 0.9.2-3 + `pacman -U` + запуск; AppImage 123 МБ + запуск; см. §10 |
| MVP-2 (Remote Play: ввод/звук/оверлей) | **PASS частично** | звук: PipeWire monitor в обе стороны (метрики); ввод: uinput-хелпер и обёртка проверены на .250; оверлей Wayland отключён/задокументирован; см. §9–§10 |
| MVP-3 (игровая LAN/TUN) | **PASS (TUN/Go-хелперы)** | TUN + setcap + cleanup на .250; сквозной матч .40↔.250 не проверялся; см. §10 |
| AI-диагностика в LINK | **PASS** | кнопка + автотриггеры + аудит; реальный `opencode run` на .250; см. §9–§10 |

Документы, созданные в этой сессии:
- `docs/LINUX_PORT_PLAN_RU.md` — план этапов MVP-1…5, архитектура, риски.
- `docs/LINUX_PORT_PROGRESS_RU.md` — этот журнал.
- `docs/LINUX_PORT_AUDIT_RU.md` — аудит кода (архитектор, DeepSeek V4.1 Flash).
- `docs/LINUX_SECURITY_REVIEW_RU.md` — аудит безопасности/приватности (DeepSeek V4.1 Flash).
- `docs/LINUX_ACCEPTANCE_RU.md` — сценарии приёмки (UX, Hy4.1 flash).
- `docs/LINUX_TEST_PLAN_RU.md` — тест-план (QA, Hy4.1 flash).
- `docs/LINUX_RU.md` — руководство пользователя Linux (DevOps, Hy4.1 flash; обновлено фактами .250).
- `scripts/package-linux.cjs`, `packaging/linux/{PKGBUILD,craftcode-link.desktop,README.md}`.

## 1. Изменения кода в ветке

| Файл | Что сделано | Зачем |
| --- | --- | --- |
| `src/main.cjs` | На Linux до `app.whenReady()`: `app.commandLine.appendSwitch('password-store', 'gnome-libsecret' \| 'kwallet6')`, если пользователь не задал свой `--password-store`. Создан `storage()` (keystore) и передан в `AccountProfile`, `ProfileStore` (в т.ч. win32-ветка), `directIPC`. В `sources()` кэшируются `DesktopCapturerSource`; в `setDisplayMediaRequestHandler` на Linux используется кэш вместо повторного `getSources`; кэш очищается в `clearCapture()`/новом `sources()`. | P0: Chromium на Hyprland выбирал `basic_text` → отказ профиля/чатов/групп. P0: Wayland-портал открывал второй picker и выдавал новый id → `AbortError` при показе экрана. |
| `src/direct/ipc.cjs` | `directIPC({..., storage})` → `new ProfileStore(..., storage \|\| safeStorage)`. | Передать Linux-keystore в DirectService. |
| `src/keystore.cjs` (новый) | Фасад `safeStorage`: `isEncryptionAvailable`, `getSelectedStorageBackend`, `encryptString`, `decryptString`, `describe`. `basic_text` отклоняется; на Linux fallback — `keystore-v1.key` (32 байта, `0600`, AES-256-GCM, AAD `CRAFTCODE LINK keystore v1`, magic `CCLK1`, IV 12, tag 16). Симлинк/битый ключ отклоняются; локальные блобы читаются при любом бэкенде. | Безопасный Linux-fallback без тихого `basic_text`; совместимость при появлении keyring. |
| `tests/keystore.test.cjs` (новый) | 6 unit-тестов (OS backend, basic_text→local, миграция, tamper, symlink, win32 без fallback). | Покрытие нового кода. |
| `scripts/playtest-allowlist.json` | Добавлен `keystore.cjs` в `src`. | Иначе `tests/playtest-package.test.cjs` падал из-за нового файла в `src/` (allowlist Windows Playtest). |
| `scripts/package-linux.cjs` (новый) | Упаковщик Linux (standalone/AppDir), launcher, `.desktop`, иконка. Убран автоматический `--no-sandbox` (P0 из security review): sandbox не отключается неявно. | Упаковка MVP-1. |
| `packaging/linux/*` (новые) | `PKGBUILD`, `craftcode-link.desktop`, `README.md`. | Arch/Omarchy пакет и AppDir. |
| `docs/LINUX*.md` | Документация порта (см. список выше). | Требование ТЗ. |

Windows-путь в `main.cjs`/`direct/ipc.cjs` сохранён: на win32 `keystore`
делегирует `safeStorage` без локального fallback, захват экрана идёт прежним
кодом. `scripts/check.cjs` и синтаксис проверены (589 JS-файлов).

## 2. Изменения на .250 (системные и пользовательские)

1. **Node/npm:** `mise use -g node@26` → node 26.15.1, npm 11.21.3; `/usr/bin/node` v26.13.1 остался.
2. **npm-зависимости:** `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm ci` поставил 78 пакетов, но `node_modules/electron/dist` не появился (`node install.js` → `TypeError: fetch failed`). Вручную скачан `electron-v45.2.3-linux-x64.zip` (118.3 MiB) через `https://gh-proxy.com/https://github.com/electron/electron/releases/download/v45.2.3/electron-v45.2.3-linux-x64.zip` в `~/.cache/craftlink-electron/`; SHA-256 `a87fe741f6d121285117e574da6c9a2e65210d410123bbc04713b099add0263b` совпал с `SHASUMS256.txt`; распакован в `node_modules/electron/dist`, `path.txt` = `electron`.
3. **sudo-пакеты:** `sudo -n pacman -S --needed --noconfirm wtype` (уже был установлен) и `ydotool` 1.0.4-3 (для GUI-автоматизации ввода; `pacman` также перезагрузил правила udev). Ничего другого системно не ставилось; `pacman -Syu` не запускался.
4. **`ydotoold`:** временный systemd-unit `ydotoold.service` (`/usr/bin/ydotoold -p /run/ydotool.sock -P 0666`) — использовался для кликов в портале; **остановлен в конце сессии** (`systemctl stop ydotoold`), в конфигах не прописан.
5. **`~/.config/hypr/xdph.conf`:** бэкап `~/.config/hypr/xdph.conf.bak-craftlink`; убран `custom_picker_binary = hyprland-preview-share-picker` (падал с panic `UninitializedField("physical_width")` при `physicalWidth: 0`). Оставлено `allow_token_by_default = true`. Перезапущены `xdg-desktop-portal-hyprland.service` и `xdg-desktop-portal.service`. Встроенный `/usr/bin/hyprland-share-picker` работает.
6. **UFW (только с IP 192.168.0.40):**
   - `45864/udp` — LAN discovery (multicast `239.255.42.97:45864`), без него дружба не поднималась;
   - `45832:45863/udp` — медиа WebRTC;
   - `45831/tcp` — классическая комната LINK;
   - `45994/tcp` — тестовый порт комнаты (smoke).
   Правила узкие, при необходимости удаляются `sudo ufw delete ...`. Firewall/SSH не отключались.
7. **Тестовые данные:** профили `~/.config/CRAFTCODE LINK/profiles/smoke*`, `link-direct-v1.bin`, диагностические отчёты, файлы в `~/Downloads/CRAFTCODE LINK/`; в `~/.cache/craftlink-electron/` — zip Electron. Временные скрипты в `/tmp` (`cdp.mjs`, `picker_share.py`).
8. **Windows .40:** создана отдельная рабочая копия `E:\projects\craftcode-link-linux\run-win` (файлы `repo-src` без `.git` + `node_modules`, скопированные из существующего проекта; исходный `E:\Voice and mesdg\...` не изменялся). Профиль `win-smoke` в `%APPDATA%\CRAFTCODE LINK\profiles\win-smoke`. Брандмауэр .40 не менялся.

## 3. Хронология работ

- **01:45–01:55.** Прочитаны `AGENTS.md`, `IMPLEMENTATION_CONTRACT.md`, `README_RU.md` (выборочно), `package.json`, `src/main.cjs`, `src/preload.cjs`, `src/direct/ipc.cjs`, диагностика. Запущены 5 субагентов (аудитор, безопасник, UX, DevOps, QA) — отчёты в `docs/LINUX_*.md`.
- **01:50–02:00.** Форк `Dantes1412/CRAFTCODE-LINK` создан (`gh repo fork ... --clone=false`), ветка `feature/linux-port` от `main` b2dfefb. `mise use -g node@26`. `npm ci`.
- **02:00–02:05.** Baseline `npm test` на .250: **1240 тестов, 1224 pass, 1 fail, 15 skip** (fail — `tests/game-files.test.cjs:49` «three admitted LAN clients…»). Первый запуск Electron 43 (системный) на Wayland: окно открылось, скриншот `/tmp/cl-smoke.png`.
- **02:05–02:15.** Скачан и проверен Electron 45.2.3. Через CDP выявлен P0: «Создать профиль» → `Хранилище ключей ОС недоступно` (`src/direct/identity.cjs:75`). С `--password-store=gnome-libsecret` профиль создаётся (`link-direct-v1.bin`, 211 байт).
- **02:15–02:25.** Диагностика экрана: без `XDG_SESSION_TYPE=wayland` Electron использовал X11-захват (чёрный кадр). С `XDG_SESSION_TYPE=wayland` — портал, но падение `hyprland-preview-share-picker` (panic physical_width). Отключён кастомный picker → встроенный `hyprland-share-picker` заработал. Второй portal-вызов в `setDisplayMediaRequestHandler` давал `AbortError`; добавлен кэш источника — один диалог, поток 3840×2160 live.
- **02:25–02:35.** Написаны `src/keystore.cjs`, тесты, правки `main.cjs`/`direct/ipc.cjs`; тесты 6/6. Запуск Electron 45.2.3 без явного `--password-store` — профиль создаётся (`gnome_libsecret`). Проверка `sources()` → `selectSource()` → `getDisplayMedia()` → кадр 640×360 (реальный экран .250).
- **02:35–02:40.** Диагностика: ZIP на .250 и .40 (start/stop/export). Разбор архивов: 5 файлов, `complete:true`, `platform: linux/win32`, SHA256SUMS, leakcheck (нет путей/имён/IP). На Linux `dropped:1` (один из initial-событий, см. §7).
- **02:40–02:55.** Подготовка Windows-стенда `run-win`, запуск Electron 45.2.3 на .40 с CDP 9333. Профиль `WinSmoke`, профиль `SmokeLinux` на .250. Обмен карточками CCF1 (через `direct({op:'copy'})` + вставку Ctrl+V в Linux; `wl-paste` не видел Electron-буфер, это особенность Electron/ozone). Добавлены правила UFW; включён LAN-интерфейс (`enp2s0` / «Беспроводная сеть»); дружба подтвердилась: `state: friend`, `online`, маршрут `lan`.
- **02:55–03:05.** Чат в обе стороны, файлы в обе стороны; CDP-сценарии звонка: `#dmCall` (Linux) → `#peerAccept` (Windows) → комната «Комната · SmokeLinux»; обнаружен и устранён артефакт теста (старая комната от ручного `hostRoom` для проверки экрана блокировала `direct-host`; после `leaveRoom()` звонок прошёл штатно).
- **03:05–03:20.** Показ экрана Linux→Windows (портал, `hyprland-share-picker`, «Смотреть» на Windows, `remoteVideo` 1920×1080, 22.5 FPS, скриншот) и Windows→Linux (выбор «Экран 1», «Смотреть» на Linux, `remoteVideo` 1920×1080, скриншот). Остановлены шары/звонок.
- **03:20–03:35.** Повторный `npm test` с новыми файлами: выявил падение `playtest-package.test.cjs` из-за `src/keystore.cjs` вне allowlist; `keystore.cjs` добавлен — тест 6/6. `group-files.test.cjs` падает под нагрузкой (в baseline проходил), `game-files.test.cjs` падает как в baseline. Убран авто-`--no-sandbox` из `package-linux.cjs`. Собрано и запущено Linux-пакета (см. §6).
- **03:35–03:45.** Документы плана/журнала, обновление `docs/LINUX_RU.md`, коммиты, пуш в форк. Остановлен `ydotoold`, закрыты тестовые Electron-инстансы (кроме финальной проверки пакета).

## 4. Кроссплатформенные проверки (подробно)

Инструмент: CDP на `127.0.0.1:9227` (Linux, Electron 45.2.3, профиль `smoke6`)
и `127.0.0.1:9333` (Windows, `run-win`, профиль `win-smoke`); `cdp.mjs`
(`eval`, `evalfile`, `shot`, `listen`). На .250 для выбора в портале —
`picker_share.py` + `ydotool` (виртуальный ввод через `/dev/uinput`).

| Сценарий | Команда/действие | Результат |
| --- | --- | --- |
| Профиль Linux | `#startDirect` → `#directName=SmokeLinux` → «Создать профиль» | PASS, `profileBtn`: «SmokeLinux», файл `link-direct-v1.bin` |
| Профиль Windows | то же в `run-win` | PASS, `WinSmoke` |
| Карточки | `direct({op:'copy'})`; Linux: `#directCode` + Ctrl+V (ydotool) → 499 симв.; Windows: вставка 496 симв. | PASS |
| Заявки | Linux: `#sendCardRequest` с карточкой WinSmoke; Windows: с карточкой SmokeLinux; `direct({op:'settings', lan})` | PASS: `friend`, `online`, `routes:['lan']` |
| Чат L→W | `direct({op:'chat-send', id:winId, text:'Привет с Linux .250 — тест чата'})` | PASS: `delivered` → Windows `received` (id `a3d8f3a1-…`) |
| Чат W→L | `direct({op:'chat-send', id:linuxId, text:'Ответ с Windows .40 — чат работает'})` | PASS: Linux history: `in` |
| Файл L→W | `offerSelectedFile({type:'dm', id:winId, profile:linuxId}, File('from-linux.txt', 45 B))`; Windows: `chat-attachment action:'download'` | PASS: `C:\Users\Admin\Downloads\CRAFTCODE LINK\DM-9bc2706b4209\from-linux.txt`, SHA-256 `2b02033a95f16b62f1d1251d107e1fd0d6922c2dfed087c25ce7d207bb8abab4` совпал |
| Файл W→L | то же в обратную сторону (`from-windows.txt`) | PASS: `/home/omarchy/Downloads/CRAFTCODE LINK/DM-e16f858fdf16/from-windows.txt`, SHA-256 `b23ec0ba1f62e16cab194ecdbb1605693a7654a0656955a5b5b4f5425e34f1ea` совпал |
| Звонок | Linux: `#dmCall` → Windows: `#peerAccept` | PASS: обе стороны «Комната · SmokeLinux», 2/8, «На связи»; события `signal`, `play-packet`, `play-status` идут |
| Экран L→W | Linux: `#shareBtn` → портал `Select what to share` → выбрать `HDMI-A-2` → Share → карточка `Entire screen` → `#startShare`; Windows: «Смотреть» | PASS: Linux «Ваш экран · В эфире»; Windows «Экран · SmokeLinux · В эфире · 1920×1080 · 22,5 FPS · приём»; `remoteVideo` 1920×1080 `readyState=4`, `paused=false`; скриншот `win-view.png` показывает рабочий стол Linux (btop + LINK) |
| Экран W→L | Windows: `#shareBtn` → «Экран 1» (`screen:1:0`) → `#startShare`; Linux: «Смотреть» | PASS: Linux «Экран · WinSmoke · В эфире»; `remoteVideo` 1920×1080 `readyState=4`, `paused=false`; скриншот `linux-view.png` показывает рабочий стол Windows |
| Голос | — | NOT TESTED (микрофон на .250 не проверялся) |
| Diag ZIP Linux | `diagnostics({op:'start'})` → 2 c → `stop` → `export` | PASS: `reports/diagnostics/LINK_DIAG_…jsonl` + `…_<sha>.zip` (2657 Б) |
| Diag ZIP Windows | то же | PASS: `…_<sha>.zip` (2650 Б) |

Содержимое обоих ZIP: `README_RU.txt`, `events.jsonl`, `summary.json`,
`manifest.json`, `SHA256SUMS.txt`; `manifest.complete=true`,
`summary.complete=true`, `sessionId` совпадает с именем ZIP;
`platform: linux` / `win32`; events: `diagnostics.started`, `ui.window`,
`room.state`, `play.host`, `play.status`, `resources.main`,
`diagnostics.stopped` (Linux `dropped:1` — событие `play.status`/`room.state`
отфильтровано контрактом, событие `room.state` записано; проверено, что
`complete:true`). Leakcheck по всему тексту архивов: нет `/home/omarchy`,
`Users\Admin`, имён `SmokeLinux`/`WinSmoke`, `192.168.`.

Артефакты на .40: `C:\Users\Admin\AppData\Local\Temp\opencode\{win-view.png, linux-view.png, gdm-frame2.png, linux-diag.zip, win-diag.zip, cdp.mjs, picker_share.py}`.

## 5. Тесты

- `node --check src/main.cjs src/keystore.cjs src/direct/ipc.cjs` — OK.
- `node --test tests/keystore.test.cjs` — **6/6 PASS**.
- `node --test tests/playtest-package.test.cjs` — **6/6 PASS** (после добавления `keystore.cjs` в `scripts/playtest-allowlist.json`).
- `npm test` (чистый main, до правок): **tests 1240, pass 1224, fail 1, skipped 15**, `tests/game-files.test.cjs:49` (не MVP-1; падает и без наших изменений).
- `npm test` (финальный прогон ветки `feature/linux-port` 171aa61, без запущенных Electron): **tests 1246, pass 1229, fail 2, skipped 15** — падают те же `game-files.test.cjs:49` (как в baseline) и `group-files.test.cjs:367` (нестабилен на .250; в baseline прошёл один раз); все остальные тесты, включая `keystore.test.cjs` (6/6) и `playtest-package.test.cjs` (6/6), проходят.
- `node scripts/check.cjs` на .250: `Syntax OK: 591 JavaScript files` (на .40: 589).

## 6. Сборка Linux-пакета

На .250: `node scripts/package-linux.cjs --output dist/linux/craftcode-link --force`
→ `Production modules: 62; third-party notices: 62`, Electron runtime 45.2.3
скопирован из `node_modules/electron/dist`, размер `dist/linux/craftcode-link`
296 МБ (Electron + 62 prod-пакета + `src/` + docs).

Попутно исправлен баг упаковщика: поиск зависимостей через
`require.resolve('pkg/package.json')` падал на `b4a` (package.json скрыт
`exports`-картой). Теперь `node_modules/<name>/package.json` ищется обходом
каталогов вверх, как это делает Node.

Запуск: `dist/linux/craftcode-link/craftcode-link --craftlink-profile=pkgtest --ozone-platform=wayland --remote-debugging-port=9228`.
Проверено: окно открывается (`location.href` = `…/dist/linux/craftcode-link/resources/app/src/renderer/index.html`),
через UI создан профиль `PkgLinux` (`~/.config/CRAFTCODE LINK/profiles/pkgtest/link-direct-v1.bin`,
211 Б, шифрование `gnome_libsecret`, без `keystore-v1.key`), `--no-sandbox` не
добавляется. `--appdir`/PKGBUILD/AppImage (`makepkg`, `appimagetool`) не
собирались — черновики в `packaging/linux/`, инструкция в `packaging/linux/README.md`.

## 7. Что не работает / не проверено / блокеры

1. **`tests/game-files.test.cjs:49`** — падает на Linux и на чистом `main`:
   `GameFiles.checkItem` → «Вложение недоступно» при `source`-чтении файла в
   игровой LAN (аудитория item создаётся из roster с `ticket: null` до допуска
   гостя; гонка). К MVP-1 не относится; исправлять аккуратно отдельным
   коммитом (обновлять `audience` при появлении ticket или отклонять offer до
   готовности ростера).
2. **`tests/group-files.test.cjs:367` («three-device group resume…»)** —
   нестабилен на .250: в baseline-прогоне прошёл (20.9 c), затем 3 раза упал на
   `until(()=>owner.groups.files.live.has(ref.file))` (таймаут ~9.9 c, в т.ч. на
   свободной машине без Electron). Изменённые нами файлы тест не использует
   (`DirectService`, `GroupFiles` не трогались) — вероятно, тайминг/гонка
   реконнекта на медленном CPU; воспроизводить и чинить отдельно:
   `node --test --test-name-pattern='three-device group resume' tests/group-files.test.cjs`.
3. **Голос/микрофон на .250** — не проверялся: на машине не подтверждено
   наличие микрофона; WebRTC-комната и видео работают. Проверить с
   USB/Bluetooth-микрофоном или синтетическим harness (`--craftlink-test-media`).
4. **Системный звук (PipeWire monitor)** — не реализован; UI показывает
   «На этой системе доступен показ без звука компьютера».
5. **Трей на Linux** — не создаётся (код только для win32); уведомления
   Hyprland/Quickshell от Electron не проверялись. На .250 всплывающие
   «Процесс аварийно завершился» от Quickshell не связаны с приложением
   (падение picker и убитые нами electron43).
6. **Диагностика: `dropped:1` на Linux** — одно из начальных событий не
   проходит контракт (вероятно `play-status` при `play=null`/`room.state` до
   хоста); не влияет на `complete:true`, но стоит разобрать.
7. **xdph.conf на .250** — изменён пользовательский конфиг Omarchy (бэкап
   рядом). Это обход бага `hyprland-preview-share-picker` (версия Omarchy
   0.3.1.r3.g90ee200-1 падает при `physicalWidth:0`); правильное лечение —
   обновление/фикс picker, но `pacman -Syu` в сессии был запрещён.
8. **Права и политика**: `--no-sandbox` больше не добавляется; UFW-правила
   ограничены 192.168.0.40 (добавлены с разрешения владельца). `ydotoold`
   остановлен; постоянных root-сервисов не добавлено.
9. **MVP-2/3 и AI-диагностика** — не начаты; детальный план — в
   `docs/LINUX_PORT_PLAN_RU.md`.
10. **AppImage/PKGBUILD** — черновики; проверка `makepkg`/`appimagetool` на
    .250 не выполнялась.

## 8. Следующие шаги

1. Исправить гонку в `src/game/files.cjs` (audience/ticket) и перепроверить
   `npm test` на свободной .250 (цель: 0 падений, 15 skip).
2. Прогнать `npm run pack:win`/Playtest на .40 (убедиться, что новый
   `keystore.cjs` и allowlist не ломают Windows-сборку).
3. `makepkg` из `packaging/linux/PKGBUILD` и AppImage (`--appdir` +
   `appimagetool`), `.desktop`/autostart проверить в Hyprland.
4. MVP-2: PipeWire monitor-source для звука экрана; `uinput`/`evdev` для
   Remote Play; честный UI-статус Wayland-оверлея.
5. MVP-3: TUN/TAP-хелперы и Linux-порты Go-утилит.
6. AI-диагностика в LINK: кнопка «AI-диагностика» + автотриггеры по reason
   codes с redaction/rate-limit.
7. Уведомить апстрим (issue/PR) о баге `hyprland-preview-share-picker` и
   предложить Omarchy фикс/обновление.

## 9. Журнал продолжения — 30.12.2026 (свежая сессия)

- **Тесты .250 → 0 падений (пункт 1 чек-листа).**
  - `src/game/files.cjs` (`checkItem`): хост по-прежнему проверяет снимок
    `audience` по `ticket` (старое вложение не выдаётся новому месту), а
    гость-источник проверяет только, что читатель остаётся текущим местом
    комнаты. Причина падения `game-files.test.cjs`: у гостя ростер приходит
    без `ticket`, и снимок `audience`, сделанный до прихода ростера с новым
    участником, не содержал его. Добавлен детерминированный тест
    «guest source accepts a newly seated reader while the host keeps the
    published ticket snapshot».
  - `src/groups/recovery.cjs`: `run()` теперь планирует таймер на ближайший
    `retry` (5-секундная защита от повторного запуска). Раньше после
    реконнекта `wake()` приходил до истечения 5 с и больше не повторялся —
    `owner.groups.files.live` не восстанавливался до таймаута теста 8.4 с.
    `GroupFiles.start()` сбрасывает таймер. Тест
    `three-device group resume` на .250: 3/3 PASS (16.0–16.1 с каждый).
  - Полный `npm test` на .250 (ветка `feature/linux-port`, коммит `dbe7e6c`):
    **tests 1247, pass 1232, fail 0, skipped 15, duration 124.9 с**.
  - Коммит `dbe7e6c` отправлен в `Dantes1412/CRAFTCODE-LINK` (feature/linux-port).
- **Системный звук Linux (MVP-2, часть).**
  - Новый `src/linux/audio.cjs`: захват `parec --format=s16le --rate=48000
    --channels=2 --device=@DEFAULT_MONITOR@` (PipeWire/PulseAudio monitor,
    без root). `ProtectedAudio` на Linux (когда не передан тестовый
    Windows-launch) читает raw PCM без заголовка `CCPCM01`; окно 30/80 мс и
    выравнивание по 4-байтовым стереофреймам сохранены.
  - `main.cjs`: `systemAudioSupported` на Linux определяется наличием
    `parec`; `select-source` нормализует `audioMode` в `system`; UI
    (`renderer/app.mjs`) на Linux использует системный monitor для экрана и
    окна. Диагностический отчёт помечает источник как PipeWire/PulseAudio
    monitor.
  - Проверено на .250 (`tests/protected-audio.test.cjs` 9/9 PASS): реальный
    захват 440 Гц тона через `paplay` → 92 блока, 353280 байт, peak=13107,
    выравнивание 4 байта. Полный сценарий «звук экрана .250→.40» — в
    финальной приёмке (см. ниже). Коммит `de6fc5f`.
- **Что осталось на момент записи:** `pack:win`, `makepkg`/AppImage,
  интеграция uinput-хелпера, TUN/TAP Go-хелперы, AI-диагностика и финальная
  приёмка (детали ниже по журналу).

## 10. Финал продолжения — 30.12.2026 (04:00–04:30)

### 10.1. Коммиты и субагенты

- `1599ae0` — Linux MVP-2/3: system audio, uinput input, TUN LAN helpers,
  AI diagnostics, packaging. Перед ним `de6fc5f` (audio) и `dbe7e6c`
  (исправления тестов). Всё в `feature/linux-port`, форк
  `Dantes1412/CRAFTCODE-LINK`, `main` не менялся.
- Субагенты (5 ролей, модели deepseek-v4.1-flash / hy4-flash):
  1) архитектор-программист (deepseek) — три задачи: Linux TUN/route-watch/
     loopback go-хелперы, uinput-хелпер, AI-диагностика;
  2) QA-инженер (hy4) — тесты/смоук (см. `docs/LINUX_TEST_PLAN_RU.md`);
  3) ревьюер безопасности/приватности (deepseek) — см.
     `docs/LINUX_SECURITY_REVIEW_RU.md` (дополнение ниже);
  4) UX/приёмочный сценарист (hy4) — см. `docs/LINUX_ACCEPTANCE_RU.md`;
  5) DevOps/упаковка (hy4) — см. `packaging/linux/README.md` и §10.3.
- Результаты субагентов сведены вручную; их отчёты зафиксированы в
  соответствующих документах.

### 10.2. Тесты, Windows, Linux-хелперы

- `npm test` на .250 после всех изменений: **tests 1281, pass 1266, fail 0,
  skipped 15, duration 133.1 с** (без Electron-зависимостей; `tests/` 147
  файлов). `node --test tests/ai-diagnostics.test.cjs tests/linux-input.test.cjs
  tests/game-linux-helpers.test.cjs tests/route-watch.test.cjs
  tests/protected-audio.test.cjs` на .250 — 43/43 PASS.
- `node scripts/build-linux-helpers.cjs` на .250 — 4 статических ELF amd64
  (`GOAMD64=v1`, `CGO_ENABLED=0`, stripped):
  `link-game 2e242578…` (финальная сборка с токеном через stdin),
  `link-route-watch 1ad7642e…`, `link-audio abd45f4e…`,
  `link-input a30f412c…`. Go-тесты и `go vet` четырёх модулей на .250 — PASS.
- **Windows .40:** `npm run pack:win` (Go из
  `E:\Voice and mesdg\CRAFTCODE-LINK-RemotePlay\tools\go`, модули из
  `.gopath` скопированы в temp) — **PASS**: `out/CRAFTCODE-LINK-0.9.2-win-x64`,
  Electron SHA-256 проверен, WGC/link-play/link-audio/link-game/link-route-watch/
  link-peer-turn собраны и упакованы, `verifyLibraryInventory`/privacy проверки
  прошли. Запущен упакованный `CRAFTCODE-LINK.exe` с профилем `win-pkg-smoke`:
  `environment.platform=win32`, `systemAudioBackend=wasapi`, профиль
  `link-direct-v1.bin` создан, диагностика start/marker/stop — «Отчёт готов»,
  AI-вкладка присутствует (провайдер не найден — на .40 нет `opencode`, ожидаемо).
- Первый полный `npm test` на .40 дал 2 падения в `tests/keystore.test.cjs`,
  не связанных с логикой Windows: проверка POSIX-режима `0600` (Windows
  синтезирует `0666`) и создание symlink без Developer Mode (`EPERM`). Тест
  исправлен кроссплатформенно (POSIX-режим проверяется не на win32; symlink-
  тест делает `t.skip` только при `EPERM/EACCES` на win32), после чего
  `node --test tests/keystore.test.cjs` — 5 pass, 1 skip, 0 fail.
- **Полный `npm test` на .40 после всех правок (финальный):** **PASS** — tests
  1281, pass 1276, fail 0, skipped 5, 0 fail. Windows-сборка и Playtest
  allowlist не сломаны; `tests/playtest-package.test.cjs` 6/6 PASS.

### 10.3. Упаковка (PKGBUILD, AppImage, standalone)

- `packaging/linux/PKGBUILD` исправлен по результатам реальной сборки:
  `depends=('alsa-lib' 'glib2' 'gtk3' 'libx11' 'mesa' 'nss')` (в Arch нет
  пакета `libgbm` — `libgbm.so.1` принадлежит `mesa`), `makedepends` включает
  `go`/`npm`, `options=('!strip' '!debug')` (сохранить байты Electron/Go),
  `package()` создаёт `/usr/bin` и переходит в исходный каталог, `build()`
  поддерживает `CRAFTLINK_ELECTRON_DIST` (офлайн-сборка без скачивания
  Electron), `package-linux.cjs --require-linux-helpers` кладёт 4 хелпера в
  `resources/app/bin/linux`.
- `makepkg -f` (полный `check()`: `npm test` 1281/1266/0/15 + `go test ./...`
  четырёх Linux-модулей) в `/tmp/craftlink-pkgbuild`: **PASS** (rc=0),
  `craftcode-link-0.9.2-3-x86_64.pkg.tar.zst` 127 МБ, `.INSTALL` включён.
  `pacman -U` установил `/usr/lib/craftcode-link`, `/usr/bin/craftcode-link`,
  `.desktop`, иконку; `chrome-sandbox` — `4755 root:root`; `link-game` получил
  `cap_net_admin=ep`. Запуск `/usr/bin/craftcode-link
  --craftlink-profile=pkgfinal3 --ozone-platform=wayland --remote-debugging-port=9231`
  — **PASS** (CDP, `aiAuto=false`, `systemAudioBackend=pipewire-monitor`,
  обновлённые тексты). Реальный `game-create` + `game-enable` на финальном
  пакете: `craftlink0` `10.157.71.1/24`, helper запущен **без токена в argv**
  (видно `ps`: только `ip port`), default route не изменён; после отключения
  интерфейс и helper исчезли.
- AppImage собран `appimagetool` (скачан через gh-proxy, runtime-x86_64 — тоже;
  `--runtime-file`), `ARCH=x86_64 --comp zstd`: **PASS**,
  `dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage` 123 МБ. Запуск с
  `--appimage-extract-and-run --craftlink-profile=appimgtest --ozone-platform=wayland`
  — **PASS** (CDP, профиль `AppImage`, `systemAudioBackend=pipewire-monitor`,
  AI-провайдер `opencode`; финальная пересборка с `SHA256SUMS.txt` также
  запущена — профиль `appimgfinal`). `StartupWMClass=craftcode-link` добавлен в
  `.desktop`, autostart описан в `docs/LINUX_RU.md` (Hyprland — `exec-once`).
- Финальный Windows `pack:win` после правок ревью — **PASS** (лог
  `pack-win-final.log`), упакованный exe синхронизирован с `run-win`.
- Установлены на .250 (для сборки/проверки): `go` (2:1.27.4-1, повторная
  попытка после таймаута зеркала), `npm` 12.2.3-1 (+`node-gyp`, `nodejs-nopt`,
  `semver`). `packaging/linux/README.md` обновлён (хелперы, права, AppImage,
  sandbox).

### 10.4. MVP-2: звук, ввод, оверлей

- **Звук:** `src/linux/audio.cjs` + `ProtectedAudio` Linux-ветка + нормализация
  `audioMode='system'` в `main.cjs` + UI. Проверено:
  - .250 standalone: `tests/protected-audio.test.cjs` 9/9; реальный захват тона
    440 Гц (`paplay` → `parec`) — 353280 байт, 4-байтовое выравнивание,
    peak=13107.
  - **Linux→Windows** (установленный пакет .250, ПК .40): экран 1920×1080 VP8
    29–30 FPS, direct UDP, RTT 3–10 мс; отправитель Linux `system.txKbps`
    до 127 кбит/с, получатель Windows `system.jitterMs=10`,
    `bufferMs=94`, `concealed=0`; звук шёл во время реального тона.
  - **Windows→Linux** (dev Electron .40 с `run-win/bin`, установленный пакет
    .250): экран 1920×1080 VP8 29 FPS; отправитель Windows `system.txKbps`
    192–194 кбит/с, получатель Linux `jitterMs=10`, `bufferMs=36`,
    `concealed=0`. `link-audio.exe` в процессе.
- **Ввод:** `native/linux-input/main.go` (uinput: `CRAFTCODE LINK Keyboard`,
  `Mouse`, `Gamepad`), `src/linux/input.cjs`, `src/play/device.cjs` (Linux
  default -> `openLinuxDevice`/`availableSeatsLinux`; тесты с инъекцией
  launch сохраняют Windows-протокол). На .250 `go test ./...` 8/8, `--check`
  `ready`, реальные события ядра прочитаны через evdev (`BTN_LEFT`, `ABS_X/Y`,
  `REL_WHEEL`, `KEY_LEFT`, `KEY_ESC`, `KEY_A`, `Shift`, `pad`), устройства
  исчезают после EOF. Node-тесты `tests/linux-input.test.cjs` 13/13.
  Ограничения: абсолютные координаты на весь экран, кириллица зависит от
  XKB-раскладки, колесо вертикальное, геймпад базовый без вибрации/слотов.
- **Оверлей Shift+Ё:** на Wayland отключён в `main.cjs`
  (`overlay: undefined`), управление Remote Play остаётся в основной панели
  LINK; X11/`gamescope` fallback не реализован. Задокументировано в
  `docs/LINUX_RU.md`, `packaging/linux/README.md`.
- Полный E2E Remote Play `.40→.250` через UI (выбор окна, запрос места,
  принятие, ввод гостем) не автоматизирован; проверены хелпер, ядро и
  обёртка/интеграция.

### 10.5. MVP-3: игровая LAN

- `native/game-lan/main_linux.go` (TUN `craftlink0`, ioctl-настройка адреса
  /24/MTU/UP, HMAC-протокол как в Windows, abstract-lock, коды ошибок),
  `native/route-watch/main_linux.go` (netlink, `CCROUTE1`/`C`),
  `native/loopback/main_linux.go` (`CCPCM01`+`parec`),
  `src/game/linux.cjs`, `src/core/route-watch.cjs` (Linux-ветка),
  `src/game/windows.cjs` (диспетчер Linux + сообщения ошибок).
- Проверки субагента на .250 (в `/tmp`, root/sudo для TUN): Go-тесты/vet — OK,
  живой `link-game` создал `craftlink0`, `10.222.133.2/24`, MTU 1500; пакеты
  ходят в обе стороны (UDP-инъекция→TUN и TUN→кадр), default route не менялся,
  второй экземпляр `busy`, после EOF интерфейс/маршрут исчезли; `link-route-watch`
  выдавал `C` при создании/удалении; `link-audio` отдал `CCPCM01` + PCM,
  `--window-audio` → код 1.
- Проверка через установленный пакет LINK на .250 (с `setcap` на
  `/usr/lib/.../link-game`): `game-create` + `game-enable` → UI «Игровая сеть
  подключена», `craftlink0` с `10.198.51.1/24`, helper запущен; `game-disable`
  → интерфейс и helper исчезли, default route не изменился.
- Сквозной матч между .40 и .250 не проводился (на .40 Windows-хелпер требует
  UAC-подтверждения; игра не запускалась). Проверены TUN, права, маршруты,
  cleanup и Go-юниты.

### 10.6. AI-диагностика в LINK

- Новые `src/ai-diagnostics.cjs`, `src/renderer/ai-diagnostics.mjs`,
  `tests/ai-diagnostics.test.cjs`; интеграция в `main.cjs` (`sendEvent`,
  `watchWindow.observe`, `diagnostics` stop после маркера, allowlist
  авто-фиксов `release-play-inputs`/`clear-stale-capture-selection`/
  `clear-stale-audio-grant`), `preload.cjs`, `index.html` (+ CSS/EN-строки),
  `app.mjs` (`bindAiDiagnostics`, обновление при открытии вкладки).
- Тесты: 10/10 в `tests/ai-diagnostics.test.cjs` (redaction, fake spawn,
  таймаут/SIGKILL, single-flight, автотриггеры/cooldown/лимит, allowlist
  фиксов/аудит, настройки 0600, custom stdin, UI-хелпер).
- Реальная проверка на .250 (установленный пакет, профиль `pkgfinal`): запись
  диагностики → маркер `AUDIO_ISSUE` → стоп → клик «AI-диагностика» →
  `opencode run` (v2.7.0, `--file` во временном каталоге, без `--auto`) →
  отчёт с `ROOT CAUSE/EVIDENCE/...`; `correlationId=5667b782-45a9-4b7a-9395-
  9fb96302170b`; авто-фикс `clear-stale-audio-grant (ok)` и запись в
  `audit.jsonl`; `context-*.txt`/отчёт/аудит `0600`, в них нет `/home/omarchy`,
  IP и имени профиля. `auto` по умолчанию **выключен** (принцип явного
  согласия; включается чекбоксом «Автозапуск при сбоях»); `opencode` — основной
  провайдер, `omarchy` — fallback/вручную, `custom` — через stdin.

### 10.7. Финальная кроссплатформенная приёмка (.40↔.250)

- Дружба/онлайн: профили `win-smoke`/`smoke6`, `state=friend`, `status=online`,
  маршрут `lan` (оба видят друг друга в `near`).
- Чат: Linux→Windows и Windows→Linux — новые сообщения доставлены/получены
  (`L2W smoke 30.12 …`, `W2L smoke 30.12 …`).
- Файлы: Linux→Windows `linux-pkg.txt` (28 Б, `saved`, содержимое
  `from-linux-pkg-1798593290260`); Windows→Linux `windows-pkg.txt` (30 Б,
  `saved`, SHA-256 `8877ce8f…` совпал с содержимым).
- Звонок/экран/звук: см. §10.4 (обе стороны, 1920×1080, direct UDP; системный
  звук в обе стороны по диагностическим метрикам).
- Игровая LAN: см. §10.5.
- AI-диагностика: см. §10.6 (ручной запуск и авто-фикс/аудит; автотриггеры по
  reason codes покрыты тестами; в реальном сценарии маркер `AUDIO_ISSUE`
  отработал после остановки записи).
- Пакеты: PKGBUILD/AppImage/Windows pack — см. §10.2–§10.3.

### 10.8. Что осталось / не проверено

1. Полный E2E Remote Play `.40→.250` через UI (включая оверлей на X11/
   `gamescope`, которого нет) — не проверялся; uinput-хелпер и интеграция
   проверены отдельно.
2. Сквозной матч игровой LAN `.40↔.250` (Windows-хелпер требует UAC; игра не
   запускалась) — не проверялся.
3. Голос/микрофон на .250 (физический микрофон отсутствует/не проверялся);
   системный звук проверен.
4. `--no-sandbox` fallback для систем с запрещёнными user namespaces не
   автоматизирован (на .250 sandbox работает через user namespaces и для
   установленного пакета, и для AppImage).
5. `opencode`/`omarchy` на .40 отсутствуют — AI-провайдер на Windows не
   проверялся вживую (модуль кросс-платформенный, UI открывается).
6. `/etc/udev/rules.d` постоянное правило `TAG+="uaccess"` для `uinput` не
   создавалось: на .250 работает ACL `uaccess` для `omarchy`; команда правила
   приведена в `docs/LINUX_RU.md` (членство в группе `input` не рекомендуется —
   это доступ к чтению всех устройств ввода). Текстовый ввод/адресная строка
   Remote Play на Linux запрещены в обёртке; указатель/действия действуют на
   активное окно/рабочий стол — см. предупреждение в `docs/LINUX_RU.md`.

### 10.9. Ревью субагентов (безопасность, QA, UX, DevOps) и что исправлено

- **Безопасность/приватность:** исправлены HIGH-находки:
  - TUN-хелпер больше **не получает HMAC-токен в argv**: `src/game/linux.cjs`
    передаёт его первой строкой в stdin (`stdio:['pipe','ignore','ignore']`),
    `native/game-lan/main_linux.go` читает токен из stdin (`readToken`),
    обновлены Go/Node-тесты (старый вызов с токеном в argv теперь отклоняется);
    окружение хелпера ограничено `PATH`.
  - Инструкции по `uinput` переписаны на `TAG+="uaccess"` **без** группы
    `input`/`usermod -aG input` (группа `input` даёт чтение всех устройств
    ввода); обновлены `docs/LINUX_RU.md`, `packaging/linux/README.md`.
  - Текстовый ввод и адресная строка Remote Play на Linux **запрещены** в
    `src/linux/input.cjs` (нельзя печатать в пароли/терминал); остаточный риск
    управления активным окном/экраном задокументирован в `docs/LINUX_RU.md` и
    `docs/LINUX_SECURITY_REVIEW_RU.md` §8. Полная привязка к HWND на Wayland
    не реализована (честный BLOCKER для E2E-приёмки Remote Play).
  - Redaction AI расширена: JSON-ключи в кавычках (`"token":"..."`),
    `~/...`, `$HOME/...`, URL `user:pass@`, `sig/auth/code/credential`;
    добавлены тесты. `docs/LINUX_RU.md` исправлено: CLI работает с правами
    пользователя и сетью (LINK не выдаёт `sudo`, но не изолирует агент);
    `context-*.txt` остаётся в профиле `0600` (не удаляется после запуска —
    задокументировано).
- **DevOps/упаковка:** исправлены/закрыты HIGH:
  - имя tar в `docs/LINUX_RU.md` (`craftcode-link-0.9.2.tar.gz`), `pkgrel=3`,
    обновлены имена пакетов в доках; добавлен `craftcode-link.install`
    (напоминание про `setcap` без автоматической выдачи прав);
  - AppImage-инструкция с `--no-appstream --runtime-file` и описанием
    `appimagetool`/`runtime-x86_64`; `TryExec` в AppDir больше не заменяется
    на относительный `AppRun`;
  - убраны устаревшие утверждения об авто-`--no-sandbox` (PKGBUILD,
    `package-linux.cjs`, `BUILD-INFO.json`);
  - `package-linux.cjs` проверяет закреплённый SHA-256 бинарника Electron
    45.2.3 (`63c681d2…`) и пишет `SHA256SUMS.txt`; PKGBUILD проверяет SHA-256
    при `CRAFTLINK_ELECTRON_DIST`; `builtAt` убран из `BUILD-INFO.json`;
    копируются лицензии Go; исправлен расчёт ожидаемых вложенных production-
    пакетов; `--arch x64` добавлен в README;
  - `check()` в PKGBUILD теперь запускает и `go test ./...` для четырёх
    Linux-модулей; автозапуск для Hyprland документирован через `exec-once`
    (XDG autostart — только для GNOME/KDE); `StartupWMClass=craftcode-link`
    подтверждён `hyprctl clients` (class `craftcode-link`);
  - уточнено: `/usr/bin/parec` на .250 принадлежит `libpulse` (проверено
    `pacman -Qo`), `pulseaudio-utils` в Arch отсутствует — `libpulse` оставлен,
    добавлены optdepends `pipewire-pulse`, `gnome-keyring`, `libsecret`,
    `libcap`, `xdg-utils`.
- **QA:** подтвердил 0 fail и отсутствие ослабления Linux-проверок; исправлены
  тайминги тестов (single-flight 120 мс + опрос running, route-watch 50/50 и
  120 мс, таймаут 5 с для HMAC-теста Linux setup); `pendingAiMarker`
  сбрасывается в `closeRoom()`; AI-обёртка проверяет `W_OK` для `/dev/uinput`
  (как Go `O_WRONLY`).
- **UX/приёмка:** исправлены ключевые тексты:
  - дисклеймер диагностики: автоотправки нет, пока не нажата кнопка/не включён
    «Автозапуск при сбоях» (по умолчанию выключен); AI-текст прямо говорит,
    что ZIP не передаётся, CLI может отправить сводку модели;
  - Linux-подсказка звука: весь вывод устройства по умолчанию, звук LINK тоже
    может попасть; ошибка при отсутствии `parec` — про `libpulse/pipewire-pulse`,
    а не «только Windows»;
  - «Включить игровую сеть» без Windows, статус «Локальная игровая сеть
    включена» (не заявляет матч), нейтральные ошибки привязки порта;
  - «Очистить вывод» вместо «Очистить» + пояснение, что файл отчёта остаётся;
    статус AI использует то же имя «Автозапуск при сбоях»;
  - `docs/LINUX_ACCEPTANCE_RU.md` — исправлены метки сценариев, добавлены
    честные статусы групп/A-08; `docs/LINUX_TEST_PLAN_RU.md` — итоги L0–L3 и
    матрица дефектов; `docs/LINUX_RU.md` — предупреждения про Remote Play,
    звук, AI CLI, установку `uinput`/TUN.
- **Остаётся честным ограничением/не проверено:** полный E2E Remote Play
  `.40→.250` (и привязка к окну на Wayland), сквозной матч LAN `.40↔.250`,
  микрофон .250, а также встроенная справка/ролики, где ещё встречаются
  Windows-инструкции (оверлей Shift+Ё, «игровая сеть Windows»). Это не
  скрывается: см. `docs/LINUX_RU.md` §7 и `docs/LINUX_ACCEPTANCE_RU.md`.
- **Пересборка после исправлений:** коммит с правками ревью — см. `git log`;
  после него заново собираются `bin/linux` (Go-хелперы), PKGBUILD (`pkgrel=3`,
  с `go test`), AppImage и Windows `pack:win` (синхронизировать `run-win`).

## 11. Автономные тесты 30.12.2026 (14:00–15:00, без владельца)

Сессия `ses_d39fe567dffdWsk8WCkwCMQErM` (новая независимая, владелец уехал). Цель — максимум
автоматизируемых приёмочных проверок CRAFTCODE LINK `.40 Windows ↔ .250 Omarchy/Hyprland`;
всё, что требует человека/оборудования, честно помечено `NOT TESTED`/`BLOCKED`. Код в `repo-src`
не менялся, ветка `feature/linux-port` @ `fe341d0`. Артефакты — в
`E:\projects\craftcode-link-linux\artifacts-20261230-tests\` (вне репо).

### 11.1. Стенд, инстансы, субагенты

- **.250** (`7.3.11-2-omarchy`, Hyprland/Wayland): установленный пакет `craftcode-link 0.9.2-3`
  (`/usr/bin/craftcode-link`), тестовый профиль `smoke6` (CDP 9227 через SSH-туннель), позже
  перезапускался для проверки сохранения настроек; для A-03/A-08 QA — отдельный профиль `qa6`
  (9232); для геймпада — `gpad1` (9231). Профиль владельца `default` (PID 340623, idle-Playback
  `sink-input #109`) не трогался.
- **.40**: `run-win` Electron 45.2.3, профиль `win-smoke` (CDP 9333), перезапускался; для QA —
  `qa-win` (9335). Установленный LINK владельца (PID 20944) не трогался.
- Субагенты (как в прошлой сессии, модели `opencode-go/deepseek-v4.1-flash` и
  `opencode-go/hy4-flash`): 1) главная сессия — звук/эхо A-04; 2) «Геймпад/ввод инженер»
  (deepseek) — F310/uinput/Remote Play; 3) «QA приёмки» (hy4) — A-03/A-08/регресс/`npm test`;
  4) документатор/ревьюер — финальная вычитка и скан на секреты (см. §11.7).
  Отчёты ролей: `artifacts-20261230-tests/audio-report.md`, `gamepad-report.md`, `qa-report.md`.

### 11.2. Звук/микрофоны и эхо (A-04 + MVP-2 voice)

Методика: CDP (`cdp.mjs`, `fetch-report.mjs`) открывал штатные точки входа — чат друга →
`#dmCall` → на .40 `#peerAccept` → «Комната · SmokeLinux», 2/8; микрофоны — `#micBtn`;
отчёт звонка — `#supportNetwork` → `#technicalReport` → `#mediaDiagnostics`; на .250 потоки
PipeWire и записи `parec`/`pw-play`, на .40 `AudioContext`/SAPI для синтетического звука.

- **Устройства:** .250 — USB-микрофон JMTek (`0c76:161e`, source 71) и «Echo Cancellation Source»
  (`echo_cancel_source`, source 37) из `60-echo-cancel.conf`; в LINK выбран «Echo Cancellation
  Source», настройки: AEC **выкл**, NS **вкл**, AGC **выкл**, micGain **150%**. Default source
  PipeWire остался сырым USB-микрофоном. .40 — встроенный «Набор микрофонов (Realtek(R) Audio)»,
  AEC/NS/AGC **вкл**, micGain **150%**.
- **Двунаправленные байты и воспроизведение — PASS:** отчёт звонка (файлы `rep250-a/b.txt`,
  `rep40-a/b.txt`, `rep250-restart-a/b.txt`, `rep40-restart-a/b.txt`):
  - .250 ← .40: `голос 3 857 393 → 3 905 654 Б` (+48 261 Б за 6.00 с = **64.4 кбит/с**),
    маскирование 0.0%, джиттер 0.0 мс, буфер 57.1 мс, «Потери 0 · отброшено 0»; TX .250 64 кбит/с
    (лимит 64).
  - .40 ← .250: `голос 3 279 772 → 3 328 085 Б` (+48 313 Б за 6.00 с = **64.4 кбит/с**),
    маскирование 0.0%, джиттер 3.0 мс, буфер 41.5 мс; TX .40 65 кбит/с (лимит 64).
  - Маршрут: прямой UDP (кандидаты host, ICE connected/complete), RTT 2–12 мс, восстановлений 0.
  - После рестарта .250: 64.4 / 64.3 кбит/с, маскирование 0%, буфер 53.6 / 49.2 мс.
  - Реальный сигнал .40→.250: во время звонка `AudioContext` на .40 давал тон 440+660 Гц (6 с,
    gain 0.2); `parec` monitor HDMI-выхода .250 (`/tmp/mon-call2.raw`) показал фон −61…−64 dBFS,
    компоненты 440 Гц (0.015→0.063) и 660 Гц (0.006→0.036), RMS до **−18.8 dBFS** на 0.8–1.5 с
    (в первом прогоне до −12.7 dBFS), затем стационарный тон подавлен NS .40; т.е. захват .40 →
    Opus → сеть → декодирование → вывод .250 работает.
  - `#testMic`: .40 с речью SAPI — «Тихая запись… (-46 dBFS)», с тоном/шумом −55…−58 dBFS (пустая
    комната, порог −32 dBFS не достигается); .250 на Echo Source и на сыром USB — «Запись почти
    без звука» (raw −61.6 dBFS, echo −80.5 dBFS). В одном совместном прогоне .250 показал
    −25 dBFS; повторно не воспроизвелось (причина не установлена). Живой голос — **NOT TESTED**.
- **Захват выбранного источника — PASS:** `pactl list source-outputs` на .250: `source-output #1552`
  (после рестарта `#1806`) `application.name=CRAFTCODE LINK`, `process.id=418168`/`423292`,
  `media.name=RecordStream`, **source 37 (`echo_cancel_source`)**; при выключенном/замьюченном
  микрофоне остаются только 36/38 самого echo-cancel.
- **Diag ZIP во время звонка — PASS:** обе стороны `diagnostics start → marker OTHER → stop →
  export`: 12 событий, 1 маркер, `dropped=0`, ZIP 5 файлов, `complete:true` (manifest/summary),
  4/4 SHA-256 сошлись, redaction 0 вхождений путей/подсети/имён профилей/карточек. Артефакты
  `diag-smoke6-call.zip` (3142 Б), `diag-win-smoke-call.zip` (3151 Б).
- **Mute/deafen/leave/повторный звонок/отказ — PASS:**
  - mute .250: «Микрофон выключен», TX 62 → **1 кбит/с**, метка «Включить микрофон»; unmute —
    `aria-pressed=true`, TX снова 64–65 кбит/с; короткий mute (4 с) не изменил цель буфера .40
    (40 мс, буфер 52.1 мс, маскирование 0%).
  - deafen .250: `aria-pressed=true`, title «Включить входящий звук», тост «Входящий звук выключен.
    Ваш микрофон управляется отдельно.»; обратно — «Входящий звук включён.», микрофон не задет.
  - leave .250 (создатель, 2/8): подтверждение `#confirmYesBtn` «Завершить» → тост «Вы вышли.
    Захват экрана и микрофона остановлен.», `session=null`; .40 — «Создатель завершил встречу.».
    Сразу после выхода `source-output` исчез; idle `sink-input` нашего процесса (1547/1560) ушли
    сами за ~7 с; остались только 36/38 (echo-cancel) и 109 (владельческий idle).
  - повторный звонок: микрофон .250 авто-включился по сохранённой настройке, новый
    `source-output #1806 → source 37`, 64.4 кбит/с в обе стороны, буфер 53.6 / 49.2 мс.
  - отказ: `.40 #peerReject` → .250 «Вызов отклонён.», `outgoing=null`, `session=null`,
    `#callControls.hidden=true`; .40 `incoming=null`; диалог закрыт; новых потоков нет.
  - Наблюдение: после длительного (~1 мин) mute и unmute цель буфера .40 выросла до 400–620 мс
    и не вернулась до конца сессии; в чистом повторном звонке с коротким mute цель 40–80 мс
    (вероятно, адаптация к паузе RTP; не блокер, проверить владельцу).
- **Эхо/AEC — частично PASS, акустический ERLE BLOCKED средой:** синтетический тест во время
  звонка (pink noise 8 с, peak 0.45, `pw-play --target=67` в HDMI; `parec` raw USB и
  `echo_cancel_source`, 9 с): raw фон −61.6 / тест **−61.4 dBFS**; echo фон −78.4 / тест
  **−80.0 dBFS**; разница **18.6 дБ RMS** (18.0 дБ p90). Но сырой микрофон **не услышал** шум из
  HDMI (уровень не изменился), хотя monitor HDMI-sink зафиксировал шум RMS −22.3 dBFS; с шумом
  peak 0.9 — raw −61.5 dBFS. Причина: сейчас ТВ/звук HDMI акустически не выходит —
  `/proc/asound/card1/eld#*`: `monitor_present 0`, `eld_valid 0` (DRM `HDMI-A-2` connected).
  Снижение 18.6 дБ — остаточный фон/шум echo-cancel, **не ERLE**. Реальный акустический ERLE в
  звонке **BLOCKED/NOT TESTED**; утренние лабораторные цифры из `KICKOFF_TESTS.md` (raw −55.4 →
  echo −69.0 dBFS, ERLE ~13.6 дБ средн., пики 30+ дБ) в этой сессии не перепроверены.
  .40: AEC/NS/AGC вкл, gain 150%; в тишине обработанный сигнал ~−58 dBFS, речью SAPI −46 dBFS, тон
  440+660 доходил до .250 и подавлялся NS через ~1 с; остаточное эхо .40 инструментально не
  измерялось — частично **NOT TESTED**.
- **Сохранение настроек через рестарт — PASS:** .250 (`smoke6` остановлен/запущен заново):
  `localStorage['craftlink.settings.v1']` содержит `micDevice=c7659c88…` (Echo Cancellation
  Source), `echoCancellation=false`, `noiseSuppression=true`, `autoGainControl=false`,
  `micGain=150`; UI показывает «Echo Cancellation Source» и те же чекбоксы/ползунок; звонок после
  рестарта снова захватывает source 37. .40 после рестарта: выбран «Набор микрофонов (Realtek(R)
  Audio)», AEC/NS/AGC вкл, gain 150 (применяется через ~1–2 с после открытия окна).
- **Рекомендации (обновлено 01.01.2027, см. §12):** прежняя рекомендация «NS вкл» для .250
  устарела — на моно-USB-микрофоне через `echo_cancel_source` NS Chromium давал «хрип/металл/робот».
  Актуально для .250: устройство «Echo Cancellation Source», «Подавление эха» **выкл**,
  «Подавление шума» **выкл**, «Автоматическое усиление» **выкл**, micGain 100–200, системный захват
  USB 70–100% (при 100% + micGain≈197 громкая речь упирается в лимитер LINK — тогда micGain
  100–125 или захват 70–85%). .40 — AEC/NS/AGC вкл, micGain 150; перед живым тестом убедиться, что
  ТВ реально слышен (`monitor_present=1`/шум), и что выбран именно «Echo Cancellation Source».

### 11.3. Геймпад Logitech F310 и ввод (.250) — отчёт `gamepad-report.md`

- **F310 в Linux — PASS:** `046d:c21d` F310 [XInput Mode] на `/dev/input/event21` и `js0`,
  udev `ID_INPUT_JOYSTICK=1`, `ID_BUS=usb`, `ID_MODEL=Gamepad_F310`, драйвер `xpad`; evdev
  11 кнопок (A/B/X/Y, LB/RB, Back/Start/Guide, L3/R3) и 8 осей (X/Y/RX/RY −32768..32767,
  Z/RZ 0..255, HAT0X/Y −1..1), `EV_FF` есть; в покое нажатий/событий нет; `link-input --check`
  → `ready`; устройств `CRAFTCODE LINK Gamepad` до тестов не было — конфликта нет.
- **LINK .250 (свой инстанс `gpad1`, trusted-клики через `Input.dispatchMouseEvent`) — PASS:**
  «Настройки → Геймпады → Проверить свой геймпад» (`#localPadToggle`) открывается; без устройства
  «Нет устройств»/«Подключите геймпад и нажмите на нём кнопку». После hotplug (создание
  uinput-геймпада) Chromium показал и F310 (`standard`, 17 кнопок, 4 оси, `dual-rumble`), и
  uinput-геймпад; панель: `LT 0% · RT 0% · L 0.00 / -0.00 · R 0.00 / -0.00`, схема `generic`
  «1·2·3·4» (F310 не распознаётся как Xbox), «Проверить вибрацию» → `playEffect` `complete`,
  подсказка «Проверка вибрации завершена.». «Проверка управления» (`#openInputLab` в пейне
  «Трансляция»): «Геймпад 1», вкладки Геймпад/Клавиатура (104 клавиши ANSI), редактор профиля
  (`#inputCustomize`) открывается (По умолчанию; #1..#4; «Стик → стрелки»; Влево/Вверх/Вправо/
  Вниз/Пробел/Enter/Home/End), привязки не менялись.
- **uinput-геймпад — PASS:** setup `{"mode":"pad","slot":1}` → `ready`, устройство
  `CRAFTCODE LINK Gamepad` (`1209:0003`) на `event22/js1`, 10 кнопок, 8 осей, без `EV_FF`;
  кадры `[mask,lx,ly,rx,ry,lt,rt]` проверены чтением evdev (A/B/X/Y/LB/RB/Back/Start/L3/R3, оси,
  триггеры, D-pad через HAT0X/Y); EOF → `neutral`, rc 0, устройство исчезает; SIGKILL — тоже;
  `mode=xbox` → `ready xbox 0`; битый кадр → `neutral`+`input`; F310 (`event21/js0`) не затронут.
  LINK/Chromium видит виртуальный геймпад: в «Проверить свой геймпад» значения/подсветка
  реагируют на кадры, при отключении — «Геймпад отключён. Запустите проверку заново.»; в
  Input Lab — `#1 + L →↑`.
- **NOT TESTED:** физические нажатия кнопок/осей/триггеров/D-pad F310, физическая вибрация,
  первое обнаружение F310 обычным нажатием (без uinput-hotplug), ввод клавиш в Input Lab,
  «Проверить свой геймпад» на .40 (геймпада нет), вибрация виртуального геймпада (нет EV_FF).
- **Remote Play E2E .40→.250 через UI — BLOCKED/NOT AUTOMATED:** нужны спаренные аккаунты в
  комнате, запущенная игра на хосте, Wayland-пикер окна и ручное согласие; чек-лист — в
  `gamepad-report.md` §5.

### 11.4. QA приёмки: A-03, A-08, регресс, `npm test` — отчёт `qa-report.md`

Отдельная пара `qa6` (.250, установленный пакет, CDP 9232) ↔ `qa-win` (.40, `run-win`, 9335),
профили созданы через UI (`QA-Linux`/`QA-Win`), LAN-обнаружение ~15 с, знакомство через
`direct({op:'add',value:peerId})` + `answer`, `state=friend`, `online=true`.

- **A-03 группы — PASS:** создание через UI `#groupCreate` (`QA Group 30.12`), 2 канала (текст/
  голос), приглашение `group-invite` → UI «Принять» на .40 (`role=member`), текст L→W и W→L
  (`group-send`/`group-history`, обе стороны в `#groupLog`), файлы L→W и W→L через
  `offerSelectedFile` + «Скачать»: `status=saved`, 27 Б, SHA-256 `b1621e53…` и `432861c2…`
  совпали; фильтр/счётчик `1/2 → 2/2`, участники «2 / 2», выход (`group-leave`) и отказ доступа
  `group-open` после выхода. NOT TESTED: 32 участника/24 канала, квоты 64 файла/256 МиБ,
  передача владения, файлы >32 МиБ, отзыв прав, недоступность владельца.
- **A-01/A-02, A-06, A-07 (регресс) — PASS:** профили через UI, дружба/онлайн; личный чат
  туда-обратно; личные файлы L→W/W→L 24 Б, SHA-256 `db9f8030…`/`afa49b34…` совпали; диагностика
  на обеих сторонах: 8 событий, 1 маркер, `dropped:0`, ZIP 5 файлов, `complete:true`, 4/4
  SHA-256, redaction 0 вхождений `/home/...`, `Users`, LAN-подсети, `CCF1:`/`CL1:`/`LINK1:`.
  A-05 (демонстрация экрана) — PASS прошлой сессии, код не менялся.
- **A-08 — PASS с ограничением:** RU↔EN через UI `#displayLanguage` (подписи Settings/My profile/
  Friends/Add friend/Create group/Play together/LINK help и обратно), `en` сохраняется после
  рестарта обеих сторон (`html lang=en`, `localStorage['craftcode.language']=en`), возврат `ru`.
  Клавиатура: `#settingsDialog` Esc закрывает; Tab по вкладкам, Enter открывает; `#peerCallDialog`
  Esc отклоняет вызов. Ширины 360/768/1280/1920 (`Emulation.setDeviceMetricsOverride`):
  `scrollWidth == innerWidth`, ключевые элементы видимы, overflow нет. Справка: `#networkHelpBtn`
  → поиск «микрофон» → 5 статей, 17 статей, 6 примеров. Точное написание `Shift+Ё` (без пробелов),
  `Wintun`, `SmartScreen` и абсолютные пути Windows в отрендеренном тексте **не найдены**, но
  остались Windows-инструкции: `Windows` 45 вхождений, `XInput` 13, `VIIPER` 7, «Проводник» 2,
  а также оверлей `Shift + Ё` (с пробелами; `help-content.mjs` строки 7, 42–44, 257) и «Включить
  игровую сеть Windows» (строки 198, 204) — честное ограничение (Linux-модель: TUN, uinput/evdev,
  PipeWire monitor; `docs/LINUX_RU.md` обновлён). NOT TESTED: `#playDialog` в активной комнате,
  ролики/субтитры, экранный диктор, высокая контрастность.
- **`npm test` — PASS (0 fail):** .250 (ветка `feature/linux-port` @ `fe341d0`): **tests 1281,
  pass 1266, fail 0, skipped 15**, ~126 с; .40 (`run-win`): **tests 1281, pass 1276, fail 0,
  skipped 5**, ~153 с.

### 11.5. Сводная таблица статусов (автономная сессия)

| Проверка | Статус | Основание |
| --- | --- | --- |
| A-04 звонок с реальными микрофонами, байты/метрики в обе стороны | **PASS** | 64.3–64.4 кбит/с, маскирование 0%, джиттер 0–3 мс, буфер 41.5–57.1 мс, UDP, RTT 2–12 мс; сигнал .40→.250 в мониторе HDMI .250 |
| A-04 захват «Echo Cancellation Source», diag ZIP, mute/deafen/leave, очистка потоков, повторный звонок, отказ | **PASS** | source-output → source 37; ZIP 12 событий/complete/redaction 0; потоки исчезают; отказ «Вызов отклонён.» |
| A-04 живой голос, акустический ERLE в звонке | **NOT TESTED / BLOCKED** | нет человека; ТВ HDMI не слышен (`monitor_present=0`), raw не реагирует на шум в HDMI; фон echo-cancel 18.6 дБ — не ERLE |
| A-04 сохранение настроек звука через рестарт | **PASS** | .250: Echo Source/AEC off/NS on/AGC off/gain 150; .40: Realtek/AEC-NS-AGC on/gain 150 |
| F310: Linux evdev/js0/udev, UI «Проверить свой геймпад»/Input Lab (покой) | **PASS** | 11 кнопок/8 осей, `ID_INPUT_JOYSTICK=1`; F310 `standard`, 17 кнопок/4 оси, `dual-rumble`, `playEffect` complete |
| F310: физические нажатия/вибрация; .40 без геймпада | **NOT TESTED** | нет человека/устройства |
| uinput-геймпад `CRAFTCODE LINK Gamepad` (создание/кадры/EOF/SIGKILL/UI) | **PASS** | `1209:0003` event22/js1, 10 кнопок/8 осей, кадры → evdev, EOF/SIGKILL → исчезает, F310 не затронут |
| Remote Play E2E .40→.250 через UI, реакция игры | **BLOCKED / NOT TESTED** | нет спаренных аккаунтов в комнате/игры/человека; чек-лист в `gamepad-report.md` §5 |
| A-03 группы (создание/приглашение/текст/файлы/выход) | **PASS** | SHA-256 `b1621e53…`/`432861c2…`; отказ доступа после выхода |
| A-03 квоты/32 участника/владение/>32 МиБ | **NOT TESTED** | объёмный прогон не входил |
| A-01/A-02/A-06/A-07 регресс | **PASS** | дружба/онлайн, чат, файлы SHA-256 `db9f8030…`/`afa49b34…`, diag ZIP `complete:true`, redaction 0 |
| A-08 RU↔EN/рестарт, клавиатура, ширины 360–1920, справка | **PASS с ограничением** | подписи EN/RU, `html lang=en` после рестарта; Esc/Tab/Enter; overflow нет; Windows-инструкции в справке (XInput/VIIPER/Проводник) остаются |
| A-08 `#playDialog` в комнате, ролики/субтитры, диктор | **NOT TESTED** | вне объёма автоматизации |
| `npm test` .250 / .40 | **PASS** | 1281 tests, 0 fail (1266/1276 pass, 15/5 skip) |

### 11.6. Чек-лист владельца для живого теста

1. **ТВ/звук .250:** включить ТВ и убедиться, что звук HDMI слышен (сейчас ELD `monitor_present=0`,
   в комнате тишина); при необходимости — правильный вход/громкость.
2. **.250 «Проверить микрофон»:** сказать фразу на «Echo Cancellation Source» (AEC выкл/NS выкл/
   AGC выкл, micGain 100–200 — см. §12), услышать запись; затем звонок .40↔.250 живым голосом —
   оценить ERLE/эхо на .250, сравнить с сырым USB-микрофоном.
3. **.40 «Проверить микрофон»:** живая речь, ожидаемый уровень −32…−12 dBFS (в тишине −46…−58);
   в звонке оценить фон/эхо/AGC и проверить задержку после длительного mute (наблюдение: буфер
   400–620 мс; в чистом звонке с коротким mute 40–80 мс).
4. **F310 .250:** «Настройки → Геймпады → Проверить свой геймпад» — нажать кнопки (A→1, B→2,
   X→3, Y→4, LB/RB, LT/RT %, Back/Start, L3/R3, D-pad, стики), «Проверить вибрацию» (короткий
   импульс); «Проверка управления» → «Настроить»; затем Remote Play .40→.250 по чек-листу
   `gamepad-report.md` §5 (в игре проверить ввод, после завершения — устройство исчезает, F310
   остаётся).
5. **A-08:** пройти ролики/субтитры, экранный диктор, `#playDialog` в активной комнате; решить,
   что делать с Windows-инструкциями в справке (пометить Windows-only или переписать).
6. **A-03:** при желании — квоты/32 участника/передача владения/>32 МиБ.

### 11.7. Уборка, артефакты, коммит

- Убрано: тестовые инстансы `smoke6`/`gpad1`/`qa6` на .250 и `win-smoke`/`qa-win` на .40
  остановлены; их тестовые профили удалены (кроме `smoke6`/`win-smoke`, используемых парой
  стенда; профиль `default` владельца не трогался); SSH-туннели закрыты; временные скрипты в
  `/tmp` и `/tmp/*.raw`, `/tmp/qa-pink.wav` удалены; `ydotoold` не запускался; системные пакеты
  не ставились; конфиги PipeWire/портал не менялись.
- Артефакты: `artifacts-20261230-tests/{audio-report.md, gamepad-report.md, qa-report.md, ...}`.
- Секреты/карточки/пароли в отчёты и доки не записывались; redaction проверен.
- Коммит с обновлением `docs/LINUX_ACCEPTANCE_RU.md`, `docs/LINUX_PORT_PROGRESS_RU.md`,
  `docs/LINUX_RU.md` — в `feature/linux-port` (см. `git log`); `main` не трогался; пуш — в форк
  `Dantes1412/CRAFTCODE-LINK` (если доступен из окружения).

## 12. Remote Play и голос — 01.01.2027 (владелец, живая проверка)

### 12.1. Remote Play .40 (хост) ↔ .250 (гость), живая игра HoMM3 HotA/HD — подтверждено владельцем

Владелец проверил изменения в живой игре и подтвердил: «Работает».

- **Реальный ввод мыши (хост .40):** добавлен `native/play/realinput_windows.go` — `SendInput`
  двигает системный курсор в экранные координаты клиента окна и шлёт L/R down/up и колесо;
  `native/play/turn_windows.go` (`realMouse`, ветка в `emit`: move/press только при проверенном
  активном целевом окне, release — всегда), `native/play/main_windows.go` (`realMouse: true`).
  Клавиатура/текст остались на оконных сообщениях. Причина: HoMM3 HotA/HD читает реальный курсор,
  а не координаты `WM_*`, поэтому правый клик гостя попадал в физический курсор хоста.
  `link-play.exe` пересобран кросс-сборкой Go 1.27 (`GOOS=windows`), Go-тесты `play.test.exe` — PASS.
- **Пауза вместо отзыва хода при сворачивании/потере фокуса гостем:** `src/play/session.cjs`
  (`retain` принимается в фазах `offered`/`waiting`/`starting` у гостя, у хоста — `offered`/`waiting`);
  `src/renderer/play-panel.mjs` (`suspend`: при `view`/`focus`/`manual` и `!retain` пробует
  `op: 'pause'`, `stop` — только если сессия отклонила pause). JS-тесты `play-*` — PASS.
- **Курсоры (вариант 1 — один игровой курсор + плашка имени):** `src/renderer/play.css`
  (`#playSurface[data-pointer=true]{cursor:none}`), `src/play/overlay.cjs` (`point()` рисует только
  имя и только при `namedCursor`), `src/play/cursor.cjs` (fade 2600 мс), `src/play/cursor.html`,
  `src/play/cursor-preload.cjs`, `src/renderer/cursor.css` (без стрелки svg; `.link-dot>svg`
  24×26 возвращено), `src/renderer/play-view.mjs` (`#playDot` — только имя, 2600 мс, без стрелки).
- **WGC:** попытка `IsCursorCaptureEnabled(false)` в `native/wgc/capture.cpp` убирала курсор HoMM3 HD
  (игра рисует курсор системным) — откат к штатному захвату курсора; `link-wgc.node` пересобран
  (193 024 Б, sha256 `12ceb57e…`).
- Стенд проверки: .40 — установленная LINK, `link-play.exe` sha256 `92cb3204…`, `link-wgc.node`
  sha256 `12ceb57e…`; .250 — `dist/linux/craftcode-link` с патченными JS (`craftlink-patched`).
  На обеих машинах стоят ручные копии с бэкапами `*.orig-0.9.2` / `*.bak-craftlink-20270101` —
  после коммита нужна штатная пересборка пакетов.

### 12.2. Голос на .250 — «хриплый/технический» голос (найдено владельцем)

- Причина — «Подавление шума» (NS) Chromium (`noiseSuppression=true`) на моно-USB-микрофоне
  JMTek `0c76:161e` через `echo_cancel_source`; echo-cancel и усиление ни при чём (при выключенном
  NS голос сразу живой).
- Отдельно: при системном захвате USB 100% (ALSA Mic 496, +31 дБ) и `micGain≈197` громкая речь
  упирается в лимитер LINK (`DynamicsCompressor` в `src/renderer/audio.mjs`) → «технический» звук;
  лечится micGain 100–125 (или захват 70–85% + micGain 150–200).
- Актуальные настройки .250: устройство «Echo Cancellation Source», AEC выкл, NS выкл, AGC выкл,
  micGain 100–200, системный захват USB 70–100%. Прежняя рекомендация «NS вкл» в §11.2/§11.6
  и `docs/LINUX_RU.md` устарела и исправлена в этом коммите (историю §11.2 не переписываем).
- Живой голос в звонке .40↔.250 и акустический ERLE по-прежнему **NOT TESTED** (см. §11.5–§11.6):
  нужен человек у ТВ и слышимый HDMI-выход (`monitor_present=1`).

### 12.3. Что осталось после 01.01.2027

1. Закоммитить изменения Remote Play (`native/play/*`, `src/play/*`, `src/renderer/*`,
   `native/wgc/capture.cpp`) в `feature/linux-port`; на .250 рабочая копия зеркальна, `dist/` — не
   коммитить. Локальный `repo-src` — источник правды.
2. Прогнать полный `npm test` на .40 и .250 после этих правок (ранее прогонялись только Go-тесты и
   `play-*`); при желании добавить юнит-тесты на `realMouse`/suspend-pause (сейчас в `tests/` их нет).
3. Пересобрать штатные пакеты (`pack:win` для .40, `dist`/PKGBUILD для .250) — убрать ручную
   раскладку бинарников/JS и предупреждения целостности в «Диагностике» .40.
4. Обновить справку LINK (RU/EN) под поведение курсора (локальный скрыт над игрой, плашка имени
   2.6 с) и паузу при сворачивании, если текущие тексты описывают старое поведение.
5. Остальное — чек-лист владельца §11.6 (живой голос/ERLE, F310 нажатия/вибрация, A-08, A-03
   квоты, LAN-матч, AI-провайдер на .40, udev `uaccess`).

## 13. XInput: до четырёх геймпадов и кнопка отключения драйвера — 02.01.2027

### 13.1. Спайк B0: почему одновременно работал только один виртуальный геймпад

- VIIPER v0.10.3 xbox360 жёстко задаёт USB-серийник `296013F` (`device/xbox360/device.go`):
  второй `link-play` с VIIPER получает тот же PnP instance ID `USB\VID_045E&PID_028E\296013F`
  и не подключается (`ready xbox` не приходит, helper печатает `unreleased\nxbox-unavailable`).
  Проверено на .40 (2 helper-процесса).
- ViGEmBus 1.22.0 (драйвер 1.21.442.0) выдаёт устройствам уникальные серийники 1..16
  (`USB\VID_045E&PID_028E\01..`): параллельные `link-play`-сессии дают разные слоты XInput.
- Ветка ViGEm в `native/play/xbox_bus_windows.go` была сломана: `IOCTL_XUSB_GET_USER_INDEX`
  в ViGEmBus 1.22 не возвращает данные (Size/SerialNo приходят, UserIndex остаётся 0xFFFFFFFF,
  received=0) → `requestUntil` возвращал EIO и грант отменялся (`unreleased`). Исправлено: слот
  выводится из изменения free-маски XInput (`xboxSlotFromMask`: ровно один занятый слот), наличие
  подтверждается через XInput (`presentAt`).
- `selectXboxBus` предпочитает проверенный ViGEmBus (service/HWID/хеш `b6d6fa…`), VIIPER
  остаётся fallback для ПК без ViGEmBus (тогда одновременно доступен один геймпад).

### 13.2. Multi-XInput (несколько геймпадов одновременно)

- `src/play/session.cjs`: `offer()` разрешает XInput-грант, если все активные гранты — XInput и
  место свободно (лимит 4); `allowed` (очередь), recovery, не-XInput режимы и дубли мест
  блокируют. Общий ref-counted lease `--power-hold` на все XInput-гранты (`xboxPower`).
- `src/play/ipc.cjs`, `xbox.cjs`: `xboxPanel.valid` разрешает пробу при активных XInput-грантах;
  `canOffer` — свежий probe со свободными слотами (free-маска).
- `play-panel.mjs`, `play-xbox.mjs`: режим XInput выбирается при активных XInput-грантах, слоты
  `[2,3,4,1]` минус занятые, плашка «XInput активен: N из 4 · игроки», понятные отказы; при
  смене друга согласие сбрасывается и probe повторяется.
- Тесты: `tests/play-multi-xbox.test.cjs` (5 тестов: multi-offer, очередь/recovery, общий lease,
  unhealthy lease, `xboxPanel`), Go `TestXboxSlotFromFreeMask`; `npm test`: .40 (run-win) 1281
  тест / 0 fail, .250 — 0 fail.
- Стенд .40 (реальные `openDevice`+`link-play.exe`+ViGEm): три `link-play` одновременно дают
  XInput-слоты 1, 2, 3 (`045E:028E\01…03`) — вместе с физическим GPX (слот 0) это 4 геймпада;
  отзыв одного гранта не трогает остальные; `Ctrl+Shift+F9` (stopAll) снимает все; kill
  `link-play` освобождает слот за ~1 мс (≤1–3 с). Подробности в §13.4.

### 13.3. Кнопка «Принудительно отключить драйвер»

- Native: `native/play/internal/padpower/driver_windows.go` — `ForceOff/ForceOn/DriverState`:
  переключает проверенный ViGEmBus root device (`ROOT\SYSTEM\…`, по service `ViGEmBus`, HWID
  `Nefarius\ViGEmBus\Gen1` и SHA-256 драйвера) и контроллер usbip-win2 (через
  `CM_Disable_DevNode` без требования простоя; в автоматическом режиме — маркер `forced` в
  регистрации, чтобы служба не разбудила драйвер; `--power-hold`/`Info()` при этом блокируются).
  Дополнительно ставится постоянный маркер `HKLM\SOFTWARE\CRAFTCODE LINK Playtest\XInputForced`
  (пишет/снимает только elevated care exe): пока он стоит, `DriverState` → `forced`, probe →
  `xbox-disabled`, XInput-офферы отклоняются в UI и main.
- `link-pad-care.exe --off/--on <lang> <sid>` — подтверждение MessageBox на elevated стороне;
  `link-play.exe --driver-state`, `--driver-off-ru|en`, `--driver-on-ru|en` (запуск care exe через
  ShellExecuteExW runas, careHash-пиннинг, без проверки защищённых игр). Пробы возвращают
  `xbox-disabled`, `--usbip-check` → `disabled`.
- JS: `src/play/driver.cjs` (`checkDriver/driverCommand/driverControl`: подтверждение →
  `stopInputs` → ожидание релиза (≤3 с) → elevated helper → повторная проверка состояния),
  IPC `play-driver` (main), блок «Драйвер XInput» в «Настройки → Геймпады» (статус, кнопка
  «Принудительно отключить драйвер» / «Включить обратно»), кнопка «Отключить XInput» в плашке
  комнаты и в оверлее хоста (привязана к текущим XInput-грантам).
- Тесты: `tests/play-driver.test.cjs` (состояния, команды, порядок stop→settled→command,
  busy/отмена/подмена состояния, привязка кнопки оверлея к грантам).
- E2E с реальным UAC на .40 — статус в §13.4.

### 13.4. Стендовая проверка на .40 (02.01.2027)

- **Multi-XInput (`PlaySession` + реальный `openDevice`/`link-play.exe`, `run-win`):** 3 виртуальных
  пада одновременно — XInput-слоты 1, 2, 3 — плюс физический GPX (слот 0) = 4 геймпада; маска
  XInput 1000 → 1100 → 1110 → 1111; все три гранта активны, отзыв одного оставляет два (1011),
  `stopAll` снимает все (1000); kill `link-play` освобождает слот за ~1 мс (≤1–3 с).
  PnP: `USB\VID_045E&PID_028E\01…03` с уникальными серийниками ViGEm.
- **Кнопка (реальные UAC + диалог подтверждения `link-pad-care.exe`):**
  - `--driver-off-ru` → `ok`: `--driver-state` → `forced`, `--adapter-check` → `xbox-disabled`,
    `--usbip-check` → `disabled`; в PnP оба устройства `Error/22` (контроллер usbip-win2 и корневой
    ViGEmBus отключены сразу); маркер `XInputForced=1` в `HKLM\SOFTWARE\CRAFTCODE LINK Playtest`.
  - `--driver-on-ru` → `ok`: `enabled`, `xbox-ready 14`, `usbip-check ready`; оба устройства `OK/0`,
    маркер снят. После цикла «отключить → включить» multi-XInput (3 пада = 4 игрока) снова PASS.
  - Отмена UAC или диалога → `cancelled`, состояние и драйверы не меняются.
  - Если рядом с ViGEmBus остаётся занятый дочерний PnP-объект (зависший тестовый пад), Windows
    ставит постоянный флаг отключения и `DN_NEED_RESTART`: устройство работает до перезагрузки и
    включить его до неё нельзя («устройство ожидает перезагрузки»). После перезагрузки оно
    стартует отключённым, и «Включить обратно» возвращает его живым (`CM_Enable_DevNode`).
    На чистой системе (после перезагрузки) отключение и включение обоих драйверов происходят сразу.
  - Пока драйверы отключены, маркер `XInputForced` закрывает XInput в LINK (probe →
    `xbox-disabled`, офферы недоступны в UI и main), даже если Windows отложила отключение
    ViGEmBus до перезагрузки. Активные пады снимаются сразу (stopAll до переключения).
- **Тесты:** `npm test` на .40 (`run-win`): 1286 тестов, 0 fail, 5 skipped; на .250 (Linux): 1291
  тест, 0 fail, 15 skipped. Go на .250: `go vet`, компиляция тестов и playtest-сборка
  (`link-play.exe` sha256 `dfa157e5…`, `link-pad-care.exe` sha256 `ef1486c2…`) — без ошибок.

## 14. Виртуальные геймпады на Linux (uinput, до 4) и кнопка отключения — 02.01.2027

Основание: `artifacts-20261230-tests/plan-linux-multi-gamepad-20270102.md`,
`contract-linux-gamepads-20270102.md`. База: `repo-src` `feature/linux-port` @ `17f2577` (0.9.3),
стенд `.250` (Omarchy/Wayland, kernel uinput, F310) ↔ `.40` (Win10, `run-win`).
Цель: Linux-хост предлагает гостям «Виртуальный геймпад» (uinput) до 4 одновременно (места
P1–P4) с паритетом UX Windows-мульти-XInput и аварийным «Отключить геймпады» ↔ «Включить
обратно» без root и без выгрузки модуля `uinput`.

### 14.1. L0 спайк на .250

- 4 одновременных `link-input` (`slot` 1..4, `mode:"pad"` + `virtualXbox:true`/`mode:"xbox"`) →
  4 устройства `CRAFTCODE LINK Gamepad #1..#4` с отдельными `eventN`/`jsN` (`event22–25`,
  `js1–4`), `ID_INPUT_JOYSTICK=1`, ACL `user:omarchy:rw`; события evdev приходят строго в свой
  слот (crosstalk PASS).
- SDL2 видит 4 виртуальных пада + физический Logitech F310 = 5 устройств: `SDL_JoystickOpen`
  ok, `SDL_IsGameController=1`; GUID/имена различаются (одинаковые имена больше не проблема —
  уникальные `#N`).
- `kill -9` одного helper'а → его устройство исчезает, остальные живы; EOF → helper печатает
  `neutral`, устройство исчезает; `lsmod`: `uinput` до/после на месте (модуль не выгружается).
- Ограничения спайка: `dmesg` без `sudo` недоступен (журнал ядра не снимался); Steam в
  неинтерактивной сессии не запущен — Steam Input не проверялся; реальная игра
  Brotato/Proton требует ручного участия на графической сессии (NOT TESTED).

### 14.2. L1 native `native/linux-input` (helper 1.1.0)

- `helperVersion` = **1.1.0**; имя uinput-геймпада `CRAFTCODE LINK Gamepad #N` (N = slot 1..4),
  `vendor 0x1209`, `product 0x0003`; receipt `ready xbox <slot-1>` сохранён; поддержаны
  `mode:"pad" + virtualXbox:true` и `mode:"xbox"`; `slot` 1..4 (slot 5 — отказ).
- Сборка на .250: `bin/linux/link-input`, размер **2625696 байт**, sha256
  `f586397fc72815b6c0273ac159a8960f067460f00e080d56c1cb72c4f1f2653b`;
  `--version` → `craftcode-link-input 1.1.0 linux/amd64`, `--check` → `ready`.
- Go: `go vet` чисто, `go test -count=1 ./...` — **PASS (10 тестов)** (`parseSetup` pad/xbox
  slot 1..4, slot 5 отказ, `gamepadSpec`, receipt `ready xbox`).
- Вибрация (`EV_FF`) не добавлялась (в Windows-профиле гостя фидбек тоже не пробрасывается).

### 14.3. L2 JS-ядро

- `src/play/xbox.cjs` `checkXbox` (Linux-ветка, без спавна `link-play.exe`): `forced` →
  `{state:'xbox-disabled'}`; `available().ok` → `{state:'ready', free:15}` (маску свободных
  мест P1–P4 подменяет `ipc.cjs`); `reason:'helper-missing'` → `xbox-missing`;
  `reason:'permission'` → `permission`; `reason:'missing'`/иное → `xbox-unavailable`;
  невалидная цель/abort → `null`. `xboxPanel` получил `gate` (и `enabled`): `canOffer`
  дополнительно требует `gate()`; исключение в `gate` → `false`.
- `src/play/driver.cjs` (Linux-ветка, Windows 1:1): состояния `forced` (маркер-файл) /
  `enabled` (`available().ok`) / `blocked` (`permission`) / `absent` (нет хелпера или
  `/dev/uinput`). `off`: `confirm` → `stopInputs()` → `settled()` (≤3 с) → атомарная запись
  маркера `<userData>/xbox-disabled` (временный файл `wx` `0600`, `fsync`, `rename`, каталог
  `0700`) → verify `forced`. `on`: `confirm` → удалить маркер → verify. Без root/UAC и без
  выгрузки `uinput`. `linuxForced(markerPath)` экспортируется.
- `src/main.cjs`: `xboxMarker = <userData>/xbox-disabled` (только Linux); `driverSetup` с
  `platform:process.platform`, Linux-гейт `enabled`; `xboxGate` =
  `!linuxForced(marker) && available().ok`; `notify` вызывает `play.xboxReset()`.
- `src/play/ipc.cjs`: Linux free-маска 0..15 по активным `xbox`-грантам (бит 0 = P1 … бит 3 =
  P4, включая offered), `xboxPanel` с `gate`, метод `xboxReset()`. Маркер переживает
  перезапуск LINK: probe → `xbox-disabled`, офферы блокируются в UI и main.

### 14.4. L3 UI / тексты / справка

- `play-panel.mjs`: на Linux режим называется «Виртуальный геймпад» (вместо «Геймпад XInput»),
  плашка «Геймпады активны: N из 4 · P2 — Имя · Геймпад #2», кнопка в комнате «Отключить
  геймпады»; подсказки/отказы без XInput/Windows, с предупреждением «только для локальных
  игр без античита».
- `play-xbox.mjs`: Linux-тексты состояний `ready` (свободно мест N из 4), `permission`
  («Нет доступа к /dev/uinput… Настройки → Геймпады»), `xbox-missing`, `xbox-unavailable`,
  `xbox-disabled`, `full`; кнопка «Настройки геймпадов» видна для проблемных состояний.
- `play-adapter.mjs` + `index.html`: на Linux карточка «Драйвер XInput» и Windows-блок
  скрыты; показан блок `#virtualPadCard` «Виртуальный геймпад (uinput)»: статус
  `enabled`/`blocked`/`absent`/`forced`, «Проверить», «Отключить геймпады» ↔ «Включить
  обратно», udev-правило `uaccess` (и предупреждение не добавлять пользователя в группу
  `input`), предупреждение про локальные игры без античита.
- `src/renderer/l10n/en.json`: новые статические строки переведены (RU→EN), существующие не
  сломаны. `src/renderer/help-content.mjs`: статья `play` дополнена Linux-абзацами в RU и EN
  (до 4 геймпадов, кнопка отключения, udev `uaccess`, Wayland-ограничения, Steam Input/Proton,
  локальные игры без античита); Windows-тексты сохранены.

### 14.5. L4 тесты и E2E

- Unit на .40 (локально): `tests/linux-xbox.test.cjs` — 3 pass; `tests/play-driver-linux.test.cjs`
  — 7 pass; существующие `play-driver` — 5, `play-xbox` — 7, `play-multi-xbox` — 5,
  `linux-input` — 13; все 0 fail.
- Baseline полного `npm test` до правок 0.9.4 (02.01.2027): `.40` — tests 1291, pass 1286,
  fail 0, skip 5; `.250` — tests 1291, pass 1276, fail 0, skip 15.
- E2E реального `bin/linux/link-input` и `/dev/uinput` на .250 (скрипт
  `artifacts-20261230-tests/e2e-linux-xbox-20270102.cjs`): baseline `.250` repo (JS 17f2577) —
  23 PASS / 0 FAIL / 3 SKIP; WIP JS B-части (overlay) — 44 PASS / 0 FAIL / 0 SKIP (A 23 + B 21:
  driver off/on/cancel, маркер 0600, `xbox-disabled`, блокировка оффера, `uinput` не выгружен).
- **Финальные числа (02.01.2027):**
  - полный `npm test` на .40 (Windows, `run-win`): tests 1330, pass 1325, fail 0, skip 5 (137 с)
  - полный `npm test` на .250 (Linux, зеркало `repo-src`): tests 1330, pass 1315, fail 0, skip 15 (123 с)
  - финальный E2E на .250: **48 PASS / 0 FAIL / 0 SKIP** (реальный `link-input` 1.1.0 и `/dev/uinput`: 4 пада, отзыв одного, `stopAll`, `kill -9`, EOF, SDL2 4 виртуальных + F310, `off/on` с маркером 0600 без root и без выгрузки `uinput`, блокировка оффера; UI-smoke на .250: `enabled` и `forced` после перезапуска, ошибок рендерера нет). Реальная игра Brotato/Proton, Steam Input и смешанная пара `.250↔.40` через UI — NOT TESTED (нужно ручное участие).

### 14.6. L5 релиз 0.9.4 / коммиты / пуш

- Версия `0.9.4` в `package.json` и `package-lock.json` (оба места корневого пакета);
  `docs/LINUX_RU.md` §4.2, `docs/LINUX_PORT_PROGRESS_RU.md` §14, `README_RU.md`/`README.md`
  (раздел Remote Play), справка RU/EN.
- Коммиты в `feature/linux-port` (отдельно: L-native, L-JS/UI, docs/release); пуш в fork
  `Dantes1412/CRAFTCODE-LINK` (в origin `CRAFTCODE-CJD` не пушить).
- Хэши коммитов: ``6b7b38e` (native 1.1.0), `757249d` (JS/UI/tests), этот docs/release-коммит`
- Уборка: временные скрипты/логи/маркеры, остановленные `link-input`, чистый `git status`;
  синхронизация `repo-src` ↔ `.250` (и `run-win` для .40 при необходимости).

### 14.7. Ограничения и что осталось

- **Реальная игра (Brotato/Proton, 3–4 игрока), Steam Input и смешанная пара `.250 ↔ .40`
  через UI — NOT TESTED** (нужно ручное участие на графической сессии; если будет проверено —
  дописать факт). Steam Input/Proton могут перехватывать или скрывать uinput-пады.
- Только локальные игры без античита: виртуальный геймпад виден системе и другим приложениям.
- Wayland: пауза по потере фокуса не работает — только ручная остановка, `Ctrl+Shift+F9`,
  закрытие LINK или блокировка экрана; оверлея на Linux нет (кнопка только в комнате и
  «Настройки → Геймпады»).
- `dmesg` без `sudo` на .250 недоступен; вибрация (`EV_FF`) для Linux-виртуальных
  геймпадов не реализована (передача вибрации хоста на физический пад гостя через
  XInput добавлена отдельно, см. §15.4); udev `uaccess` нужно установить один раз (иначе `blocked` после
  перезагрузки); одинаковые имена решены уникальными `CRAFTCODE LINK Gamepad #N`.
- `/dev/uinput` ACL: не добавлять пользователя в группу `input` (доступ ко всем устройствам
  ввода); правило `uaccess` — в `docs/LINUX_RU.md` §4.2.

## 15. 02.01.2027 (вечер): безопасный XInput + uncertain-фикс + DXGI-захват + вибрация гостю

Рабочая копия `repo-src` (`feature/linux-port`, до коммита; чужие незакоммиченные правки
не откатывались). Стенд проверки: `.40` (Windows x64), `node scripts/check.cjs` и
фокусные Node-тесты.

### 15.1. Безопасный XInput по умолчанию и диагностика драйвера

- **Решение — XInput off по умолчанию.** Добавлен локальный гейт
  `src/play/xbox.cjs` (`xinputStore`, `xinputControl`): файл `xinput.json` в
  `userData` (`0600`, атомарная запись), значение `enabled:false` при отсутствии
  файла. Пока настройка выключена, `xboxPanel` не запускает пробу и не разрешает
  оффер; плитка «Геймпад XInput» в «Играть вместе» скрыта, хост отклоняет
  предложения XInput. Включение — явное действие владельца в
  «Настройки → Геймпады» → «Разрешить XInput на этом ПК»; при активных
  XInput-грантах или незавершённом освобождении выключение отказано
  (`state:'active'`), чтобы не ронять чужие контроллеры. Блок «Backend, версии и пути»
  (`adapterInfo`) показывает выбранный backend (VIIPER + usbip-win2 /
  совместимый ViGEmBus), состояние драйвера, режим, свободные слоты XInput,
  версии и пути к `link-play.exe` и `viiper.exe`; «Проверить ещё раз» повторяет
  только чтение. Кнопка «Удалить компоненты и usbip-win2» удаляет копию VIIPER
  и запускает подписанный деинсталлятор usbip-win2 через elevated PowerShell/UAC
  (`--usbip-check`, проверка подписи, отказ при `forced`, активных грантах,
  звонке, игровой LAN и передаче файлов); LINK не удаляет ViGEmBus.
- В оффере/приглашении XInput и в согласии гостя добавлены предупреждения про
  античит и видимость виртуального Xbox 360 для системы и других приложений;
  «Отключить XInput» в комнате и оверлее ведущего снимает активные гранты.
- Строка гранта уточнена до «Геймпад XInput · #N (виртуальный)»; до 4
  одновременных XInput-геймпадов на местах P1–P4, физический пад ведущего
  занимает один из четырёх слотов (повторение и закрепление §13.2).

### 15.2. Uncertain-фикс освобождения ввода

- `src/play/session.cjs`: `trackClose` принимает `proof={verified,failed}`.
  Неудачное завершение хелпера **до** подтверждения живого устройства
  (`ready xbox`) больше не отравляет сессию состоянием `uncertain`; только
  устройство, которое уже подтвердило ввод и не подтвердило освобождение,
  блокирует новые приглашения. Понятный текст: «Не удалось подтвердить
  освобождение ввода на ведущем ПК…» с предложением перезапустить LINK.
- Снять `uncertain` может только свежая успешная проба XInput при отсутствии
  активных грантов и незавершённых остановок (`freshXbox`). Добавлен
  `helperWatch` (каждые 2 с): проверяет живость PID хелперов активных грантов,
  чтобы погибший без `close` хелпер не оставил виртуальный пад.

### 15.3. Способ захвата экрана (Auto / WGC / DXGI)

- **Решение — ручной выбор DXGI вместо автоматического переключения.**
  В «Настройки → Трансляция → Способ захвата экрана» доступны
  «Авто · WGC», «WGC · окно игры» и «DXGI (совместимый)»; по умолчанию
  `auto` → WGC. DXGI Desktop Duplication подключается только по явному
  выбору (`src/game-capture.cjs`, `src/renderer/capture-method.mjs`,
  `src/renderer/game-capture.mjs`, `native/wgc/capture.cpp`): захватывает
  весь монитор игры с обрезкой по клиентской области и отрисовкой системного
  курсора, может включать окна/уведомления поверх игры, поэтому не является
  тихим fallback. При замирании кадров в полноэкранной игре (>5 с) показывается
  подсказка выбрать DXGI вручную; коды ошибок DXGI переводятся в понятные
  сообщения с предложением WGC. Отказ доступа не переповторяется другим
  backend без нового согласия.

### 15.4. Вибрация хоста → физический пад гостя

- `native/play/rumble.go` (`rumbleGate`, ~30 Гц, дедупликация, немедленный
  ноль), `native/play/xbox_windows.go`; протокол `rumble` в
  `src/play/protocol.cjs` и `src/play/device.cjs` (16-битные `lo`/`hi`,
  проверка границ); `src/play/session.cjs` пересылает вибрацию только при
  активном XInput-гранте, шлёт `0,0` перед паузой/остановкой/отзывом и
  глушит запоздалые импульсы; `src/renderer/play-rumble.mjs` и
  `src/renderer/play-panel.mjs` применяют `dual-rumble` к выбранному
  физическому паду гостя (`vibrationActuator`), сбрасывая его при остановке.
  Если игра на хосте поддерживает вибрацию, гость ощущает её на своём паде;
  пады без `dual-rumble` и виртуальные геймпады Linux (`EV_FF` не реализован)
  молча игнорируются.

### 15.5. Проверки и честные статусы

| Что проверялось | Статус | Факт |
| --- | --- | --- |
| `node scripts/check.cjs` | **PASS** | Syntax OK: 612 JS-файлов |
| Фокусные Node-тесты (`capture-method`, `play-rumble`, `play-xinput-gate`, `real-mouse`, `suspend-pause`, `play-multi-xbox`, `play-adapter`) | **PASS** | 34 теста, 0 fail |
| Справка RU/EN, первые шаги, README, чек-лист Windows-only (A-08) | **PASS (документация)** | курсор 2,6 с, пауза по сворачиванию хоста, до 4 XInput + вибрация, способ захвата; Windows-only помечены `(только Windows)` / `(Windows only)` или переписаны нейтрально |
| Живая вибрация в реальной игре (E2E .40↔гость, отклик физического пада) | **NOT TESTED** | проверен только протокол/юнит-конвейер; человека у пада не было |
| Живой DXGI-захват в Brotato (полноэкранная игра, фактические кадры) | **NOT TESTED** | нужен ручной запуск игры на графической сессии |
| UAC-деинсталлятор usbip-win2 («Удалить компоненты и usbip-win2») | **NOT TESTED** | подписанный uninstaller и elevated-путь не запускались вживую |
| Перезапись ролика «Играть вместе» (`play.mp4`/`play.jpg`/VTT) | **NOT TESTED / нужна перезапись** | изменённые экраны и Windows-only подсказки оверлея в субтитрах; штатная запись требует `LINK_FFMPEG` и демонстрационного Electron-стенда |
