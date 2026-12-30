# Упаковка CRAFTCODE LINK для Linux (MVP-1)

Цель: запуск без `sudo` на Arch Linux / Omarchy 4.6.3 (Hyprland/Wayland), x86-64-v2
(AMD FX-8370, **без AVX2**). Никаких сборок с `-march=native`, `-march=x86-64-v3`,
никаких Windows-инструментов и нативных `.exe`/`.dll`.

## Состав Linux-пейлоада

`scripts/package-linux.cjs` (CommonJS, только Node API) собирает:

- `electron/` — копия `node_modules/electron/dist` (официальный Electron **45.2.3**, Linux x64, из `devDependencies`, зафиксирован в `package-lock.json`);
- `resources/app/src/` — исходники приложения (побайтовая сверка с `src/` как в `package-win.cjs`);
- `resources/app/package.json` (без `devDependencies`/`scripts`, `main: src/entry.cjs`) и `package-lock.json` для прослеживаемости;
- `resources/app/node_modules/` — **только** 62 production-пакета из `package-lock.json` (5 прямых: `@hyperswarm/secret-stream`, `hyperdht`, `selfsigned`, `ws`, `yauzl`, плюс транзитивные). Среди транзитивных есть нативные N-API аддоны `sodium-native@5.2.0` и `udx-native@1.22.1`: скрипт копирует из их `prebuilds/` только `linux-x64` (готовые бинарники апстрима, без компиляции), отбрасывая `.exe`/`.dll`/`.pdb`/`.lib` и чужие платформы;
- `resources/app/tests/` — набор тестовых файлов, как в Windows-пакете (для `--craftlink-test-media`);
- `craftcode-link` — bash-launcher (резолв симлинков, `--craftlink-profile=default`, `--ozone-platform-hint=auto`, `--no-sandbox` только если `chrome-sandbox` не root-owned setuid);
- `craftcode-link.desktop`, `craftcode-link.png` (512×512 из `src/renderer/assets/craftlink.png`), `THIRD-PARTY-NPM.txt`, `BUILD-INFO.json`, выбранные документы.

Windows-хелперы (`bin/`, `build-play.cjs`, `build-wgc.cjs`, `build-audio.cjs`,
`build-game.cjs`, `build-peer-turn.cjs`, `build-route-watch.cjs`, Wintun) в Linux-пакет **не входят**.

## 1. Прямая сборка каталога (без sudo)

```bash
cd /path/to/CRAFTCODE-LINK
mise use -g node@26          # или системный Node >= 22.12
npm ci                       # ставит production-зависимости и electron@45.2.3
node scripts/check.cjs
node scripts/package-linux.cjs
# -> dist/linux/craftcode-link/craftcode-link
./dist/linux/craftcode-link/craftcode-link --ozone-platform=wayland
```

Полезные флаги: `--output <dir>`, `--force`, `--electron-dist <dir>`,
`--require-electron`, `--appdir <dir>` (раскладка AppDir), `--help`.

## 2. Пакет Arch (PKGBUILD)

PKGBUILD рассчитан на **локальный архив исходников**, лежащий рядом с ним:

```bash
cd /path/to/CRAFTCODE-LINK
tar --exclude='./node_modules' --exclude='./.git' --exclude='./dist' \
    --transform='s,^\.,craftcode-link-0.9.2,' \
    -czf /tmp/craftcode-link-0.9.2.tar.gz .
cp /tmp/craftcode-link-0.9.2.tar.gz packaging/linux/
cd packaging/linux
makepkg -s                   # качает npm-зависимости и Electron 45.2.3 при сборке
sudo pacman -U craftcode-link-0.9.2-1-x86_64.pkg.tar.zst   # установка требует sudo
```

Установка: `/usr/lib/craftcode-link`, launcher `/usr/bin/craftcode-link`
(симлинк), `.desktop` и иконка в `/usr/share`. `makepkg` и запуск не требуют
`sudo`; только `pacman -U` требует прав root. Для публикации замените
`sha256sums=('SKIP')` на реальную контрольную сумму архива.

**Почему Electron из npm, а не пакет `electron` из Arch:** версия жёстко зафиксирована
в `package.json`/`package-lock.json` (45.2.3) и её бинарник сверяется по SHA-256;
версия в дистрибутиве может уйти вперёд и изменить поведение Chromium. Минус —
больший размер пакета и ручное обновление Electron при релизе.

## 3. AppImage вручную (AppDir → appimagetool)

```bash
cd /path/to/CRAFTCODE-LINK
npm ci
node scripts/package-linux.cjs --require-electron --appdir dist/linux/AppDir
```

Скрипт создаст:
```
dist/linux/AppDir/
  AppRun -> usr/bin/craftcode-link
  craftcode-link.desktop      # Exec=AppRun %U
  craftcode-link.png, .DirIcon -> craftcode-link.png
  usr/bin/craftcode-link
  usr/lib/craftcode-link/{electron,resources/app,...}
  usr/share/applications/craftcode-link.desktop
  usr/share/icons/hicolor/512x512/apps/craftcode-link.png
```

Далее нужен `appimagetool` (не входит в репозиторий, скачивается отдельно):

```bash
ARCH=x86_64 appimagetool --comp zstd \
  dist/linux/AppDir dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage
chmod +x dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage
./dist/linux/CRAFTCODE-LINK-0.9.2-x86_64.AppImage --ozone-platform=wayland
```

Запуск AppImage на Arch требует FUSE2 (либо `--appimage-extract-and-run`); точный
набор пакетов и поведение `appimagetool` на .250 **проверяется на .250**.
Внутри squashfs AppImage `chrome-sandbox` не может быть root-owned setuid, поэтому
launcher добавит `--no-sandbox`. Для подписи/проверки целостности AppImage нужно
отдельно решить вопрос доверия (сейчас `signedByCRAFTCODE: false`).

## Чего пока нет / что проверить

- Автоматической сборки AppImage и PKGBUILD в CI нет; `appimagetool` не поставляется.
- Сборка Electron для Linux x64 на .250 ещё не прогонялась: совместимость
  готовых `prebuilds/linux-x64` (.node) с ABI Electron 45 **проверяется на .250**.
- `app.isPackaged`, `StartupWMClass`, работа `--no-sandbox` с порталом и
  `xdg-desktop-portal-hyprland` в упакованной сборке — **проверяется на .250**.
- Автообновление в Linux не работает (код `src/update-service.cjs` рассчитан на
  Windows x64): обновление пока ручное через PKGBUILD/AppImage.
