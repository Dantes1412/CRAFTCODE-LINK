# CRAFTCODE LINK на Linux (MVP-1)

> Статус: **MVP-1 проверен на целевом стенде .250** (30.12.2026): окно Wayland,
> создание профиля (GNOME Keyring/`gnome-libsecret`), дружба Windows↔Linux,
> личный чат и передача файлов в обе стороны, звонок-комната, демонстрация
> экрана Linux→Windows (PipeWire/XDG-портал) и Windows→Linux, диагностический
> ZIP. Пункты, не подтверждённые запуском, помечены **проверяется на .250**.
> Целевой стенд: Arch Linux / Omarchy 4.6.3, Hyprland/Wayland, AMD FX-8370
> (**x86-64-v2, без AVX2**), NVIDIA GTX 1070, 16 ГБ RAM, PipeWire 1.6.12.
> Журнал проверок и ограничения — в `docs/LINUX_PORT_PROGRESS_RU.md`.

## 1. Что это

CRAFTCODE LINK v0.9.2 — десктопное приложение для голосовых и видеозвонков,
демонстрации экрана и передачи файлов с локальными профилями, друзьями
(HyperDHT / прямые соединения) и опциональным XMPP. Оригинальная поставка —
переносимая Windows-сборка (`scripts/package-win.cjs`, `BUILD-WINDOWS.cmd`).

Linux-порт MVP-1 сохраняет ту же архитектуру: Electron 45.2.3 + общий JS-код
`src/entry.cjs` → `src/main.cjs`, production-зависимости из `package-lock.json`
и платформенные бэкенды ОС. Задача MVP-1 — окно, профиль, чат/друзья/группы,
передача файлов, звонки и демонстрация экрана через PipeWire/XDG-портал,
базовая диагностика.

**Что не входит в Linux-пакет:** Windows-хелперы `bin/*.exe`/`*.dll`
(Remote Play с HIDMaestro, Wintun для игровой LAN, WASAPI loopback),
`bin/Wintun-LICENSE.txt`, сценарии `.cmd`/`.ps1`.

## 2. Требования

| Компонент | Требование / роль |
| --- | --- |
| ОС | Arch Linux / Omarchy 4.6.3 (поддерживается user-level установка без sudo) |
| Сессия | Wayland + Hyprland (`WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`); fallback — XWayland (`DISPLAY`) |
| CPU | x86-64-v2 (FX-8370, **без AVX2**): не собирать с `-march=native`/`-march=x86-64-v3`, использовать готовый Electron и апстрим-пребилды `linux-x64` |
| Node.js (только для сборки из исходников) | >= 22.12 (`package.json` engines); на .250 используется `mise use -g node@26` |
| Звук/экран | PipeWire (захват микрофона, системного звука и экрана) |
| Портал | `xdg-desktop-portal` + `xdg-desktop-portal-hyprland` для выбора экрана/окна в Wayland |
| Графика | Библиотеки Electron на Linux (`gtk3`, `glib2`, `nss`, `libgbm`, `libx11`, `alsa-lib`); точный список на .250 **проверяется на .250** |

Для запуска готового пакета Node.js на машине пользователя **не нужен**.

## 3. Установка и запуск из исходников (без sudo)

```bash
cd ~/Work/CRAFTCODE-LINK          # или ваш клон ветки feature/linux-port
mise use -g node@26
npm ci                            # фиксированные версии из package-lock.json
npm run check                     # синтаксис src/, scripts/, tests/
npm test                          # Node-тесты (Windows-часть не должна сломаться)
npm start -- --ozone-platform=wayland
```

Переменные сессии на .250 (если запускаете из не-графического терминала):

```bash
export XDG_RUNTIME_DIR=/run/user/1000
export DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
export WAYLAND_DISPLAY=wayland-1
export DISPLAY=:0
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=Hyprland
```

`XDG_SESSION_TYPE=wayland` обязателен: без него Chromium выбирает X11-захват
экрана (через XWayland получается чёрный кадр вместо портала PipeWire).

Если Wayland-окно не открывается, пробуйте XWayland: `npm start -- --ozone-platform=x11`
(при доступном `DISPLAY`). Проверено на .250: Electron 45.2.3 с
`--ozone-platform=wayland` открывает окно класса `craftcode-link` в Hyprland;
`setWebRTCUDPPortRange` и остальные вызовы на Linux работают.

### 3.1. Electron 45.2.3 без рабочего зеркала

`npm ci` скачивает runtime через postinstall `electron`. Если
`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` недоступен (на .250
`fetch failed`), скачайте `electron-v45.2.3-linux-x64.zip` вручную (например,
через `https://gh-proxy.com/https://github.com/electron/electron/releases/download/v45.2.3/...`),
сверьте SHA-256 с `SHASUMS256.txt` (на .250: `a87fe741f6d121285117e574da6c9a2e65210d410123bbc04713b099add0263b`),
распакуйте в `node_modules/electron/dist` и создайте `node_modules/electron/path.txt`
с текстом `electron`.

### 3.2. Keyring и профиль

На Arch/Omarchy с Hyprland Chromium не распознаёт GNOME Keyring автоматически
и выбирает `basic_text`, из-за чего профиль/чаты/группы отказывают
(«Хранилище ключей ОС недоступно»). `src/main.cjs` при старте на Linux задаёт
`--password-store=gnome-libsecret` (для KDE/Plasma — `kwallet6`), если
пользователь не передал свой `--password-store`. Нужны запущенные
`gnome-keyring-daemon` и `libsecret`/`secret-tool` (в Omarchy уже есть).
`src/keystore.cjs` проверяет backend: при `basic_text`/недоступном keyring на
Linux он использует локальный ключ `keystore-v1.key` (AES-256-GCM, файл `0600`
в каталоге профиля) — без тихого `basic_text`. На .250 профиль создаётся и
переживает перезапуск через `gnome_libsecret`.

### 3.3. Выбор экрана/окна (xdg-desktop-portal-hyprland)

На .250 `hyprland-preview-share-picker` (кастомный picker из Omarchy,
прописанный в `~/.config/hypr/xdph.conf`) падает с panic
`UninitializedField("physical_width")`, потому что монитор отдаёт
`physicalWidth: 0`. Портал при этом возвращает ошибку ScreenCast. Рабочее
решение — убрать `custom_picker_binary` из `~/.config/hypr/xdph.conf`
(оставив `allow_token_by_default = true`), перезапустить
`systemctl --user restart xdg-desktop-portal-hyprland xdg-desktop-portal` и
использовать встроенный `hyprland-share-picker` (окно «Select what to share»:
выбрать монитор/окно, «Share»).

Поток в приложении: `sources('screen')` вызывает `desktopCapturer.getSources`,
что на Wayland открывает один портал-диалог; выбранный `DesktopCapturerSource`
кэшируется в main и переиспользуется в `setDisplayMediaRequestHandler` —
второго диалога нет, `getDisplayMedia` сразу отдаёт живой поток PipeWire.

## 4. Сборка пакета

### 4.1. Портативный каталог

```bash
npm ci
node scripts/package-linux.cjs
# dist/linux/craftcode-link/
./dist/linux/craftcode-link/craftcode-link --ozone-platform=wayland
```

Скрипт `scripts/package-linux.cjs` (CommonJS, только Node API) копирует:
`src/` (с побайтовой сверкой), `package.json` (без devDependencies) и
`package-lock.json`, 62 production-модуля из lock (только `linux-x64` prebuilds
`sodium-native`/`udx-native`, без `.exe`/`.dll`), официальный Electron 45.2.3
из `node_modules/electron/dist` в `electron/`, bash-launcher `craftcode-link`,
`craftcode-link.desktop`, иконку `craftcode-link.png` (512×512),
`THIRD-PARTY-NPM.txt` и `BUILD-INFO.json`. Флаги: `--output`, `--appdir`,
`--arch x64`, `--electron-dist`, `--require-electron`, `--force`, `--help`.

Launcher:
- резолвит симлинки (работает как из каталога, так и через `/usr/bin/craftcode-link`);
- передаёт `--ozone-platform-hint=auto`, если не задан явный `--ozone-platform=`;
- передаёт `--craftlink-profile=default` (если пользователь не задал свой), чтобы
  данные писались в XDG-каталог, а не в системный `/usr/lib` или `/opt`;
- не отключает песочницу Chromium: при обычном (не setuid) `chrome-sandbox`
  используется user-namespace sandbox (работает на Arch/Omarchy); `--no-sandbox`
  можно передать только явно, если в системе запрещены user namespaces.

### 4.2. Пакет Arch

`packaging/linux/PKGBUILD` собирается из локального архива исходников,
ставит приложение в `/usr/lib/craftcode-link`, launcher — симлинк
`/usr/bin/craftcode-link`, плюс `.desktop` и иконку. Electron берётся из
зафиксированного npm `electron@45.2.3` (не из репозиторного пакета Arch —
обоснование в комментарии PKGBUILD). Подробности команд — в
`packaging/linux/README.md`. Сборка (`makepkg`) и запуск не требуют sudo;
`pacman -U` требует прав root.

### 4.3. AppImage

`node scripts/package-linux.cjs --appdir dist/linux/AppDir` формирует AppDir
(`AppRun`, `.desktop`, `.DirIcon`, иконка, `usr/lib/craftcode-link`), который
дальше упаковывается вручную через `appimagetool`. Инструмент и FUSE2 в репо
не поставляются; готового AppImage пока нет. **Проверяется на .250**.

## 5. Где хранятся данные

Следуя XDG Base Directory (`app.getPath('appData')` на Linux):

- `~/.config/CRAFTCODE LINK/` — служебные файлы состояния и миграций хранилища
  (`storage-location-v1.json`, `.craftcode-link-data-v1.json`,
  `.craftcode-link-maintenance-v1.json`), а также lock-файлы;
- `~/.config/CRAFTCODE LINK/profiles/default/` — рабочий профиль при запуске из
  launcher с `--craftlink-profile=default` (`app.setPath('userData', anchor)`),
  в т.ч. `link-direct-v1.bin` (профиль, зашифрован `gnome_libsecret`) и
  `reports/diagnostics/` (журнал и ZIP диагностики);
- `~/.config/CRAFTCODE LINK/profiles/<имя>/` — профили, созданные вручную
  (`--craftlink-profile=<имя>`);
- `~/Downloads/CRAFTCODE LINK/DM-<id>/` — принятые файлы личных чатов (по
  действию получателя; на .250 и .40 проверено совпадение SHA-256);
- каталог установки (`/usr/lib/craftcode-link` или `~/.local/...`) **не используется**
  для записи профиля: launcher выбирает именованный профиль специально для этого.

Шифрование локальной базы и ключей выполняет `Electron safeStorage`; на .250
используется `gnome_libsecret` (GNOME Keyring, коллекция `Default_keyring`),
ключи переживают перезапуск. Fallback `linux_local_key` (`keystore-v1.key`,
режим `0600`) включается только если Secret Service недоступен. Бэкап/перенос
профиля: штатный экспорт `.cclprofile` (AES-256-GCM + scrypt), не копирование
каталога вручную.

### 5.1. Сеть и брандмауэр

Для дружбы в одной LAN используется multicast `239.255.42.97:45864/udp`
(интерфейс выбирается в настройках LINK: `direct({op:'settings', lan:'enp2s0'})`
или через UI). На .250 при активном UFW понадобилось узкое правило
`ufw allow from 192.168.0.40 to any port 45864 proto udp` (и для медиа-
проверок — `45832:45863/udp`, `45831/tcp`, тестовый порт комнаты). Без него
DHT-маршрут между .40 и .250 не поднимался, а после открытия порта дружба
установилась за секунды. Правила ограничены IP .40; для постоянной работы
добавляйте только необходимые порты из своей подсети.

## 6. Диагностика

```bash
node scripts/check.cjs
npm test
node scripts/package-linux.cjs --help
cat dist/linux/craftcode-link/BUILD-INFO.json
# Проверка сессии/портала:
echo "XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR WAYLAND_DISPLAY=$WAYLAND_DISPLAY"
systemctl --user status pipewire xdg-desktop-portal xdg-desktop-portal-hyprland
```

Для запуска GUI из не-графического терминала брать env из
`systemctl --user show-environment`. Внутри приложения доступна штатная
диагностика (`src/diag`, `src/diagnostic-reports`: ZIP, redaction, checksums,
correlation ID, reason codes). Точный перечень вывода и поведение на Wayland
**проверяется на .250**. Секреты, токены и пароли в логи и отчёты не писать.

## 7. Ограничения Linux (MVP-1)

| Подсистема | Статус | Комментарий |
| --- | --- | --- |
| Окно, профиль, чат, друзья, файлы | **работает (проверено)** | .250 Wayland: окно, профиль, дружба с .40 (маршрут `lan`), чат и файлы в обе стороны, SHA-256 совпал |
| Звонки, микрофон, демонстрация экрана | **работает (видео проверено)** | Комната/звонок Windows↔Linux: `На связи`; экран Linux→Windows (портал PipeWire/`hyprland-share-picker`) и Windows→Linux — декодированные кадры 1920×1080; микрофон на .250 не проверялся (нет устройства) |
| Диагностика (ZIP) | **работает (проверено)** | ZIP с обеих сторон: `README_RU.txt`, `events.jsonl`, `summary.json`, `manifest.json`, `SHA256SUMS.txt`; `platform: linux/win32`, `complete: true`; утечек путей/имён/IP нет |
| HIDMaestro / Remote Play (виртуальный геймпад) | не работает | Windows-драйвер/SDK с правами администратора; для Linux нужна отдельная реализация (например, `uinput`/`evdev`), MVP-2 |
| Оверлей поверх игры в Wayland | не работает | Wayland не разрешает глобальный оверлей поверх окон без поддержки композитора; возможен X11/gamescope fallback, MVP-2 |
| Wintun / игровая LAN | не работает | Windows-адаптер; под Linux требуется `/dev/net/tun` + права `CAP_NET_ADMIN`/polkit, MVP-3 |
| WASAPI loopback / звук экрана | не работает | Windows-специфичный захват; аналог на Linux — PipeWire monitor источника вывода, **проверяется на .250** в MVP-2 |
| Автообновление с GitHub | не работает | `src/update-service.cjs` рассчитан на установщик Windows x64 (`Этот установщик предназначен для Windows x64`); в Linux обновление ручное |
| `--no-sandbox` | не используется по умолчанию | Chromium запускается со штатной песочницей через user namespaces (проверено на .250: Electron 45.2.3 из npm, `chrome-sandbox` не setuid) |
| Нативные N-API пребилды `linux-x64` | **работает** | `sodium-native@5.2.0`, `udx-native@1.22.1` из npm; HyperDHT и LAN-дружба с .40 работают на Electron 45.2.3 |
| Тесты `npm test` на Linux | 2 известных падения | финально 1229 pass / 2 fail / 15 skip: `tests/game-files.test.cjs` («three admitted LAN clients…», игровая LAN-передача файлов) падает и на чистом main (тайминг/race, не MVP-1); `tests/group-files.test.cjs` нестабилен на .250 |

## 8. Безопасность и права

- **Без `sudo`:** установка из исходников, `npm ci`, `package-linux.cjs` и запуск
  не меняют системные службы, брандмауэр, маршруты и настройки роутера.
- **Портал:** доступ к экрану/окну и микрофону выдаётся только диалогом
  `xdg-desktop-portal-hyprland` по явному согласию пользователя; приложение
  не получает доступ ко всем окнам без выбора.
- **Права к данным:** каталог профиля создаётся с режимом `0700`; ключ базы
  защищён через `Electron safeStorage` (бэкенд на .250 **проверяется на .250**).
  При отсутствии keyring возможна деградация: это нужно проверить и честно
  сообщить пользователю, не включая тихий fallback без предупреждения.
- **Ключи:** при `gnome_libsecret` ключи профиля/чатов хранятся в GNOME
  Keyring; при недоступном Secret Service на Linux создаётся локальный ключ
  `keystore-v1.key` (`0600`, AES-256-GCM) — это лучше `basic_text`, но слабее
  keyring; файл лежит внутри LUKS-раздела.
- **`--no-sandbox`:** не добавляется автоматически; передавайте сами только
  при блокировке user namespaces. Wayland-портал остаётся границей доступа к
  экрану/микрофону.
- **Секреты:** не логировать пароли, токены, ключи и личные данные; тестовые
  профили — только синтетические.

## 9. Вклад в разработку

1. Прочитать `AGENTS.md`, `KICKOFF.md`, `docs/LINUX_PORT_PLAN_RU.md` и
   `docs/LINUX_PORT_PROGRESS_RU.md`.
2. Работать в форке, ветка `feature/linux-port` от `main`; не ломать
   Windows-сборку (`npm run pack:win`, `node scripts/check.cjs`, `npm test`).
3. Платформенные ветки держать в коде по `process.platform`, не выдумывать
   факты о Linux-поведении: указывать PASS / BLOCKED / NOT TESTED и notes
   «проверяется на .250» до реального прогона.
4. Новые файлы упаковки: `scripts/package-linux.cjs`,
   `packaging/linux/{craftcode-link.desktop,PKGBUILD,README.md}`, `docs/LINUX_RU.md`.
