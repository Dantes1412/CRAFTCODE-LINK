# План тестирования Linux-порта CRAFTCODE LINK

## 0. Исходные данные и границы

- Репозиторий: `E:\projects\craftcode-link-linux\repo-src`, ветка `main`, коммит `b2dfefb`, версия `0.9.2` (`package.json:4`).
- Целевая машина `.250`: Arch / Omarchy 4.6.3, Hyprland / Wayland, Node.js `v26.13.1` через `mise`, GTK / xdg-desktop-portal / PipeWire, без `sudo`, CPU x86-64-v2 (AMD FX-8370, **без AVX2**).
- Команда unit-тестов: `npm test` = `node --test --test-concurrency=2 tests/*.test.cjs tests/*.test.mjs` (`package.json:11`), 146 файлов `*.test.cjs` / `*.test.mjs`.
- Текущая кодовая база частично Windows-only: трей, WGC, HIDMaestro/виртуальный геймпад, Wintun, PowerShell-помощники, `%SystemRoot%`, нативные `bin/link-*.exe`. На Linux это должно приводить либо к явному `SKIP`, либо к `BLOCKED`, а не к падению main.
- Приёмка MVP-1 по сценариям владельца описана в `docs/LINUX_ACCEPTANCE_RU.md` (ID `A-01`…`A-08`). Настоящий план задаёт **техническую методику** проверки (команды, окружение, артефакты, границы PASS/BLOCKED/NOT TESTED) и сопоставляет уровни L0–L4 со сценариями приёмки. Смежные документы: `AGENTS.md`, `docs/DIAGNOSTICS_QA_RU.md`, `docs/REMOTE_PLAY_QA_RU.md`, `WINDOWS_TEST_RU.md`, `QA_REPORT.md`.
- Статусы по `AGENTS.md:13`: **PASS** — проверено с подтверждёнными артефактами; **BLOCKED** — сценарий не выполнен из-за внешнего ограничения (нет пакета, портала, keyring, прав, сети), причина зафиксирована; **NOT TESTED** — сценарий не запускался или осознанно вне объёма данного прогона. `SKIP` в отчёте тестов — не синоним `PASS`.

---

## 1. Предусловия и окружение на .250

Все команды ниже — для интерактивной оболочки `.250` (bash/zsh). Не выполнять `sudo`; если для работы требуется системный пакет или драйвер, сценарий объявляется **BLOCKED** и причина записывается в матрицу дефектов.

### 1.1 Node.js, зависимости, зеркало Electron

```bash
command -v mise || true                 # проверить наличие mise (обычно ~/.local/bin/mise)
mise exec node@26 -- node -v             # ожидается v26.13.x
cd /path/to/repo-src

export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/  # пример; подставить доступное зеркало
mise exec node@26 -- npm ci              # по package-lock.json; без sudo
```

Ожидаемые трудности:
- `electron@45.2.3` (`package.json:29`) скачивается при `npm ci`; при недоступности GitHub / зеркала — **BLOCKED (L2)**.
- `hyperdht@6.36.0` тянет нативный `udx-native`; для Node v26 и Linux x64 нужен prebuild либо локальный компилятор (gcc/make/python3). Если сборки нет и компиляции нет — **BLOCKED (L1/L2)**.
- `resedit@3.1.0` (devDependency) нужен для `tests/windows-payload-pe.test.cjs`; при его отсутствии файл упадёт с `ERR_MODULE_NOT_FOUND` ещё до проверки Windows-специфики.
- `playwright` **не** входит в `package.json`; для `npm run test:desktop` / `test:browser` требуется отдельная установка (`npm install --no-save playwright`), что меняет `node_modules` и требует сети. Если ставить нельзя — L2 headless-сценарии объявляются **BLOCKED**.

### 1.2 Переменные окружения сеанса

```bash
export XDG_RUNTIME_DIR=/run/user/$(id -u)
export WAYLAND_DISPLAY=wayland-1          # проверить: echo $WAYLAND_DISPLAY, ls -l $XDG_RUNTIME_DIR
export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus
export DISPLAY=:0                          # XWayland; проверить фактическое значение echo $DISPLAY
export XDG_SESSION_TYPE=wayland
export XDG_CURRENT_DESKTOP=Hyprland
```

`WAYLAND_DISPLAY` и `DISPLAY` брать из реального сеанса, не подставлять вслепую. `XDG_RUNTIME_DIR` обязателен для Wayland, xdg-desktop-portal и PipeWire.

### 1.3 Утилиты диагностики стенда — **проверить наличие**

Наличие перечисленных утилит в Omarchy **не предполагается заранее**; перед использованием выполнить `command -v`:

```bash
for tool in grim slurp wl-copy wl-paste hyprctl hyprpaper \
            xdg-desktop-portal xdg-desktop-portal-hyprland \
            pw-cli pactl wpctl import scrot; do
  printf '%-30s %s\n' "$tool" "$(command -v "$tool" || echo 'НЕ НАЙДЕН')"
done
systemctl --user status xdg-desktop-portal pipewire pipewire-pulse wireplumber --no-pager || true
```

- `grim` / `slurp` / `wl-copy` — проверить наличие; если есть: `grim out/qa/<имя>.png`, `grim -g "$(slurp)" ...`, `wl-copy < out/qa/<имя>.png`.
- `hyprctl` — проверить наличие; если есть: `hyprctl clients`, `hyprctl activewindow`, `hyprctl activeworkspace`.
- XWayland-скриншот: `import -window root out/qa/<имя>.png` (ImageMagick) или `scrot` — **проверить наличие** обеих утилит.
- Ключевой риск L2/L3: `safeStorage`. Код явно **отвергает** Linux-бэкенд `basic_text` (`src/direct/identity.cjs:75`, `src/direct/chat-store.cjs:41`, `src/friends/account-profile.cjs:12`, `src/groups/store.cjs:21`). Если на .250 нет работающего секрет-сервиса (GNOME Keyring / KWallet через D-Bus), создание профиля, чата и групп будет **BLOCKED**; флаг `--password-store=basic` обходом не является, его применение фиксируется как дефект/ограничение окружения, а не как PASS.

### 1.4 Каталог артефактов

```bash
mkdir -p out/qa
```

Все логи, скриншоты, отчёты и ZIP складывать в `out/qa/`, не в каталог профиля пользователя и не в публикуемую сборку. В итоговом отчёте указывать относительные пути к артефактам.

---

## 2. Анализ Windows-зависимостей тестов (`npm test`)

### 2.1 Тесты с явным пропуском на Linux (`skip: process.platform !== 'win32'` или `t.skip`)

| Файл:строка | Что пропускается и почему |
| --- | --- |
| `tests/download-paths.test.cjs:37`, `:73` | Windows 8.3 короткие пути `Downloads`: `aliasedRoot()` вызывает `powershell.exe` через `%SystemRoot%` (`:28-30`) и `GetShortPathName`. |
| `tests/game-lifecycle.test.cjs:168-169` | Инспекция жизненного цикла игрового адаптера: `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` + `tests/windows-game-lan-state.ps1` (`:171-174`). |
| `tests/generals-launcher.test.cjs:68` | Запуск сохранённой игры Command & Conquer: `src/game/generals-options.cjs:28` вызывает PowerShell по `%SystemRoot%`. |
| `tests/hidmaestro-device.test.cjs:8` (и `:17` для политики выполнения) | Проверка PnP-устройства HIDMaestro через PowerShell (`script execution policy`, `Get-PnpDevice`). |
| `tests/installer-controller.test.cjs:27` | Компиляция NSIS-мастера `out/build-tools/nsis-3.11/makensis.exe`; на Linux `t.skip('Local Windows NSIS compiler unavailable')`. Первый тест файла (`:10`) платформо-независим и должен пройти. |
| `tests/library-lifecycle.test.cjs:102` | Запуск проверенного `EXE`: читает `%SystemRoot%\System32\whoami.exe` (`:104`). |
| `tests/lifecycle-recovery.test.cjs:161` | Сохранение зоны доверия `Zone.Identifier` (`example.ps1:Zone.Identifier`, `:169`) — только NTFS/Windows. |
| `tests/play-controller.test.mjs:91` | Сохранение режима проигрывания graphics field trial после перезапуска на Windows (`src/graphics.cjs:31` ограничивает `process.platform==='win32'`). |
| `tests/storage-location.test.cjs:144` | Применение приватного DACL через `src/storage-location.cjs:74-76` (`storage-private-directory.ps1`, PowerShell). |
| `tests/storage-security.test.cjs:106`, `:124` | Защита от подмены maintenance-файла в `%AppData%` (`src/storage-location.cjs:525,532` работают только на win32). |

Итого **12 платформенно-обусловленных skipped test case**. Они не считаются падениями, но покрытие соответствующих Windows-путей на Linux отсутствует (NOT TESTED on Linux).

### 2.2 Условные пропуски, срабатывающие на Linux при отсутствии артефактов

| Файл:строка | Условие | Ожидание на Linux |
| --- | --- | --- |
| `tests/peer-turn.test.cjs:19` | `{skip:!available()}`; `available()` проверяет `bin/link-peer-turn.exe` (`src/media/peer-turn.cjs:5-6`) | **SKIP** — Linux-помощника с таким именем нет. Остальные три теста файла (`:4`, `:8`, `:13`) должны пройти. |
| `tests/library-import.test.cjs:120` | `{skip:!process.env.LINK_QA_LOCAL_ARCHIVE}` | **SKIP** без опционального архива. |
| `tests/library-storage.test.cjs:116` | `{skip:!process.env.LINK_QA_LOCAL_ARCHIVE,timeout:600000}` | **SKIP** без опционального архива. |

### 2.3 Риски фактических падений / флаков на Linux (без `skip`)

| Файл:строка | Причина | Ожидаемый эффект |
| --- | --- | --- |
| `tests/diagnostics-clock.test.cjs:23`, `:104-113` | Дочерние процессы запускаются с `env:{SystemRoot:process.env.SystemRoot}` (переопределяет окружение, а не дополняет), а проверки на `:104-113` требуют попадания эталона из внешнего наблюдателя в узкие интервалы с точностью до миллисекунд. На FX-8370 при `--test-concurrency=2` планировщик может дать больший джиттер IPC. | **Риск FAIL/флаков** по времени; при воспроизведении повторить в одиночном прогоне `node --test tests/diagnostics-clock.test.cjs` и зафиксировать как окружение/дефект. |
| `tests/assistance-channel.test.cjs:14` | Аналогичный `env:{SystemRoot:process.env.SystemRoot}` в `fork()`. Дочерний процесс использует только встроенные модули и IPC, но типичные для Linux `PATH`/`HOME`/`LANG` не наследуются. | Ожидается **PASS**; при сбое IPC — зафиксировать как дефект переноса (не править тест без согласования). |
| `tests/windows-payload-pe.test.cjs:40-46`, `:48-62` | `:40-46` читает вендорные `native/game-lan/vendor/{amd64,arm64}/wintun.dll` (присутствуют в git) и требует `resedit`. `:48` активен только при `LINK_QA_WINDOWS_PE=1` и тогда ищет `node_modules/electron/dist/electron.exe` + `bin/link-play.exe` / `link-wgc.node`. | При `npm ci` и без `LINK_QA_WINDOWS_PE=1` — **PASS**; при включённом флаге на Linux — **FAIL** (ожидаемо Windows-only). |
| `tests/diagnostics-compare.test.cjs:105`, `tests/diagnostics-recorder.test.cjs:295`, `tests/diagnostics-compare.test.cjs:23` | `fs.symlink(...,'junction')` в POSIX игнорирует тип; `platform:'win32'` в `:23` — просто поле фикстуры. | **PASS** (проверить при прогоне). |
| `tests/install-integrity.test.cjs:13,49-54,98`, `tests/github-releases.test.cjs:14,389`, `tests/update-resume-integration.test.cjs:45`, `tests/playtest-package.test.cjs:8`, `tests/tray.test.cjs`, `tests/game-capture.test.cjs`, `tests/window-sources.test.cjs` | Много `.exe`/`C:\`/`platform:'win32'`, но это **моки и строковые фикстуры**, реальные Windows-бинарники и PowerShell не вызываются. | **PASS** при установленных зависимостях. |

**Сводка прогноза L1:** из 146 файлов ~12 платформенных `SKIP` + 3 условных `SKIP`; при полном `npm ci` падений не ожидается, основной риск — временны́е границы в `tests/diagnostics-clock.test.cjs` и доступность нативных/dev-зависимостей. Фактический список зафиксировать по логу `out/qa/l1-npm-test.log` и не подменять `SKIP` статусом `PASS`.

---

## 3. Уровни проверки

### L0 — Статическая проверка

**Команды:**
```bash
mise exec node@26 -- node scripts/check.cjs
mise exec node@26 -- node --check src/entry.cjs
```
`scripts/check.cjs:18-32` рекурсивно обходит `src`, `scripts`, `tests` и выполняет `node --check` для каждого `.cjs`/`.mjs`/`.js`.

**Артефакты:** `out/qa/l0-check.log` (перенаправить вывод `tee`).

**PASS:** `Syntax OK: <N> JavaScript files.`, код возврата `0`, ошибок парсинга нет.
**BLOCKED:** нет Node@26 / не распакован репозиторий.
**NOT TESTED:** не запускалось.

---

### L1 — Unit / contract (`npm test` на Linux)

**Команды:**
```bash
set -o pipefail
mise exec node@26 -- npm ci 2>&1 | tee out/qa/l1-npm-ci.log
mise exec node@26 -- npm test 2>&1 | tee out/qa/l1-npm-test.log

# Фокусная серия диагностик (быстрая проверка контракта ZIP):
mise exec node@26 -- node --test \
  tests/diagnostics-recorder.test.cjs \
  tests/diagnostics-compare.test.cjs \
  tests/diagnostics-clock.test.cjs \
  tests/diagnostics-endurance.test.cjs 2>&1 | tee out/qa/l1-diagnostics.log
```

**Артефакты:** `out/qa/l1-npm-ci.log`, `out/qa/l1-npm-test.log`, `out/qa/l1-diagnostics.log`, TAP-сводка (pass/fail/skipped) и список `SKIP` с файлами.

**PASS:** `0` failed; число `SKIP` совпадает с ожидаемым списком из раздела 2.1–2.2 (12 платформенных + до 3 условных); ошибки `MODULE_NOT_FOUND` отсутствуют; временны́е тесты `diagnostics-*` прошли без флаков.
**BLOCKED:** не удалось установить зависимости (`udx-native`, `resedit`, Electron с зеркала), нет Node@26 — зафиксировать точный текст ошибки.
**NOT TESTED:** тесты, пропущенные по `skip`, не засчитываются как проверенные на Linux; отдельно отметить в отчёте.

---

### L2 — Smoke Electron на .250

Цель: приложение запускается на Wayland, отображает окно, не падает, пишет понятный лог, скриншот подтверждает UI.

**Команды (Wayland, основной прогон):**
```bash
mkdir -p out/qa
export XDG_RUNTIME_DIR=/run/user/$(id -u)
export WAYLAND_DISPLAY=wayland-1
export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus
export DISPLAY=:0
export XDG_SESSION_TYPE=wayland
export XDG_CURRENT_DESKTOP=Hyprland
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/

setsid env XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" WAYLAND_DISPLAY="$WAYLAND_DISPLAY" \
  DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" DISPLAY="$DISPLAY" \
  XDG_SESSION_TYPE="$XDG_SESSION_TYPE" XDG_CURRENT_DESKTOP="$XDG_CURRENT_DESKTOP" \
  "$HOME/.local/bin/mise" exec node@26 -- \
  ./node_modules/.bin/electron . \
    --ozone-platform=wayland --craftlink-profile=qa-wayland \
    --enable-logging=stderr --v=1 \
  > out/qa/l2-wayland.log 2>&1 < /dev/null &
echo $! > out/qa/l2-wayland.pid
```

**Команды (XWayland fallback):**
```bash
setsid env XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" WAYLAND_DISPLAY="$WAYLAND_DISPLAY" \
  DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" DISPLAY="$DISPLAY" \
  "$HOME/.local/bin/mise" exec node@26 -- \
  ./node_modules/.bin/electron . \
    --ozone-platform=x11 --craftlink-profile=qa-xwayland \
    --enable-logging=stderr --v=1 \
  > out/qa/l2-xwayland.log 2>&1 < /dev/null &
echo $! > out/qa/l2-xwayland.pid
```

> Не добавлять `--no-sandbox` в штатный запуск; это только тестовый флаг `tests/desktop-smoke.cjs:63` / `tests/browser-smoke.cjs:57`. Если без `--no-sandbox` запуск невозможен из-за ограничений user namespaces без sudo — фиксировать **BLOCKED**, а не «починить флагом».

**Headless / автоматический smoke (если установлен Playwright):**
```bash
mise exec node@26 -- npm run test:browser 2>&1 | tee out/qa/l2-browser-smoke.log
mise exec node@26 -- node tests/browser-smoke.cjs --negotiation-only 2>&1 | tee out/qa/l2-negotiation.log
mise exec node@26 -- npm run test:desktop 2>&1 | tee out/qa/l2-desktop-smoke.log
```
На Linux `tests/browser-smoke.cjs:57` и `tests/desktop-smoke.cjs:63` сами добавляют `--headless --ozone-platform=headless --no-sandbox`. `tests/browser-smoke.cjs:208-215` умеет помечать 결과 как `BLOCKED_BY_ENVIRONMENT`, если Chromium сообщил `Operation not permitted` и ICE-кандидаты не пошли. `tests/desktop-smoke.cjs:31` прямо указывает: флаги headless/no-sandbox и синтетический микрофон — только для тестов, не для дистрибутива.

**Артефакты:** `out/qa/l2-wayland.log`, `out/qa/l2-xwayland.log`, PID-файлы, `out/qa/l2-*.png` (скриншот по `grim` / `import`, наличие проверить), `out/qa/media-report.json`, `out/qa/negotiation-report.json`, `out/qa/desktop-report.json`, при отказе — `out/qa/desktop-failure-*.png`.

**PASS:** окно появилось (`hyprctl clients` / скриншот), в логах нет `Uncaught`/`SIGSEGV`/`GPU process crashed`/`Failed to open X11/Wayland display`, процесс жив, UI отображает стартовый экран (не пустое/чёрное окно), версия в `/ ?` совпадает с `package.json:4`.
**BLOCKED:** отсутствуют системные библиотеки Electron, Wayland-композитор/портал, keyring (`basic_text` отвергнут), Playwright; зафиксировать точную строку ошибки и команду.
**NOT TESTED:** Wayland-прогон не выполнялся; XWayland fallback не выполнялся.

---

### L3 — Функциональные сценарии MVP-1 на .250

Порядок и критерии пользовательского пути сверять с `AGENTS.md:3-13`, `docs/LINUX_ACCEPTANCE_RU.md` (когда будет создан), `docs/DIAGNOSTICS_QA_RU.md`, `docs/REMOTE_PLAY_QA_RU.md`, `WINDOWS_TEST_RU.md`. Для двух участников использовать два профиля `--craftlink-profile=qa-a` и `--craftlink-profile=qa-b` (`src/main.cjs:84-105`, `requestSingleInstanceLock` на `:105`), только тестовые данные; реальные/profile-имена и IP в отчёт не включать.

| ID (приёмка) | Сценарий | Шаг проверки | Артефакт | PASS | BLOCKED / NOT TESTED |
| --- | --- | --- | --- | --- | --- |
| L3-01 (`A-01`) | Профиль | Создать локальный профиль LINK, перезапустить, убедиться в сохранении; проверить, что `safeStorage` не `basic_text`; права `0700`/`0600` | лог, скриншот, `stat -c '%a %U'` | Профиль создан и открывается после перезапуска без ошибки «Хранилище ключей ОС недоступно» | Нет keyring/secret service → **BLOCKED**; перенос хранилища и выход/возврат — **NOT TESTED** до отдельного прогона |
| L3-02 (`A-02`) | Друзья | Обмен карточкой `CCF1:…`, заявка, подтверждение с двух сторон, отказ и отзыв | скриншот, лог | Дружба установлена только после явного подтверждения; отказ/отзыв не дают прав на микрофон/файлы (`AGENTS.md:3`) | Нет HyperDHT/второго участника → **BLOCKED**; офлайн-очередь и Jabber — **NOT TESTED** |
| L3-03 (`A-03`) | Чат и группы | Личный чат и группа: текст, черновики, поиск, смена имени группы, RU/EN-подписи, клавиатурная навигация | скриншот, лог | Сообщения доставляются, HTML отображается текстом, черновик сохраняется, клавиатура работает | Без L3-02 или недоступен владелец группы → **BLOCKED**; 32 участника/24 канала — **NOT TESTED** |
| L3-04 (`A-06`, часть `A-03`) | Файлы | Прикрепить **один выбранный** файл, получить, сверить SHA-256; отменить загрузку; убедиться, что сохранение начинается по действию получателя (`AGENTS.md:9`) | исходник/копия + их SHA-256, скриншот | Контент и контрольная сумма совпали, лишние файлы не опубликованы | Нет каталога `Downloads` / прав / portal file chooser → **BLOCKED**; ≥256 МиБ и 64 ГиБ — **NOT TESTED** |
| L3-05 (`A-04`) | Звонок | Войти в комнату, включить микрофон только локально, проверить рост входящих байтов голоса и отсутствие самовключения чужого микрофона; mute/deafen, освобождение устройств | `#mediaDiagnostics` (2 замера с интервалом 10 с), лог WebRTC, `pactl list sink-inputs/source-outputs` | Рост счётчиков голоса, состояние `connected`, порты UDP в 45832–45863 (`src/main.cjs:852`), микрофон выключается по действию пользователя | Нет PipeWire/микрофона или ICE заблокирован → **BLOCKED**; видеозвонок/камера, 3+ участника, VPN — **NOT TESTED** |
| L3-06 (`A-05`) | Демонстрация экрана | Выбрать окно/экран через XDG Portal Hyprland, проверить получение байт и декодированных кадров у зрителя, отмену, повтор и остановку; при наличии XWayland повторить fallback | 2 отчёта связи, скриншот | Кадры и байты растут, после остановки захват освобождён; при отмене портала показ не стартует | Портал/PipeWire не отдают источники → **BLOCKED**; системный звук через портал и region-выбор — отдельно **BLOCKED / NOT TESTED** (`docs/LINUX_ACCEPTANCE_RU.md:203-212`) |
| L3-07 (`A-07`) | Диагностический ZIP | Записать, поставить отметку, остановить, экспортировать, проверить по разделу 5; удалить тестовый отчёт через UI | `reports/diagnostics/LINK_DIAG_*.zip`, результат проверки | Все тест-кейсы DZ-01…DZ-08 PASS; приватные данные отсутствуют | Невозможность записать/экспортировать → **BLOCKED**; сравнение двух физических ПК — **NOT TESTED** (`docs/DIAGNOSTICS_QA_RU.md:43,58`) |
| L3-08 (`A-08`) | Справка, первые шаги, RU/EN, клавиатура | Открыть «Справку LINK», пройти RU/EN, проверить декодирование роликов, Tab/Enter/Esc и совпадение подписей с UI | скриншот, лог | Все уроки декодируются, подписи совпадают с актуальными действиями, клавиатура работает | Нет медиаресурсов/браузера → **BLOCKED** |
| L3-09 (вне MVP-1) | «Играть вместе» / игровая LAN / WGC / HIDMaestro | Проверить доступность пунктов меню на Linux | скриншот | Кнопки либо недоступны с понятной причиной, либо не ломают основной путь | Платформенные модули (`src/game/windows.cjs:136`, `src/main.cjs:339,359,369,833`) на Linux отключены → фиксировать **NOT TESTED / BLOCKED**, не считать регрессией main |

---

### L4 — Регрессия Windows (не ломать `main`)

Прогнать на эталонной Windows-машине с тем же коммитом/изменениями и сравнить с базовой сводкой `QA_REPORT.md:3-8` (0.9.2 Windows x64) и `docs/DIAGNOSTICS_QA_RU.md`, `docs/REMOTE_PLAY_QA_RU.md`.

**Команды (Windows, PowerShell):**
```powershell
node scripts/check.cjs
npm test
npm run test:browser     # при установленном Playwright и unbundled Electron (tests/electron-runtime.cjs)
npm run test:desktop
node scripts/compare-diagnostics.cjs A.zip B.zip --markers=1:1 --json
```

**Артефакты:** `out/qa/l4-check.log`, `out/qa/l4-npm-test.log`, `out/qa/media-report.json`, `out/qa/desktop-report.json`.

**PASS:** 0 failed; число skipped не увеличилось относительно базового прогона `main b2dfefb`; платформенно-защищённые Windows-тесты из раздела 2.1 прошли; основные пользовательские пути на Windows не изменились.
**BLOCKED:** нет Windows-стенда / собрана неполная `node_modules` / нет NSIS или WGC-фикстур — зафиксировать.
**NOT TESTED:** регрессия на реальной Windows не выполнялась; какие-либо заявления о «полной очистке Windows-адаптера» без прогона запрещены (`AGENTS.md:15`).

---

## 4. Как запускать Electron на .250: Wayland, XWayland, headless

1. **Wayland (основной путь):** `setsid env ... ./node_modules/.bin/electron . --ozone-platform=wayland --craftlink-profile=qa-wayland --enable-logging=stderr --v=1 > out/qa/l2-wayland.log 2>&1 < /dev/null &`. `setsid` отвязывает процесс от терминала; `env` передаёт `XDG_RUNTIME_DIR`, `WAYLAND_DISPLAY=wayland-1`, `DBUS_SESSION_BUS_ADDRESS`, при необходимости `DISPLAY=:0`.
2. **XWayland fallback:** та же команда с `--ozone-platform=x11` и выставленным `DISPLAY` (проверить фактический номер дисплея). Приложение не должно требовать `WAYLAND_DISPLAY` в этом режиме.
3. **Headless (только QA):** `node tests/browser-smoke.cjs`, `node tests/browser-smoke.cjs --negotiation-only`, `node tests/desktop-smoke.cjs` — сами добавляют `--headless --ozone-platform=headless --no-sandbox` на `process.platform==='linux'`; требуют Playwright. Их результат не заменяет проверку на реальном Wayland-дисплее.
4. **Остановка:** `kill "$(cat out/qa/l2-wayland.pid)"`, дождаться завершения дочерних процессов (`pgrep -af 'electron|craftlink'`). Не оставлять «висячие» экземпляры с одним и тем же `--craftlink-profile=`.
5. **Скриншот:** проверить наличие `grim`, `slurp`, `wl-copy`, `hyprctl`, `import`, `scrot` по разделу 1.3; Wayland → `grim out/qa/l2-wayland.png`, XWayland → `import -window root out/qa/l2-xwayland.png`. Если ни одной утилиты нет — приложить текст лога и статус `BLOCKED` (скриншот недоступен), а не «скриншот не требуется».
6. **Известные особенности main на Linux:** трей создаётся только на win32 (`src/main.cjs:833-848`), `window-all-closed` завершает приложение (`src/main.cjs:924`), имя профиля из `--craftlink-profile=` размещается в `<appData>/CRAFTCODE LINK/profiles/<name>` (`src/main.cjs:89-106`), автообновление и установка не поддерживаются (`src/release-update.cjs:41`, `src/main.cjs:211-212`). Это ожидаемое поведение порта, а не регрессия, если не нарушает L2/L3.

---

## 5. Тест-кейсы диагностического ZIP

Источники контракта: `src/diagnostic-reports/reports.cjs`, `src/diagnostic-reports/contract.cjs`, `src/diagnostic-reports/manager.cjs`, `scripts/compare-diagnostics.cjs`, `docs/DIAGNOSTICS_QA_RU.md`.

### DZ-01 · Структура архива
- Расположение: `<профиль>/reports/diagnostics/LINK_DIAG_<13 цифр>_<UUID>_<64 hex SHA-256>.zip` (`reports.cjs:11,216`), каталог создаётся с режимом `0o700` (`reports.cjs:24`).
- В ZIP **ровно 5** элементов в фиксированном порядке ASCII-имён (`reports.cjs:140-151`, `scripts/compare-diagnostics.cjs:10`): `README_RU.txt` (≤ 8192 Б), `events.jsonl` (≤ 10 МиБ), `summary.json` (≤ 8192 Б), `manifest.json` (≤ 8192 Б), `SHA256SUMS.txt` (≤ 1024 Б).
- ZIP32: DEFLATE (method 8), без комментария, extra-полей, атрибутов файлов, с временной меткой 1980-01-01 (`reports.cjs:119-138`, `scripts/compare-diagnostics.cjs:45-78`).
- `manifest.json` содержит `schemaVersion:1`, `sessionId`, `started`, `ended`, поля `diagnostics.started` (включая `platform:'linux'`, `arch:'x64'`, версии), `categories`, `complete`, `eventCount`; `summary.json` — `eventCount`, `markers`, `dropped`, `elapsedMs`, `bytes`, `activity`, `counts`.

### DZ-02 · Redaction (приватные данные не покидают профиль)
Распаковать 5 элементов во временную папку **только для проверки** и выполнить поиск по всем файлам архива и по выводу `compare-diagnostics.cjs`:

```bash
grep -RInE '/home/|/run/user/|omarchy|CCF1:|CL1:|LINK1:|([0-9]{1,3}\.){3}[0-9]{1,3}|профил|localhost' out/qa/dz-unpacked || echo 'REDACTION OK'
```

**PASS:** нет `/home/omarchy`, имён профилей и локальных путей, имён/адресов участников, кодов приглашения `CL1:`, IP-адресов, текста чата, названий окон/устройств, произвольного текста из полей. Контракт допускает только типизированные значения (`src/diagnostic-reports/contract.cjs:37-59`); `diagnostics.started` содержит лишь `platform`, `arch`, `osBuild`, версии и `maxBytes` (`manager.cjs:113-117`). Вывод `scripts/compare-diagnostics.cjs` не содержит путей, имён файлов, UUID и дат (`docs/DIAGNOSTICS_QA_RU.md:65`, `tests/diagnostics-compare.test.cjs:68,226`).
**BLOCKED / FAIL:** найдено любое запрещённое значение → дефект приватности, архив не передавать, записать ID дефекта.

### DZ-03 · Контрольные суммы и целостность
- Каждый элемент имеет CRC32 (`reports.cjs:127`), `SHA256SUMS.txt` содержит `<sha256>  <имя>\n` для четырёх остальных файлов (`reports.cjs:150`).
- Имя ZIP заканчивается SHA-256 **всего ZIP** (`reports.cjs:216`); проверить `sha256sum LINK_DIAG_*.zip` ↔ суффикс имени.
- Позитивная проверка: `mise exec node@26 -- node scripts/compare-diagnostics.cjs A.zip B.zip --json` → `status 0`, `stderr` пуст.
- Негативная проверка (на копиях в `out/qa/`): изменить 1 байт, подменить имя на `../report.txt`, обрезать, передать симлинк/icides hardlink → ожидается отказ без утечки пути/имени (`tests/diagnostics-compare.test.cjs:193-230`, `docs/DIAGNOSTICS_QA_RU.md:62-67`).

### DZ-04 · Correlation ID и сопоставление двух отчётов
- **Важно:** формат v1 **не имеет общего correlation / incident ID** между компьютерами (`docs/DIAGNOSTICS_QA_RU.md:22`): `sessionId`, `processInstanceId`, `eventId` — независимые случайные UUID для каждой локальной записи (`manager.cjs:106,109,153`). Требование `docs/LINUX_ACCEPTANCE_RU.md` (A-07, шаг 6) о едином идентификаторе инцидента на обеих сторонах в базе `b2dfefb` **не выполняется**: если порт его не добавит, шаг 6 фиксируется как расхождение/BLOCKED по требованию, но не как прошедшая проверка v1.
- Допустимые способы связи: ручная пара отметок одного типа `node scripts/compare-diagnostics.cjs A.zip B.zip --markers=1:1 [--max-gap-ms=2000] --json` (поле `alignment.mode:'manual'`, `offsetBMinusAMs`, `uncertaintyMs`: `null` без `--max-gap-ms`, `2002` при `--max-gap-ms=2000`) **или** `--same-turn` для одной известной выдачи управления (`alignment.mode:'same-turn'`, `hostSide`, `monotonicBMinusARangeMs`, привязка только к моменту активации гостя, без привязки к UTC — `docs/DIAGNOSTICS_QA_RU.md:28-41`).
- PASS: скрипт отказывается молча «сшивать» независимые часы (`alignment.mode:'independent'`, `offsetBMinusAMs:null`), принимает только явно заданную связь и выводит aggregate-поля без идентификаторов.
- NOT TESTED: два физических ПК и расхождение аппаратных часов (`docs/DIAGNOSTICS_QA_RU.md:43,58`).

### DZ-05 · Reason codes и категории событий
Проверить, что в `events.jsonl` встречаются только разрешённые значения, а неизвестные отклоняются (`contract.cjs:64-66`, `reports.cjs:102-105`, `manager.cjs:156`):

| Поле | Допустимые значения | Источник |
| --- | --- | --- |
| `diagnostics.marker.fields.markerKind` | `INPUT_STOPPED`, `SCREEN_FROZEN`, `AUDIO_ISSUE`, `OTHER` | `contract.cjs:10` |
| `play.grant.transition.fields.reason` | `none`, `host`, `guest`, `screen`, `await`, `network`, `focus`, `pad`, `input`, `device`, `timeout`, `sequence`, `xbox-missing`, `xbox-untrusted`, `xbox-unavailable`, `rate`, `source`, `window`, `view`, `unsupported`, `emergency`, `declined`, `stopped`, `disconnected`, `unknown` | `contract.cjs:16-17` |
| `ui.recovery.fields.reason` (`processReason`) | `abnormal-exit`, `killed`, `crashed`, `oom`, `launch-failed`, `integrity-failure`, `memory-eviction`, `unknown` | `contract.cjs:15` |
| `diagnostics.stopped.fields.reason` | `user`, `exit`, `profile`, `limit`, `renderer` | `contract.cjs:41` |
| `network.change.fields.state` | `route`, `reconnecting`, `rejoined`, `closed` | `contract.cjs:47` |
| `ui.window.fields.state` | `focused`, `blurred`, `visible`, `hidden` | `contract.cjs:43` |
| `play.host.fields.phase` | `local`, `releasing`, `offering`, `live`, `returning`, `watch`, `joined`, `reconnecting`, `failed` | `contract.cjs:49` |

`activity.issues` учитывает ручные отметки, `ui.recovery` (`renderer`/`gpu`/`unresponsive`), `play.host` с `phase:'failed'` и `play.grant.transition` в `none`/`paused` с reason из `controlIssues` = `network`, `input`, `device`, `timeout`, `sequence`, `rate`, `unsupported`, `disconnected` (`reports.cjs:49,55-89`). Обычная пауза или смена фокуса сбоем не считается.
**PASS:** все reason-коды из валидного множества; подмена произвольной строкой приводит к `dropped++` / отказу экспорта; `summary.json.activity` совпадает с пересчётом по `events.jsonl`.

### DZ-06 · `complete`, частичная запись и лимиты
- Полная запись завершается `diagnostics.stopped` с `complete:true`, `summary.complete:true`, `manifest.complete:true`.
- При обрыве/переполнении (`10 МиБ`, `queueLimit=4096`) `complete:false`, `error:'limit'`, сохраняется хвост с экстренными событиями; после рестарта запись не возобновляется автоматически (`docs/DIAGNOSTICS_QA_RU.md:127-131`, `tests/diagnostics-recorder.test.cjs:237-284`).
- PASS: повреждённый последний JSONL-файл не попадает в ZIP; `clear` не трогает посторонние файлы.

### DZ-07 · Офлайн-сравнение
```bash
mise exec node@26 -- node scripts/compare-diagnostics.cjs A.zip B.zip
mise exec node@26 -- node scripts/compare-diagnostics.cjs A.zip B.zip --markers=1:1 --json
mise exec node@26 -- node scripts/compare-diagnostics.cjs A.zip B.zip --same-turn --json
```
**PASS:** запуск без сети, только по двум указанным файлам; отказ на URL, сетевых/символических путях, дубликате `sessionId`, несовместимых отметках (`docs/DIAGNOSTICS_QA_RU.md:60-67`).

### DZ-08 · Уборка после проверки
- Тестовые отчёты удалить из интерфейса LINK («Очистить»), копии в `out/qa/` помечить как QA-артефакты и не публиковать (`docs/DIAGNOSTICS_QA_RU.md:67`). Папка `reports/diagnostics/` исключена из публикации (`tests/payload-privacy.test.cjs:20-29`).

---

## 6. Матрица дефектов (шаблон для заполнения по итогам прогона)

| ID | Уровень / шаг | Ожидание | Факт (лог / артефакт) | Статус |
| --- | --- | --- | --- | --- |
| LNX-001 |  |  |  |  |
| LNX-002 |  |  |  |  |
| LNX-003 |  |  |  |  |

Заполнение: один ID на каждое расхождение; поле «Факт» содержит точную команду, текст ошибки и путь к логу/скриншоту; «Статус» — `PASS` / `BLOCKED` / `NOT TESTED` / `FAIL` (при `FAIL` обязательна ссылка на дефект и шаг воспроизведения). Повторно проверенные расхождения получают новую строку с датой, а не перезапись прежней.

---

## 7. Как оформить отчёт QA

Structure отчёта: дата, коммит, машина и окружение (`node -v`, `mise`, `WAYLAND_DISPLAY`, `DISPLAY`, `XDG_SESSION_TYPE`, наличие keyring/портала), таблица уровней L0–L4 со статусами, матрица дефектов, список артефактов, список `SKIP` из L1 (отдельно от PASS), явный перечень NOT TESTED.

Примеры формулировок:

- **PASS** · `L0: scripts/check.cjs → Syntax OK: <N> JavaScript files (out/qa/l0-check.log). L1: 0 failed, 12 platform SKIP + 3 env SKIP, diagnose-clock 2/2 без флаков (out/qa/l1-npm-test.log). L2: Wayland-окно открылось, лог без crash, скриншот out/qa/l2-wayland.png. L3 (A-01…A-07, кроме шага 6 A-07 по correlation ID в формате v1) пройдены на двух изолированных профилях qa-a/qa-b; ZIP DZ-01…DZ-03, DZ-05…DZ-08 прошёл проверку, redaction подтверждён.`
- **BLOCKED** · `L2 Wayland: Electron завершился с «error while loading shared libraries: libgtk-3.so.0» (out/qa/l2-wayland.log:14); установка пакетов без sudo невозможна. L3-01: safeStorage использует basic_text и отвергнут кодом (src/direct/identity.cjs:75), секрет-сервис на .250 не запущен; профиль/create и все зависимые сценарии L3 не проверены.`
- **NOT TESTED** · `L3-06 системный звук захвата окна через PipeWire и L3-08 «Играть вместе»/WGC/HIDMaestro на Linux: основные функции отключены в src/main.cjs:339,359,369; отдельный прогон не выполнялся. L4 Windows-регрессия на этой машине недоступна; требуется отдельный стенд. Сравнение двух физических ПК в диагностическом ZIP: NOT TESTED (аналогично docs/DIAGNOSTICS_QA_RU.md:43,58).`

Нельзя писать «PASS по всему Linux-порту», если любой из уровней L2/L3 имеет статус BLOCKED или NOT TESTED; нельзя засчитывать `SKIP` в unit-тестах как подтверждение работы сценария на Linux.

---

## 8. Итоги прогона 30.12.2026 (продолжение сессии)

| Уровень | Команда/условие | Результат |
| --- | --- | --- |
| L0 | `node scripts/check.cjs` | **PASS**: `Syntax OK: 600 JavaScript files` (проверено на .40 и .250) |
| L1 Linux | `npm test` на .250 | **PASS**: tests 1281, pass 1266, fail 0, skip 15, 133.1 с |
| L1 Windows | `npm test` на .40 | **PASS**: tests 1281, pass 1276, fail 0, skip 5, 133.5 с |
| L1 targeted | `node --test tests/ai-diagnostics.test.cjs tests/linux-input.test.cjs tests/game-linux-helpers.test.cjs tests/route-watch.test.cjs tests/protected-audio.test.cjs` | **PASS**: 43/43 на .250; `ai-diagnostics` 10/10 |
| Go | `go test ./...`, `go vet ./...` для `native/game-lan`, `native/route-watch`, `native/loopback`, `native/linux-input` (Linux) | **PASS** (8/8 linux-input и др.) |
| L2 Linux | установленный пакет `craftcode-link 0.9.2-3` + Wayland `--ozone-platform=wayland` | **PASS**: CDP, профили, `systemAudioBackend=pipewire-monitor`, AI-провайдер `opencode` |
| L2 AppImage | `--appimage-extract-and-run` | **PASS**: профиль `AppImage`, окружение Linux |
| L2 Windows | `pack:win` + запуск `CRAFTCODE-LINK.exe` (профиль `win-pkg-smoke`) | **PASS**: `platform=win32`, `systemAudioBackend=wasapi`, диагностика, AI-вкладка |
| L3 кросс | чат/файлы/звонок/экран/системный звук .40↔.250 | **PASS** (см. `LINUX_ACCEPTANCE_RU.md` финал; 1920×1080 VP8, direct UDP, звук через метрики) |
| L3 AI | ручной запуск + маркер `AUDIO_ISSUE` + авто-фикс/аудит | **PASS** на .250 с реальным `opencode run` |
| L3 TUN | `craftlink0` + `setcap` + cleanup на .250 | **PASS**; сквозной матч .40↔.250 — **NOT TESTED** (UAC/игра) |
| L3 Remote Play | uinput-хелпер + ядро + обёртка на .250 | **PASS** для хелпера/ядра; E2E UI .40→.250 — **NOT TESTED** |
| L3 оверлей | Wayland | **ОГРАНИЧЕНИЕ** (отключён/задокументирован; X11/gamescope fallback нет) |
| L3 голос/микрофон | .250 | **NOT TESTED** (нет проверенного микрофона) |

Матрица дефектов:
- `LNX-001` (2026-12-30): `tests/game-files.test.cjs:49` — гонка `audience/ticket` у гостя-источника; исправлено в `src/game/files.cjs`, добавлен детерминированный тест; **PASS**.
- `LNX-002` (2026-12-30): `tests/group-files.test.cjs:367` — таймаут восстановления `owner.groups.files.live` из-за отсутствия таймера `retry`; исправлено `src/groups/recovery.cjs`; 3/3 прогона **PASS**.
- `LNX-003` (2026-12-30): `tests/keystore.test.cjs` на Windows — POSIX-режим/symlink без прав; тест сделан кроссплатформенным (POSIX-режим только не на win32, symlink skip только при EPERM/EACCES); полный `npm test` на .40 **PASS**.
- `LNX-004` (2026-12-30): PKGBUILD — несуществующий Arch-пакет `libgbm` заменён на `mesa`; добавлены `mkdir /usr/bin`, `cd` в `package()`, `--force`, `!strip/!debug`; `makepkg`/`pacman -U` **PASS**.
- `LNX-005` (2026-12-30): AI auto-триггеры по умолчанию включены были бы без явного согласия; изменено на `DEFAULT_SETTINGS.auto=false` (включается чекбоксом), тесты обновлены; **PASS**.
- `LNX-006` (2026-12-30): Windows→Linux системный звук в dev-режиме не работал из-за отсутствия `bin/link-audio.exe` в `run-win` (не код); после копирования `bin` из упакованной сборки — **PASS** (tx 192–194 кбит/с, rx buffer 36 мс).
