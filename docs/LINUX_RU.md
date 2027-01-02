# CRAFTCODE LINK для Linux

Статус: **Linux MVP-1 + MVP-2 (звук системы, uinput-ввод) + MVP-3 (TUN/Go-хелперы)
+ AI-диагностика + упаковка (PKGBUILD/AppImage) проверены на .250** (30.12.2026).
В 0.9.4 (02.01.2027) добавлены **виртуальные геймпады Linux для до 4 гостей (uinput)**
и кнопка **«Отключить геймпады» / «Включить обратно»** (см. §4.2).
Целевая машина: Arch Linux / Omarchy 4.6.3, Hyprland/Wayland, AMD FX-8370
(**x86-64-v2, без AVX2**), NVIDIA GTX 1070 (580.196.11), 16 ГБ RAM,
PipeWire 1.6.12, `xdg-desktop-portal-hyprland`.
Подробные журнал и приёмка — в `docs/LINUX_PORT_PROGRESS_RU.md`,
`docs/LINUX_PORT_PLAN_RU.md`, `docs/LINUX_ACCEPTANCE_RU.md`.

## 1. Что работает

- Electron-приложение (Electron 45.2.3, Wayland или XWayland), локальные
  профили, друзья по карточке CCF1, LAN-обнаружение.
- Личный чат и передача файлов в обе стороны (Windows↔Linux), SHA-256
  совпадает; группы и групповые файлы.
- Комнаты/звонки, демонстрация экрана через PipeWire/XDG-портал
  (`hyprland-share-picker`) в обе стороны: Linux→Windows и Windows→Linux.
- **Системный звук демонстрации** через PipeWire/PulseAudio monitor (`parec`) в
  обе стороны; проверено по диагностическим метрикам (tx kbps у отправителя,
  jitter/buffer у получателя, `concealed=0`).
- **AI-диагностика LINK**: кнопка в «Настройки → Диагностика» и автотриггеры по
  reason codes (дедуп/лимит), отредактированная сводка, локальный `opencode run`
  или `omarchy agent prompt`, отчёт и аудит на диске.
- **Игровая LAN**: TUN-хелпер `link-game` (Linux, `/dev/net/tun`, без Wintun),
  `link-route-watch` (netlink), `link-audio` (loopback-совместимый PCM-хелпер),
  `link-input` (uinput: клавиатура/мышь/геймпад).
- Упаковка: `makepkg` (PKGBUILD, установлен и запущен на .250), AppImage
  (собран и запущен), standalone-каталог, `.desktop` с `StartupWMClass`.

## 2. Требования

| Компонент | Требование |
| --- | --- |
| ОС | Arch Linux / Omarchy (или совместимый дистрибутив с systemd/PipeWire) |
| CPU | x86-64-v2 (FX-8370); сборка идёт с `GOAMD64=v1`/`GOARCH=amd64`, без AVX2 |
| Сессия | Wayland+Hyprland (рекомендуется) или X11/XWayland |
| Node.js | >= 22.12 (на .250: `mise use -g node@26`, v26.15.1) |
| Системный звук | PipeWire/PulseAudio + `parec` (Arch: `libpulse`/`pulseaudio-utils`; на .250 `/usr/bin/parec`) |
| Захват экрана | `xdg-desktop-portal`, `xdg-desktop-portal-hyprland`, `pipewire` |
| Ввод Remote Play | `/dev/uinput`, доступ пользователю через udev `uaccess` на активном seat (членство в группе `input` не требуется и не рекомендуется) |
| Игровая LAN | `/dev/net/tun` (модуль `tun`), `CAP_NET_ADMIN` для `link-game` (`setcap`/root) |
| Сборка | `go` (Arch: пакет `go`), `npm`/`nodejs`, `makepkg` для PKGBUILD |

Для сборки из исходников на .250 были установлены pacman-пакеты:
`go` (2:1.27.4-1), `npm` (12.2.3-1 и зависимости `node-gyp`, `nodejs-nopt`,
`semver`), `libpulse` уже был; `wtype`, `ydotool` — из MVP-1. `pacman -Syu`,
ядро и драйверы не обновлялись.

## 3. Установка и запуск

### 3.1. PKGBUILD (Arch/Omarchy, рекомендуется)

```bash
cd /path/to/CRAFTCODE-LINK
# архив исходников (без node_modules/.git/dist/bin)
tar --exclude='./node_modules' --exclude='./.git' --exclude='./dist' --exclude='./bin' \
    --transform='s,^\.,craftcode-link-0.9.2,' -czf /tmp/craft-code-link-0.9.2.tar.gz .
mkdir -p /tmp/craftlink-pkgbuild && cp /tmp/craft-code-link-0.9.2.tar.gz packaging/linux/PKGBUILD /tmp/craftlink-pkgbuild/
cd /tmp/craftlink-pkgbuild
CRAFTLINK_ELECTRON_DIST="$HOME/Work/CRAFTCODE-LINK/node_modules/electron/dist" \
  makepkg -f
sudo pacman -U --noconfirm craftcode-link-0.9.2-3-x86_64.pkg.tar.zst
```

- `CRAFTLINK_ELECTRON_DIST` необязателен: без него `makepkg` делает обычный
  `npm ci` и скачивает Electron 45.2.3. Если GitHub/Electron недоступен,
  распакуйте `electron-v45.2.3-linux-x64.zip` (SHA-256
  `a87fe741f6d121285117e574da6c9a2e65210d410123bbc04713b099add0263b`) и
  укажите каталог с бинарём `electron` в этой переменной.
- `makepkg` собирает `bin/linux/{link-game,link-route-watch,link-audio,link-input}`
  (Go, статически, `CGO_ENABLED=0`, `GOAMD64=v1`), запускает `scripts/check.cjs`,
  упаковывает `/usr/lib/craftcode-link`, symlink `/usr/bin/craftcode-link`,
  `.desktop` и иконку. Для `chrome-sandbox` ставится `4755`; `options=('!strip'
  '!debug')` сохраняет официальный Electron и Go-хелперы без изменений.
- Проверено на .250: пакет `craftcode-link-0.9.2-3-x86_64.pkg.tar.zst`
  (127 МБ) собран, установлен, `/usr/bin/craftcode-link` запускается под
  Wayland с профилем `pkgfinal`; профиль и ключи создаются с правами `0600`.
- После обновления пакета при необходимости заново выдайте право TUN (см. §4).

Запуск из меню приложений: **CRAFTCODE LINK** (`craftcode-link.desktop`,
`StartupWMClass=craftcode-link`) или `craftcode-link --ozone-platform=wayland`.
Автозапуск (по желанию):

```bash
mkdir -p ~/.config/autostart
cp /usr/share/applications/craftcode-link.desktop ~/.config/autostart/
```

### 3.2. AppImage

```bash
cd /path/to/CRAFTCODE-LINK
node scripts/build-linux-helpers.cjs
node scripts/package-linux.cjs --require-electron --require-linux-helpers \
  --appdir dist/linux/AppDir --force
ARCH=x86_64 /path/to/appimagetool --no-appstream --runtime-file /path/to/runtime-x86_64 \
  --comp zstd dist/linux/AppDir dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage
chmod +x dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage
# без FUSE2:
./dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage --appimage-extract-and-run \
  --ozone-platform=wayland
```

- Проверено на .250: AppImage 123 МБ (zstd) запущен с
  `--appimage-extract-and-run`, создан профиль `AppImage`; окружение
  `platform=linux`, `systemAudioSupported=true`, `systemAudioBackend=pipewire-monitor`,
  AI-диагностика видит `opencode`.
- AppImage не хранит setuid `chrome-sandbox`, но Chromium использует
  user-namespace sandbox (на Arch/Omarchy работает). Launcher не добавляет
  `--no-sandbox` сам; передавайте его явно только если user namespaces
  запрещены.
- AppImage не подписан (`signedByCRAFTCODE:false`), автообновление не
  поддерживается.

### 3.3. Standalone / разработка

```bash
mise use -g node@26        # или системный Node >= 22.12
npm ci
node scripts/build-linux-helpers.cjs
node scripts/check.cjs
node scripts/package-linux.cjs --require-electron --require-linux-helpers \
  --output dist/linux/craftcode-link --force
./dist/linux/craftcode-link/craftcode-link --ozone-platform=wayland
```

Переменные окружения для GUI из SSH удобно брать из
`systemctl --user show-environment` (`XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS`,
`WAYLAND_DISPLAY`, `DISPLAY`, `HYPRLAND_INSTANCE_SIGNATURE`,
`XDG_SESSION_TYPE=wayland`, `XDG_CURRENT_DESKTOP=Hyprland`).

### 3.4. Keyring и профили

- `main.cjs` на Linux выбирает `--password-store=gnome-libsecret`
  (`kwallet6` для KDE/Plasma), если пользователь не передал свой
  `--password-store`.
- `src/keystore.cjs` отвергает `basic_text`; при недоступном Secret Service
  создаёт `keystore-v1.key` (`0600`, AES-256-GCM, `CCLK1`) рядом с профилем.
- Профиль: `~/.config/CRAFTCODE LINK/profiles/<имя>/` (лаунчер по умолчанию
  передаёт `--craftlink-profile=default`), права `0700`/`0600`.
- Проверка на .250: `link-direct-v1.bin` создаётся, переживает рестарт,
  `gnome_libsecret` выбран; AI-отчёты и аудит — `0600`.

## 4. Права и безопасность

### 4.1. Системный звук

`parec --format=s16le --rate=48000 --channels=2 --device=@DEFAULT_MONITOR@`
читает монитор устройства вывода по умолчанию (весь системный вывод, включая
другие приложения; микрофон — отдельно через WebRTC). Привилегий не требует.
Захват только «выбранного приложения» (как WASAPI application loopback в
Windows) на Linux не реализован; в UI на Linux используется системный monitor.

### 4.2. Remote Play / uinput (клавиатура, мышь и виртуальные геймпады)

- `/dev/uinput` на .250 доступен пользователю `omarchy` через ACL (`uaccess`,
  `crw-rw----+ root input`). Для постоянного правила используйте только
  `uaccess` (не `GROUP="input"` и не `usermod -aG input`: группа `input` даёт
  чтение всех `/dev/input/event*`, то есть фактически кейлоггер всей системы):
  ```bash
  echo 'KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess"' | \
    sudo tee /etc/udev/rules.d/70-craftlink-uinput.rules
  sudo udevadm control --reload-rules && sudo udevadm trigger --name-match=uinput
  ```
  Само правило ставится один раз через `sudo`; для работы LINK права root не
  нужны. Если доступа к `/dev/uinput` нет, «Настройки → Геймпады» показывают
  статус «Нет доступа к /dev/uinput» и то же правило; кнопка **Проверить**
  повторно читает состояние.
- `link-input` (версия **1.1.0**) создаёт временные `CRAFTCODE LINK Keyboard /
  Mouse / Gamepad` и **виртуальные геймпады `CRAFTCODE LINK Gamepad #N`**
  (N = место 1..4, `vendor 0x1209`, `product 0x0003`). При EOF/ошибке/kill
  helper'а ядро закрывает fd, и устройства исчезают (`UI_DEV_DESTROY`); модуль
  `uinput` при этом не выгружается. Root и `ydotoold` не нужны.
  Сборка на .250: `bin/linux/link-input`, размер **2625696 байт**, sha256
  `f586397fc72815b6c0273ac159a8960f067460f00e080d56c1cb72c4f1f2653b`;
  `--version` → `craftcode-link-input 1.1.0 linux/amd64`, `--check` → `ready`.
  Go: `go vet` чисто, `go test -count=1 ./...` — PASS (10 тестов).
- **Виртуальный геймпад (Linux-хост, до 4 гостей).** В «Играть вместе» ведущий
  на Linux предлагает режим **«Виртуальный геймпад»** (вместо Windows-«Геймпад
  XInput») на местах P1–P4. `link-input` открывается с
  `mode:"pad" + virtualXbox:true` (или `mode:"xbox"`), получает слот 1..4 и
  отвечает `ready xbox <slot-1>`; каждый гость получает отдельное устройство
  `CRAFTCODE LINK Gamepad #N` с собственными `eventN`/`jsN`. Одновременно
  работают до 4 геймпадов, физический геймпад ведущего (например, Logitech
  F310) остаётся отдельным устройством. Одинаковые имена больше не мешают:
  имена и GUID устройств уникальны (`#1..#4`). В комнате показывается плашка
  «Геймпады активны: N из 4 · P2 — Имя · Геймпад #2»; в «Настройки → Геймпады»
  карточка Windows «Драйвер XInput» скрыта, вместо неё блок **«Виртуальный
  геймпад (uinput)»** (статус `enabled` / `blocked` / `absent` / `forced`,
  кнопки «Проверить» и «Отключить геймпады» ↔ «Включить обратно»).
- **Кнопка «Отключить геймпады» / «Включить обратно» (Linux, без root).**
  В комнате и в «Настройки → Геймпады» кнопка «Отключить геймпады» после
  подтверждения снимает активные гранты (`stopInputs` → ожидание остановки
  helper'ов ≤3 с → все uinput-устройства LINK исчезают) и атомарно записывает
  маркер `<userData>/xbox-disabled` (файл `0600`, каталог `0700`). Пока маркер
  существует, probe возвращает `xbox-disabled`, а новые офферы блокируются и в
  UI, и в main (`xboxGate`). Маркер переживает перезапуск LINK. «Включить
  обратно» удаляет маркер и возвращает возможность предлагать геймпады. Права
  администратора/UAC не нужны; модуль ядра `uinput` не выгружается, поэтому
  виртуальные устройства других программ продолжают работать.
- **Важно:** на Linux Remote Play не привязан к HWND/окну (Wayland-портал не
  выдаёт его координаты и фокус). Ввод действует на **текущее активное окно/
  рабочий стол**, а текстовый ввод и адресная строка в Linux-обёртке
  **запрещены** (нельзя печатать в пароли/терминал). Выдавайте управление
  только доверенному другу, держите игру в фокусе и останавливайте управление
  кнопкой в панели LINK; не используйте Remote Play на рабочем столе с
  секретами.
- `availableSeatsLinux` возвращает `turn` при доступном хелпере и `/dev/uinput`.
- **Ограничения виртуального геймпада на Linux:**
  - только **локальные игры без античита**: виртуальный геймпад виден системе
    как обычное устройство ввода, его ввод могут получать и другие приложения;
    в онлайн-играх с античитом использование может привести к блокировке/бану;
  - Steam Input / Proton могут перехватывать или скрывать uinput-устройства —
    поведение с запущенным Steam Input не проверялось (Steam в тестовой
    сессии не запускался);
  - Wayland: LINK не определяет фокус окна игры, поэтому пауза при потере
    фокуса не работает; останавливайте управление вручную (кнопка в панели,
    **Ctrl + Shift + F9**), закрытием LINK или блокировкой экрана; при
    остановке/закрытии устройство исчезает;
  - оверлея на Linux нет — кнопка «Отключить геймпады» доступна в панели
    комнаты и в «Настройки → Геймпады»;
  - вибрация (`EV_FF`) не реализована (как и в Windows-профиле гостя);
  - `dmesg` без `sudo` недоступен — журнал ядра при проверке не снимался;
  - реальная игра (Brotato/Proton, 3–4 игрока) и смешанная пара
    `.250 ↔ .40` через UI — **NOT TESTED** (требуется ручное участие на
    графической сессии; см. §6 и `docs/LINUX_PORT_PROGRESS_RU.md` §14).
  - абсолютные координаты мыши нормализованы на весь рабочий стол (не на окно
    игры, без захвата/скрытия курсора); кириллица в текстовом вводе зависит от
    активной XKB-раскладки; колесо только вертикальное. XInput/ViGEmBus
    (Windows-драйверы) остаётся Windows-only; на Linux используется uinput.
- **Проверено (02.01.2027, .250, реальный `link-input` 1.1.0 и `/dev/uinput`):**
  4 одновременных helper'а (slot 1..4) дают 4 устройства
  `CRAFTCODE LINK Gamepad #1..#4` с отдельными `event22–25`/`js1–4`,
  `ID_INPUT_JOYSTICK=1` и ACL `user:omarchy:rw`; события evdev приходят строго
  в свой слот (crosstalk PASS); SDL2 видит 4 виртуальных пада + физический F310
  = 5 устройств (`SDL_JoystickOpen` ok, `SDL_IsGameController=1`); `kill -9`
  одного helper'а убирает только его устройство, остальные живы; EOF →
  `neutral` и устройство исчезает. Сценарий кнопки (cancel/off/on, маркер,
  блокировка оффера, `uinput` не выгружен) и отзыв одного гранта/`stopAll`
  проверены E2E-скриптом (см. `docs/LINUX_PORT_PROGRESS_RU.md` §14).
- **Оверлей (Shift+Ё)**: на Wayland всегда-поверх-чужого-окна клик-сквозной
  оверлей без согласия композитора недоступен. В Linux-сборке оверлей отключён;
  управление Remote Play доступно из основной панели LINK. X11/`gamescope`
  fallback в этой итерации не реализован (задокументировано как ограничение).
- Полный E2E-сценарий «гость .40 → хост .250» через UI Remote Play с реальной
  игрой не проверялся; проверены реальный `link-input` на .250 (ядро приняло
  события mouse/keyboard/pad, устройства исчезают после закрытия),
  E2E-скрипт с `PlaySession` + реальными `link-input` (до 4 геймпадов, см. §14
  журнала) и интеграционная обёртка `src/linux/input.cjs` +
  `src/play/device.cjs` (unit + реальный бинарник на .250).

### 4.3. Игровая LAN / TUN

- `link-game` (Linux) создаёт непостоянный TUN `craftlink0` через
  `/dev/net/tun` + ioctl (`TUNSETIFF`, `SIOCSIFADDR`, `SIOCSIFNETMASK`,
  `SIOCSIFMTU`, `SIOCSIFFLAGS`), адрес `10.x.y.1/24` из префикса комнаты,
  MTU 1500, `UP`; default route/DNS/firewall не меняются; при закрытии
  интерфейс и connected-маршрут исчезают.
- Нужен `CAP_NET_ADMIN`. На .250:
  ```bash
  sudo setcap cap_net_admin+ep \
    /usr/lib/craftcode-link/resources/app/bin/linux/link-game
  getcap /usr/lib/craftcode-link/resources/app/bin/linux/link-game
  # повторять после обновления пакета; альтернатива — запуск от root/polkit
  ```
  Без права хелпер возвращает `permission` с понятным сообщением, остальные
  функции LINK работают.
- В AppImage/`/tmp` `setcap` может не действовать (nosuid/tmpfs) — дайте
  `CAP_NET_ADMIN` установленному пакету или запускайте с root/polkit.
- Проверено на .250: установленный пакет с `setcap` поднял `craftlink0`
  (`10.198.51.1/24`, MTU 1500), `gameStateTitle = «Игровая сеть подключена»`,
  default route `via 192.168.0.1 dev enp2s0` не изменился; после отключения
  `craftlink0` и маршрут исчезли. Сквозной матч между .40 и .250 не проводился
  (на .40 запуск Windows-хелпера требует UAC-подтверждения, игра не
  запускалась).
- `link-route-watch` (netlink) и `link-audio` (PCM) собраны и проверены на .250.

### 4.4. AI-диагностика и приватность

- Кнопка **AI-диагностика** в «Настройки → Диагностика» анализирует последний
  сохранённый диагностический отчёт. Перед вызовом CLI строится сводка только
  из разрешённых полей контракта, выполняется redaction (пути Windows/Linux/UNC,
  IPv4/IPv6, MAC, email, пароли/токены/Bearer/JWT/PEM/`CCF1`, имя пользователя
  и хоста, путь профиля).
- Провайдеры: `opencode` (по умолчанию, если найден в PATH; `opencode run
  --format default --title ... --file <временный отредактированный файл>
  <короткое сообщение с correlation ID>`, без `--auto` и без shell),
  `omarchy` (`omarchy agent prompt`, только вручную/по настройке, промпт в
  argv), `custom` (команда из env `CRAFTLINK_AI_DIAG_CMD` или локального
  `settings.json`, промпт через stdin). Временный файл для `--file` создаётся
  в приватном каталоге вне профиля и удаляется после запуска.
- Результат сохраняется в `<profile>/reports/ai/LINK_AI_<ts>_<corr>.md`
  (`0600`), туда же `context-<corr>.txt` (отредактированная сводка, остаётся
  для аудита), `settings.json`, `state.json`, `audit.jsonl` — все `0600`,
  каталог `0700`. Автоматической ротации/очистки этих файлов пока нет:
  удаляйте их вручную при необходимости; кнопка «Очистить вывод» очищает
  только поле на экране.
- Автотриггеры (`auto` по умолчанию **выключен** — явное согласие чекбоксом
  «Автозапуск при сбоях»):
  `INPUT_STOPPED`, `SCREEN_FROZEN`, `AUDIO_ISSUE` (маркеры диагностики,
  срабатывают после остановки записи), `PLAY_INPUT/DEVICE/TIMEOUT/SEQUENCE/RATE/
  UNSUPPORTED/DISCONNECTED` (переходы Remote Play), `RENDERER_CRASH`,
  `GPU_CRASH`, `UI_UNRESPONSIVE`. Дедуп: 10 минут на код причины, не более 3
  запусков в час (состояние переживает рестарт). `OTHER` и обычное закрытие
  комнаты не триггерят.
- Безопасные авто-фиксы — только из allowlist в `main.cjs`:
  `INPUT_STOPPED`/`PLAY_*` → `release-play-inputs` (`play.stopInputs()`),
  `SCREEN_FROZEN` → `clear-stale-capture-selection`, `AUDIO_ISSUE` →
  `clear-stale-audio-grant`; лимит 15 минут на код и 2 фикса в час; каждый
  результат пишется в `audit.jsonl`. LINK **не выполняет команды из ответа AI**
  и не выдаёт агенту `sudo`; сам локальный CLI работает с правами вашего
  пользователя (включая сеть) и может отправить отредактированную сводку
  настроенной в нём модели — включайте AI-диагностику осознанно.
- Проверено на .250 (установленный пакет, профиль `pkgfinal`): реальный
  `opencode run` через кнопку вернул отчёт с `ROOT CAUSE/EVIDENCE/...`,
  `correlationId=5667b782-45a9-4b7a-9395-9fb96302170b`, авто-фикс
  `clear-stale-audio-grant (ok)` и запись аудита; в контексте/отчёте нет
  `/home/omarchy`, IP, имени профиля.

### 4.5. Прочее

- **Пароль/секреты:** не логируются; AI-контекст редактируется; секреты не
  коммитятся, тестовые данные фейковые.
- **Обновления:** Windows-установщик и автообновление на Linux не работают;
  обновляйте пакет/AppImage вручную.
- **Трей/уведомления:** Windows-трей не портирован; на Wayland используются
  уведомления/окно LINK.

## 5. Диагностика и проверка

```bash
node scripts/check.cjs                       # Syntax OK
npm test                                     # baseline 02.01.2027: 1291 tests, 0 fail, 15 skip
                                             # финальный прогон 0.9.4 (02.01.2027): tests 1330, pass 1315, fail 0, skip 15
node --test tests/ai-diagnostics.test.cjs tests/linux-input.test.cjs \
  tests/game-linux-helpers.test.cjs tests/protected-audio.test.cjs
node scripts/build-linux-helpers.cjs
cat dist/linux/craftcode-link/BUILD-INFO.json
```

Полезные пути:
- диагностика: `~/.config/CRAFTCODE LINK/profiles/<имя>/reports/diagnostics/`
  (`LINK_DIAG_*.jsonl` и `LINK_DIAG_*_<sha>.zip`);
- AI: `~/.config/CRAFTCODE LINK/profiles/<имя>/reports/ai/`;
- загрузки: `~/Downloads/CRAFTCODE LINK/DM-<id>/`.

## 6. Итоги приёмки на .250 (30.12.2026)

| Сценарий | Результат |
| --- | --- |
| `npm test` Linux | **PASS** (30.12.2026): tests 1281, pass 1266, fail 0, skip 15 (133 с). Baseline 02.01.2027 до правок 0.9.4: tests 1291, pass 1276, fail 0, skip 15. Финальный прогон 0.9.4 (02.01.2027): tests 1330, pass 1315, fail 0, skip 15 (123 с) |
| `npm test` Windows (.40) | **PASS** после кросс-платформенной правки `keystore.test.cjs` (см. журнал). Baseline 02.01.2027: tests 1291, pass 1286, fail 0, skip 5. Финальный прогон 0.9.4 (02.01.2027): tests 1330, pass 1325, fail 0, skip 5 |
| `npm run pack:win` (.40) | **PASS**: `out/CRAFTCODE-LINK-0.9.2-win-x64`, все helper-бинарники и Electron проверены; запуск упакованного exe и диагностика — PASS |
| `makepkg` + `pacman -U` (.250) | **PASS**: 0.9.2-3, установлен, запущен Wayland-профиль `pkgfinal` |
| AppImage (.250) | **PASS**: 123 МБ, запуск `--appimage-extract-and-run` |
| Чат / файлы .40↔.250 | **PASS** (новые сообщения и файлы `linux-pkg.txt`/`windows-pkg.txt`, SHA-256) |
| Звонок + экран Linux→Windows | **PASS**: VP8 1920×1080 29–30 FPS, direct UDP, RTT 3–10 мс; звук tx 127 кбит/с → rx jitter 10 мс, buffer 94 мс, concealed 0 |
| Звонок + экран Windows→Linux | **PASS**: VP8 1920×1080 29 FPS, direct UDP; звук tx 192–194 кбит/с → rx jitter 10 мс, buffer 36 мс, concealed 0 |
| AI-диагностика (кнопка + авто-фикс + аудит) | **PASS** на .250 с реальным `opencode` |
| Игровая LAN TUN (.250) | **PASS** для TUN/прав/маршрутов/cleanup; сквозной матч .40↔.250 — NOT TESTED |
| uinput-ввод (клавиатура/мышь) | **PASS** для реального хелпера/ядра и обёртки на .250; полный E2E Remote Play .40→.250 через UI — NOT TESTED |
| Виртуальный геймпад Linux (uinput, до 4) | **PASS (unit + E2E реального `link-input` 1.1.0 и `/dev/uinput` на .250, 02.01.2027)**: 4 устройства `CRAFTCODE LINK Gamepad #1..#4`, отдельные `eventN`/`jsN`, события в свой слот (crosstalk PASS), SDL2 видит 4 виртуальных + физический F310 = 5 (`SDL_IsGameController=1`), отзыв одного/`stopAll`/`kill -9`/EOF очищают только свои устройства, кнопка off/on с маркером `<userData>/xbox-disabled` без root и без выгрузки `uinput`, офферы блокируются в UI/main. Реальная игра Brotato/Proton, Steam Input и смешанная пара .250↔.40 через UI — **NOT TESTED**; `dmesg` без sudo недоступен; вибрация (EV_FF) не реализована. Финальный E2E: 48 PASS / 0 FAIL / 0 SKIP (02.01.2027) |
| Звук/микрофоны .40↔.250 (30.12, автономно) | **PASS (метрики/поток)**: 64.3–64.4 кбит/с голоса в обе стороны, маскирование 0%, jitter 0–3 мс, буфер 41.5–57.1 мс, прямой UDP; LINK .250 захватывает «Echo Cancellation Source» (source 37); mute/deafen/leave/повторный звонок/отказ — PASS; настройки переживают рестарт. Живой голос и акустический ERLE в звонке — **NOT TESTED/BLOCKED** (ТВ HDMI сейчас не слышен, `monitor_present=0`); снижение фона echo-cancel 18.6 дБ — не ERLE |
| Группы A-03 (30.12, автономно) | **PASS**: создание, приглашение, принятие, текст и файлы в обе стороны (SHA-256 совпали), выход и отказ доступа после выхода |
| Геймпад Logitech F310 (.250) | **PASS (Linux/UI)** на покое и на виртуальном uinput-геймпаде; SDL2 видит F310 вместе с 4 виртуальными (E2E 02.01.2027). Физические нажатия/вибрация и реальная игра/Steam Input — NOT TESTED (нет человека); на .40 геймпада нет — NOT TESTED |
| A-08 язык/клавиатура/ширины/справка | **PASS с ограничением**: RU↔EN с сохранением после рестарта, клавиатура, ширины 360–1920 без overflow; Windows-инструкции в справке (XInput/VIIPER/Проводник) остаются |
| Оверлей Shift+Ё | **NOT TESTED/ограничение**: отключён на Wayland (нет клик-сквозного always-on-top без композитора) |

## 7. Частые проблемы

- **Микрофон/эхо в звонке:** в «Настройки → Голос и устройства» выберите нужный
  микрофон. Если на .250 используется PipeWire-источник «Echo Cancellation Source»
  (`libpipewire-module-echo-cancel`), в LINK оставьте «Подавление эха» выключенным,
  «Подавление шума» **выключенным** (NS Chromium на моно-USB-микрофоне через
  `echo_cancel_source` даёт «хриплый/технический» голос), «Автоматическое усиление»
  выключенным, громкость голоса 100–200% и системный захват USB 70–100% (если
  «Проверить микрофон» пишет «Громкие звуки ограничены…» — убавьте громкость голоса
  до 100–125%). Проверьте, что
  LINK действительно захватывает выбранный источник:
  `pactl list source-outputs` (у потока `CRAFTCODE LINK`/`RecordStream` должен
  быть нужный source). Если эхо с ТВ не слышно в тесте, убедитесь, что ТВ реально
  воспроизводит звук HDMI (`/proc/asound/card1/eld#*`: `monitor_present 1`).
- **Нет системного звука:** проверьте `which parec`, PipeWire, что экран
  выбран с включённым «Звук компьютера/системы»; `pactl info` должен работать
  с `XDG_RUNTIME_DIR=/run/user/1000`.
- **Игровая LAN: «нужны права CAP_NET_ADMIN»:** выполните `setcap` из §4.3 или
  запустите от root; проверьте `/dev/net/tun`.
- **Remote Play: нет ввода / геймпада:** `ls -l /dev/uinput` (должен быть
  ACL `uaccess` для активного пользователя; не добавляйте себя в группу `input`),
  проверьте `resources/app/bin/linux/link-input --check` (должно быть `ready` и
  `--version` = `craftcode-link-input 1.1.0 linux/amd64`); в «Настройки →
  Геймпады» нажмите «Проверить» — статусы `enabled` / `blocked` / `absent` /
  `forced`.
- **Геймпады не предлагаются на Linux:** если в «Настройки → Геймпады» статус
  `forced` («Геймпады отключены принудительно»), нажмите «Включить обратно»;
  маркер запрета лежит в `<userData>/xbox-disabled` (для профиля —
  `~/.config/CRAFTCODE LINK/profiles/<имя>/xbox-disabled` или каталог данных
  приложения). Для `blocked` установите правило udev `uaccess` из §4.2; для
  `absent` проверьте наличие `bin/linux/link-input` и `/dev/uinput`.
- **AI-диагностика недоступна:** `command -v opencode` (или `omarchy`), либо
  задайте `CRAFTLINK_AI_DIAG_CMD`; отчёт должен быть сохранён (остановите
  запись).
- **Чёрный экран/портал:** проверьте `systemctl --user status
  xdg-desktop-portal xdg-desktop-portal-hyprland`; в `~/.config/hypr/xdph.conf`
  не должно быть `custom_picker_binary = hyprland-preview-share-picker` (баг
  `physicalWidth:0`), бэкап исходного файла — `xdph.conf.bak-craftlink`.

## 8. Связанные документы

- `docs/LINUX_PORT_PROGRESS_RU.md` — журнал, коммиты, блокеры.
- `docs/LINUX_PORT_PLAN_RU.md` — этапы и архитектура.
- `docs/LINUX_ACCEPTANCE_RU.md` — сценарии приёмки владельца.
- `docs/LINUX_TEST_PLAN_RU.md` — уровни L0–L4.
- `docs/LINUX_SECURITY_REVIEW_RU.md` — угрозы/меры.
- `packaging/linux/README.md`, `PKGBUILD`, `craftcode-link.desktop`.
