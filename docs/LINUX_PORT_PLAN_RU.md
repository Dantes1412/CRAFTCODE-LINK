# План Linux-порта CRAFTCODE LINK

Дата: 30.12.2026. Ветка: `feature/linux-port` (от `main` b2dfefb) в форке
`Dantes1412/CRAFTCODE-LINK`. Целевая машина: `.250` (Arch/Omarchy 4.6.3,
Hyprland/Wayland, AMD FX-8370 x86-64-v2 без AVX2, GTX 1070 580.196.11,
PipeWire 1.6.12, `xdg-desktop-portal-hyprland` 1.5.0). Вторая машина для
кроссплатформенных тестов: `.40` (Windows 10 19045).

## 1. Архитектура и границы порта

CRAFTCODE LINK — Electron 45.2.3 + общий JS-код (`src/entry.cjs` → `src/main.cjs`,
renderer `src/renderer/*`, WebRTC, Direct/HyperDHT, группы, файлы, диагностика).
Модель сессии, транспорт, доступ к ОС и представление разделены (см. `AGENTS.md`,
`IMPLEMENTATION_CONTRACT.md`), поэтому порт сводится к платформенным адаптерам:

| Слой | Windows | Linux (цель) | Статус |
| --- | --- | --- | --- |
| Окно, UI, трей | Electron + `.ico`, Tray | Electron Wayland/XWayland, PNG-иконка; трей — StatusNotifier (P2) | окно работает; трей не проверялся |
| Профиль/ключи | `safeStorage` (DPAPI) | `safeStorage` + `gnome-libsecret`/`kwallet6`; fallback `keystore.cjs` (AES-256-GCM, ключ 0600) | **сделано** |
| Друзья/чат/файлы | Direct (TLS/HyperDHT/LAN multicast) | тот же код; LAN multicast `239.255.42.97:45864/udp` | **проверено .40↔.250** |
| Звонок/экран | Electron WebRTC + `desktopCapturer`/WGC | WebRTC + PipeWire/XDG-портал ScreenCast (`hyprland-share-picker`) | **видео проверено в обе стороны** |
| Системный звук | WASAPI loopback (`link-audio.exe`) | PipeWire monitor-source (MVP-2) | не реализовано; UI честно показывает «без звука» |
| Remote Play ввод | HIDMaestro / VIIPER / SendInput | `uinput` / `inputtino` / `evdev` (MVP-2) | не реализовано (Windows-only UI) |
| Оверлей | WGC-окно поверх игры | Wayland: ограничения композитора; X11/gamescope fallback (MVP-2) | не реализовано |
| Игровая LAN | Wintun + `link-game.exe` + route-watch | `/dev/net/tun`, `ip tuntap/route`, Go-хелперы (MVP-3) | не реализовано |
| Обновления | `Setup-x64.exe` | только вручную/пакетный менеджер; подписанные артефакты позже | отключено на Linux |
| Диагностика | `src/diagnostic-reports/*` | тот же JS; `platform:'linux'`, checksums, redaction | **проверено ZIP с обеих сторон** |
| AI-диагностика | — | ZIP → локальный `opencode`/`omarchy agent prompt` → отчёт | не реализовано (этап 4) |

## 2. Этапы

### MVP-1 — запуск на Linux (приоритет, выполнен на .250)

1. **Зависимости и сборка**
   - `mise use -g node@26` (node 26.15.1, npm 11.21.3), `npm ci`.
   - Electron 45.2.3: зеркало `npmmirror` не сработало → ручная загрузка
     `electron-v45.2.3-linux-x64.zip` через `gh-proxy.com`, проверка SHA-256 по
     `SHASUMS256.txt`, распаковка в `node_modules/electron/dist`.
   - x86-64-v2: готовый Electron + npm-пребилды `linux-x64`, без `-march=native`.
2. **Ключи и профиль (P0)**
   - `main.cjs`: на Linux до `app.whenReady()` выставлять
     `--password-store=gnome-libsecret` (KDE → `kwallet6`), если флаг не задан.
   - `src/keystore.cjs`: обёртка над `safeStorage`; `basic_text` отклоняется,
     на Linux при недоступном keyring — локальный ключ `keystore-v1.key` (0600,
     AES-256-GCM, magic `CCLK1`), старые локальные блобы читаются и при
     появлении keyring. Подключено в `main.cjs` (`AccountProfile`, `ProfileStore`)
     и `direct/ipc.cjs` (`ProfileStore`).
   - Тесты `tests/keystore.test.cjs` (6 шт.).
3. **Захват экрана через PipeWire/портал (P0)**
   - `main.cjs`: кэш `DesktopCapturerSource` между `sources()` и
     `setDisplayMediaRequestHandler` на Linux — один портал-диалог, повторное
     использование выбранного источника; на Windows поведение не изменено.
   - Системная настройка .250: отключён падающий кастомный picker
     (`hyprland-preview-share-picker`) в `~/.config/hypr/xdph.conf`.
4. **Проверка на .250**
   - `npm test`, `node --check`, запуск Electron в Wayland-сессии, скриншоты.
   - Диагностический ZIP (start/stop/export), проверка redaction/checksums.
5. **Кроссплатформенные сценарии .40 ↔ .250**
   - друг по карточке CCF1, LAN-маршрут, личный чат, файлы в обе стороны,
     звонок-комната, показ экрана Linux→Windows и Windows→Linux.
   - Изменения на .250: узкие правила UFW только с IP 192.168.0.40
     (`45832:45863/udp`, `45864/udp`, `45831/tcp`, тестовый `45994/tcp`).

### MVP-2 — Remote Play на Linux

1. Захват: PipeWire-поток через портал (уже есть) + выбор окна; для игр —
   захват через portal/`gamescope`/X11; проверка NVIDIA 580 + Wayland.
2. Звук: захват системного вывода через PipeWire monitor-source (`parec`/
   `pw-cat`/`pactl` или PipeWire API), исключение голосов LINK; отдельное
   согласие пользователя; UI-тумблер «Звук компьютера» на Linux.
3. Ввод: `uinput` (udev-правило `uaccess` или узкий helper, не root-демон),
   `inputtino`/`evdev` для геймпада/клавиатуры/мыши; тест — реакция игры на
   ввод на .250; НЕ группа `input` целиком.
4. Оверлей: на Wayland глобальный оверлей невозможен без поддержки
   композитора — честно описать; fallback: X11-сессия или `gamescope`
   (`--overlay`/встроенный слой), либо второй экран/окно.
5. Отключить Windows-only пункты Play/Assist в UI на Linux (или показывать
   «недоступно в Linux»), не обещая функций.

### MVP-3 — Игровая LAN на Linux

1. TUN/TAP через `/dev/net/tun`; создание интерфейса `ip tuntap add`,
   адресация/маршруты в отдельном namespace или с `CAP_NET_ADMIN`; не менять
   default route/DNS/firewall без согласия; корректная очистка при выходе.
2. Go-хелперы: `native/game-lan` (Linux-реализация вместо Wintun, loopback
   пакетов между участниками), `native/loopback` (проверка/эхо, без WASAPI),
   `native/route-watch` (netlink-мониторинг маршрутов вместо Windows events).
   Сборка `GOOS=linux`, baseline без AVX2.
3. Права: polkit-хелпер или setcap `cap_net_admin+ep` на бинарнике; запуск без
   root-прав всего приложения; документация для пользователя.
4. Тесты: unit на loopback, реальный матч двух экземпляров (например,
   OpenTTD/Generals через Wine/Proton или тестовая игра), cleanup интерфейса.

### Этап 4 — AI-диагностика в LINK

1. Кнопка «AI-диагностика» в панели диагностики: собрать/экспортировать ZIP →
   передать путь локальному CLI (`opencode run` / `omarchy agent prompt`) →
   показать отчёт в UI.
2. Автотриггеры по reason codes (ошибки portal, keyring, сети, media):
   дедупликация, rate-limit, redaction перед отправкой, запрет секретов,
   только allowlist команд; без автоматических sudo-действий.
3. Политика приватности: только локальный агент, явное согласие пользователя
   на отправку, журнал фактов запуска (без содержимого отчёта).

### Этап 5 — Упаковка и документация

1. `scripts/package-linux.cjs`: портативный каталог и AppDir (готово, проверка
   сборки на .250 — см. журнал).
2. `packaging/linux/PKGBUILD`, `.desktop`, иконка, `docs/LINUX_RU.md`
   (черновики готовы; `makepkg`/AppImage — проверить на .250).
3. AppImage (appimagetool), autostart, `.desktop` `StartupWMClass`.
4. Регрессия Windows-сборки (`npm run pack:win`, Playtest allowlist).

## 3. Тестирование

- L0: `node --check`, `node scripts/check.cjs`.
- L1: `npm test` на Linux (.250) — сравнение с baseline Windows/main; PASS /
  BLOCKED / NOT TESTED фиксировать честно.
- L2: запуск Electron на .250 (`--ozone-platform=wayland`, fallback XWayland),
  окно, лог, скриншот, профиль.
- L3: функциональные сценарии (`docs/LINUX_ACCEPTANCE_RU.md`) и
  кроссплатформенные .40↔.250.
- L4: регрессия Windows на .40 (`run-win`), не ломать `main`.
- Безопасность: чек-лист `docs/LINUX_SECURITY_REVIEW_RU.md`.

## 4. Риски и ограничения

- **Wayland**: глобальный оверлей и глобальные горячие клавиши ограничены;
  выбор окна зависит от портала и версии `xdg-desktop-portal-hyprland`;
  кастомный `hyprland-preview-share-picker` в Omarchy падает при
  `physicalWidth=0` (обход — встроенный picker).
- **Keyring**: без GNOME Keyring/KWallet работает локальный ключ 0600; при
  смене бэкенда старые данные читаются (magic `CCLK1`), но при потере файла
  ключа профиль не восстановить — нужен штатный экспорт `.cclprofile`.
- **Звук**: WASAPI loopback-аналога «из коробки» в Electron нет; нужен
  PipeWire monitor и борьба с эхом/голосами LINK.
- **FX-8370 без AVX2**: только baseline-сборки; готовый Electron 45 работает.
- **Сеть**: LAN-дружба требует multicast 45864/udp (UFW/роутер); DHT-маршрут
  зависит от NAT/провайдера. Для тестов .40↔.250 понадобились правила UFW.
- **Windows-специфика**: игровая LAN, Remote Play, запуск игр, библиотека
  Windows-сборок, автообновление — на Linux недоступны до MVP-2/3/5.
- **Тесты**: `tests/game-files.test.cjs` падает на Linux и на чистом main
  (игровая LAN-передача файлов, вероятно тайминг); `tests/group-files.test.cjs`
  чувствителен к нагрузке CPU.

## 5. Статус выполнения (30.12.2026, продолжение сессии)

| Этап | Статус | Итог |
| --- | --- | --- |
| MVP-1: Electron, Wayland, keystore, друзья, чат, файлы, звонок, экран через портал, диагностика | **DONE / PASS** | .40↔.250, 0 падений `npm test` на .250 (1281 тест, 15 skip) |
| MVP-2: системный звук | **DONE / PASS** | PipeWire/PulseAudio monitor (`parec`), проверено в обе стороны по диагностическим метрикам (tx kbps / rx jitter+buffer) |
| MVP-2: ввод Remote Play | **DONE (хелпер + обёртка)**, E2E не проверен | Go uinput хелпер (keyboard/mouse/gamepad), реальные события ядра на .250; интеграция в `play/device.cjs`; полный UI-сценарий .40→.250 — NOT TESTED |
| MVP-2: оверлей Shift+Ё | **ОГРАНИЧЕНИЕ** | Wayland: отключён и задокументирован; X11/`gamescope` fallback не реализован |
| MVP-3: игровая LAN | **DONE (TUN/Go-хелперы)**, сквозной матч не проверен | `link-game` (TUN), `link-route-watch`, `link-audio`; установленный пакет с `setcap` поднимает/убирает `craftlink0`, default route не меняет; Windows↔Linux матч — NOT TESTED |
| AI-диагностика | **DONE / PASS** | кнопка, автотриггеры/дедуп/rate-limit, allowlist авто-фиксов, аудит, redaction, correlation ID; реальный `opencode run` на .250 |
| Упаковка | **DONE / PASS** | PKGBUILD + `makepkg` + `pacman -U` + запуск; AppImage + запуск; Windows `pack:win` + запуск упакованного exe |
| Обновления/трей | **ВНЕ ОБЪЁМА** | Windows-only/ручное обновление; Wayland-уведомления |

Подробности, коммиты, ограничения и блокеры — в
`docs/LINUX_PORT_PROGRESS_RU.md` (разделы 9–10) и `docs/LINUX_RU.md`.
