# Упаковка CRAFTCODE LINK для Linux (Arch/Omarchy, x86-64-v2)

Цель: запуск на Arch Linux / Omarchy 4.6.3 (Hyprland/Wayland), AMD FX-8370
(**x86-64-v2, без AVX2**). Сборка не использует `-march=native`/`-march=x86-64-v3`,
не компилирует C++ и не копирует Windows-хелперы `.exe`/`.dll`.

## Состав Linux-пакета

`scripts/package-linux.cjs` (Node, только stdlib) собирает:

- `electron/` — официальный Electron **45.2.3** linux-x64 из
  `node_modules/electron/dist` (или `--electron-dist`), не из пакета дистрибутива;
- `resources/app/src/` — приложение (включая `src/linux/`, `src/game/linux.cjs`);
- `resources/app/node_modules/` — только production-зависимости по `package-lock.json`
  (5 прямых, 62 всего; prebuilds только `linux-x64`);
- `resources/app/bin/linux/` — Go-хелперы (baseline x86-64, статически, без AVX2):
  - `link-audio` — PipeWire/PulseAudio monitor (loopback) через `parec`;
  - `link-game` — TUN-адаптер игровой LAN (`/dev/net/tun`, `CAP_NET_ADMIN`);
  - `link-route-watch` — подписка на netlink-маршруты (hints);
  - `link-input` — uinput-устройства клавиатуры/мыши/геймпада для Remote Play;
- bash-launcher `craftcode-link` (`--craftlink-profile=default`,
  `--ozone-platform-hint=auto`; sandbox через root-setuid `chrome-sandbox` в
  пакете или user namespaces; launcher никогда не добавляет `--no-sandbox`
  сам — только явным аргументом пользователя);
- `craftcode-link.desktop` (`StartupWMClass=craftcode-link`, класс проверен в
  Hyprland: `hyprctl clients` → `craftcode-link`), иконка,
  `THIRD-PARTY-NPM.txt`, `BUILD-INFO.json` и `SHA256SUMS.txt` (SHA-256
  Electron, Linux-хелперов и `package.json`), `licenses/Go-*`.

Windows-хелперы (`bin/*.exe`, WGC, Wintun) в Linux-пакет **не входят**.

## 1. Сборка standalone и Go-хелперов

```bash
cd /path/to/CRAFTCODE-LINK
mise use -g node@26        # или системный Node >= 22.12
npm ci                     # production-дерево + electron@45.2.3
go version                 # нужен Go (пакет go / mise); только для хелперов
node scripts/build-linux-helpers.cjs
node scripts/check.cjs
node scripts/package-linux.cjs --require-electron --require-linux-helpers
# -> dist/linux/craftcode-link/craftcode-link
./dist/linux/craftcode-link/craftcode-link --ozone-platform=wayland
```

Флаги `package-linux.cjs`: `--output <dir>`, `--force`, `--arch x64`,
`--electron-dist <dir>`, `--require-electron`, `--appdir <dir>`,
`--require-linux-helpers`, `--help`. Скрипт сверяет SHA-256 бинарника
Electron 45.2.3 x64 с закреплённым
`63c681d208685f80f19cda46764d9f123a788fd8dccdb8ab7970dd7a2935b82f`.

Если GitHub/Electron недоступен, можно скачать
`electron-v45.2.3-linux-x64.zip` вручную (через зеркало), проверить SHA-256
`a87fe741f6d121285117e574da6c9a2e65210d410123bbc04713b099add0263b`,
распаковать и передать каталог через `--electron-dist` или
`CRAFTLINK_ELECTRON_DIST` для PKGBUILD.

## 2. PKGBUILD (Arch/Omarchy)

```bash
cd /path/to/CRAFTCODE-LINK
tar --exclude='./node_modules' --exclude='./.git' --exclude='./dist' --exclude='./bin' \
    --transform='s,^\.,craftcode-link-0.9.2,' \
    -czf /tmp/craftcode-link-0.9.2.tar.gz .
cp /tmp/craftcode-link-0.9.2.tar.gz packaging/linux/
cd packaging/linux
# Полная сборка с тестами (~+133 с); можно --nocheck, если npm test уже прогнан:
# при необходимости: CRAFTLINK_ELECTRON_DIST=/path/to/electron-v45.2.3-linux-x64
CRAFTLINK_ELECTRON_DIST="${CRAFTLINK_ELECTRON_DIST:-}" makepkg -f
# установка (нужен sudo только для pacman -U):
sudo pacman -U craftcode-link-0.9.2-3-x86_64.pkg.tar.zst
```

`makepkg` собирает Go-хелперы (`makedepends=('go')`), запускает `scripts/check.cjs`
и `npm test` в `check()`, упаковывает `/usr/lib/craftcode-link`,
симлинк `/usr/bin/craftcode-link`, `.desktop`, иконку и `.INSTALL` (напоминание
про `setcap`/`uinput`, не выдаёт права автоматически). `chrome-sandbox`
устанавливается `4755`. Если `CRAFTLINK_ELECTRON_DIST` пуст, `build()`
выполняет обычный `npm ci` (Electron скачивается postinstall). При заданном
`CRAFTLINK_ELECTRON_DIST` проверяется SHA-256 бинарника Electron. `sha256sums`
для локальной сборки — `SKIP`; для публикации архива укажите реальный SHA-256 и
подпишите артефакт.

## 3. AppImage (AppDir → appimagetool)

```bash
cd /path/to/CRAFTCODE-LINK
node scripts/build-linux-helpers.cjs
node scripts/package-linux.cjs --require-electron --require-linux-helpers \
  --appdir dist/linux/AppDir
# appimagetool и runtime-x86_64 берутся из GitHub AppImage/appimagetool и
# AppImage/type2-runtime (можно через зеркало). Сам appimagetool — AppImage:
# без FUSE2 распакуйте его: ./appimagetool.AppImage --appimage-extract,
# затем запускайте ./squashfs-root/AppRun.
# runtime-x86_64 скачайте отдельно и передайте через --runtime-file
# (без него appimagetool пытается скачать runtime и падает на 302).
ARCH=x86_64 /path/to/squashfs-root/AppRun --no-appstream \
  --runtime-file /path/to/runtime-x86_64 --comp zstd \
  dist/linux/AppDir dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage
chmod +x dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage
./dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage --ozone-platform=wayland
# без FUSE2: --appimage-extract-and-run
```

AppImage не сохраняет setuid у `chrome-sandbox`, поэтому Chromium использует
user-namespace sandbox (на Arch/Omarchy unprivileged user namespaces включены —
проверено запуском на .250). Launcher не отключает sandbox сам; `--no-sandbox`
можно передать только явно, если в системе user namespaces запрещены. Если
нет FUSE2, запускайте с `--appimage-extract-and-run`. Для Arch предпочтителен
PKGBUILD. AppImage не подписан (`signedByCRAFTCODE:false`).

## 4. Права и безопасность

Инструменты для AppImage-сборки (не входят в runtime-зависимости):
`appimagetool` (AppImage, при отсутствии FUSE2 — `--appimage-extract` и запуск
`squashfs-root/AppRun`), `runtime-x86_64` из `AppImage/type2-runtime`
(передаётся через `--runtime-file`). Для запуска AppImage на системе без FUSE2
используйте `--appimage-extract-and-run`. Runtime-зависимости пакета:
`alsa-lib`, `glib2`, `gtk3`, `libx11`, `mesa`, `nss`; для keyring/ссылок
полезны `gnome-keyring`, `libsecret`, `xdg-utils`; для `setcap` — `libcap`.

- **Звук системы (PipeWire monitor):** нужен `parec` (на Arch проверено:
  `/usr/bin/parec` принадлежит пакету `libpulse`; сервер — `pipewire-pulse` или
  PulseAudio). Захват идёт с
  `@DEFAULT_MONITOR@` (весь системный вывод, кроме микрофона); отдельных
  привилегий не требует. Микрофон — через обычный WebRTC/`getUserMedia`.
- **uinput (Remote Play):** `/dev/uinput` должен быть доступен пользователю
  через udev `uaccess` на активном seat (правило
  `KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess"`). **Не** добавляйте
  пользователя в группу `input`: она даёт чтение всех `/dev/input/event*`.
  Хелпер работает от пользователя и создаёт временные виртуальные устройства;
  при закрытии/ошибке они уничтожаются. Root не требуется. `ydotoold` для
  работы LINK не нужен. Ввод на Linux действует на активное окно/экран, а
  текстовый ввод/адресная строка запрещены (нет привязки к HWND).
- **Игровая LAN (TUN):** `/dev/net/tun` создаётся модулем ядра `tun` (обычно
  уже загружен). Хелпер `link-game` требует `CAP_NET_ADMIN`. Варианты:
  1. `sudo setcap cap_net_admin+ep /usr/lib/craftcode-link/resources/app/bin/linux/link-game`
     (после обновления пакета повторять — `.INSTALL` напомнит; file capability
     действует для всех локальных пользователей, выдавайте осознанно);
  2. запуск из-под polkit/root-сервиса (не требуется для базового LINK);
  3. `sudo pacman -S libcap` для `setcap`.
  Хелпер создаёт только непостоянный TUN-интерфейс `craftlink0` с адресом
  из частного диапазона комнаты и маской /24, не меняет default route, DNS и
  firewall; при закрытии интерфейс исчезает. Без `CAP_NET_ADMIN` кнопка
  «Игровая LAN» вернёт понятную ошибку, остальные функции работают.
- **Оверлей Shift+Ё:** на Wayland произвольное always-on-top окно поверх чужой
  игры без согласия композитора невозможно. В Linux-сборке оверлей отключён;
  управление Remote Play доступно из основной панели LINK, а на X11/`gamescope`
  оверлей можно добавить отдельным fallback в будущем. Подробнее —
  `docs/LINUX_RU.md`.
- **Автозапуск:** в Hyprland добавьте `exec-once = craftcode-link` в
  `~/.config/hypr/hyprland.conf`. Копирование `.desktop` в
  `~/.config/autostart/` работает только в DE с XDG autostart (GNOME/KDE и
  т.п.); Hyprland XDG autostart не читает.
- **Обновления:** автообновление Windows-установщика на Linux не работает;
  обновляйте пакет через `makepkg`/`pacman` или AppImage вручную.

## 5. Проверка

```bash
node --test tests/linux-*.test.cjs tests/protected-audio.test.cjs
./dist/linux/craftcode-link/craftcode-link --craftlink-profile=pkgtest \
  --ozone-platform=wayland --remote-debugging-port=9228
cat dist/linux/craftcode-link/BUILD-INFO.json
```

Результаты реальных сборок и запусков на .250 фиксируются в
`docs/LINUX_PORT_PROGRESS_RU.md` и `docs/LINUX_ACCEPTANCE_RU.md`.
