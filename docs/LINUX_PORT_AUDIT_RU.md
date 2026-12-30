# Аудит порта CRAFTCODE LINK на Linux (MVP-1)

**Объект:** локальная копия `repo-src`, ветка `main`, коммит `b2dfefb`, версия `0.9.2`.
**Целевая машина:** `.250`, Arch/Omarchy 4.6.3, Hyprland/Wayland, AMD FX-8370 (x86-64-v2, без AVX2), NVIDIA GTX 1070 (драйвер 580), PipeWire 1.6.12, `xdg-desktop-portal-hyprland`.
**Стек:** Electron `45.2.3` (`package.json:29`), Node `>=22.12.0` (`package.json:34`), WebRTC, основные зависимости `hyperdht`, `@hyperswarm/secret-stream`, `selfsigned`, `ws`, `yauzl` (`package.json:21-27`).
**Метод:** только чтение исходников и документации; сборка, запуск, SSH и тесты на `.250` не выполнялись. Все утверждения о поведении Electron/Chromium на Wayland, которые нельзя установить из кода, помечены как «проверить на .250».

### Обозначения приоритетов

| Приоритет | Значение |
|---|---|
| **P0 · MVP-1** | Без исправления MVP-1 на `.250` не запускается или ключевой сценарий MVP-1 (окно, профиль/вход, чат/друзья/группы, файлы, звонки, показ экрана, диагностика) сломан. |
| **P1 · MVP-1/2** | Нужно для полноты MVP-1 или для заметного качества (звук системы, трей/уведомления, устойчивость keyring); без этого MVP-1 может работать в урезанном виде. |
| **P2 · MVP-2/3** | Windows-only возможности, которые на Linux можно явно скрыть/отключить; реализация переносится на MVP-2/MVP-3. |

### Краткий итог аудита

1. **Главный блокер MVP-1 — хранилище ключей.** На Linux при отсутствии Secret Service Electron `safeStorage` переходит в `basic_text`, а код проекта **явно запрещает** `basic_text` в четырёх местах: `src/direct/identity.cjs:75`, `src/direct/chat-store.cjs:41`, `src/groups/store.cjs:21`, `src/friends/account-profile.cjs:12`. Как следствие, на чистом Hyprland без запущенного `gnome-keyring`/KWallet нельзя создать локальный профиль LINK (`ProfileStore.write` → `protectedWrite` бросает «Хранилище ключей ОС недоступно.»), не открывается история личных чатов, не стартует хранилище групп, не сохраняется вход в аккаунт.
2. **Показ экрана** в существующем виде рассчитан на Windows-модель: собственный список источников через `desktopCapturer.getSources` (`src/main.cjs:643-671`), затем повторный `getSources` внутри `setDisplayMediaRequestHandler` (`src/main.cjs:763-793`) с `useSystemPicker: false`. На Wayland/portal это, вероятно, вызовет портальный диалог на каждом `getSources`, а фильтр `source.id.startsWith(type + ':')` (`src/main.cjs:656`) может отбросить portal-источники с другим форматом id.
3. **Системный звук** жёстко привязан к Windows: `systemAudioSupported` только `win32 && build >= 19041` (`src/main.cjs:204`), захват идёт через `bin/link-audio.exe` (WASAPI loopback, `src/protected-audio.cjs:31-37`), выбор звука приложения требует Windows-владельца окна (`src/window-sources.cjs:64-71`). На Linux это отключается в UI и даёт тост «Windows не открыла защищённый звук…» (`src/renderer/app.mjs:1726`).
4. **Трей и уведомления** создаются только внутри `if (process.platform === 'win32')` (`src/main.cjs:833-848`); на Linux их нет, закрытие окна завершает приложение. В `notice-center.cjs` есть Windows-only fallback `tray.displayBalloon` (`src/notice-center.cjs:30`), который на Linux отсутствует и может бросить исключение.
5. **Windows-only и корректно деградирующие модули:** игровой адаптер LAN (`src/game/windows.cjs:136`), запуск игр (`src/game/launcher.cjs:29`), Play Together/overlay/геймпад (`src/play/*`), библиотека игр (манифест только `win32-x64`, `src/library/manifest.cjs:18`), удалённый помощник Windows (`src/assistance/desktop.cjs:8-17`), WGC-захват игры (`src/game-capture.cjs:14`), наблюдатель маршрутов (`src/core/route-watch.cjs:22`), локальный TURN-помощник (`src/media/peer-turn.cjs:5-9`), автообновление и проверка целостности установки (`src/release-update.cjs:41`, `src/install-integrity.cjs`).
6. **Диагностика** (`src/diagnostic-reports/*`, `src/renderer/diagnostics.mjs`) почти полностью кроссплатформенна: контракт уже допускает `platform: 'linux'` (`src/diagnostic-reports/contract.cjs:38`), ZIP/CRC32/SHA256SUMS/redaction реализованы на JS/Node. Windows-зависимости — только текстовые строки WASAPI/MMCSS, парсинг `os.release()` и отключённая проверка целостности установки.

---

## 1. Что уже кроссплатформенно

Ниже перечислено то, что не содержит жёстких привязок к Windows и должно работать на Linux при условии решения вопросов из раздела 2 (в первую очередь keyring).

### 1.1. Запуск, окно, профиль, хранилище

- **Точка входа и главный процесс:** `src/entry.cjs`, `src/main.cjs` — жизненный цикл Electron, `requestSingleInstanceLock` (`src/main.cjs:105`), `second-instance` (`src/main.cjs:111`), `before-quit`/`will-quit` (`src/main.cjs:923-935`), `window-all-closed` (`src/main.cjs:924`).
- **Пути профиля:** `--craftlink-profile=<name>` (`src/main.cjs:84-91`), каталог `appData/CRAFTCODE LINK` и `profiles/<name>` (`src/main.cjs:90,96`), `profile-paths.cjs` (`useProfile`, `writeProfileFile` с `mode: 0o600` и атомарным `rename`, `src/profile-paths.cjs:7-27`). На Linux `anchor` = `app.getPath('userData')` (ветка `process.platform==='win32'?profileRoot:app.getPath('userData')`, `src/main.cjs:96`).
- **StorageLocation:** `src/storage-location.cjs` — `makePrivate` на не-Windows делает `chmod 0700` (`src/storage-location.cjs:74-77`); `processStart`/PowerShell и `guard`/`checkMaintenance` вызываются только под `process.platform==='win32'` (`src/storage-location.cjs:525,532`); нормализация путей и `excluded` учитывают регистр только на Windows (`src/storage-location.cjs:16-17,301,343`); `freeBytes` использует `fs.statfsSync` (`src/storage-location.cjs:97`). Есть риск симлинков в пути — см. раздел 4.
- **Окно:** `src/main-window.cjs` — выбор иконки `.ico`/`.png` по платформе (`src/main-window.cjs:11`), `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` (`src/main-window.cjs:19-32`), защита от навигации/новых окон (`src/main.cjs:859-865`), восстановление окна `watchWindow` (`src/main-window.cjs:52-147`).
- **Preload:** `src/preload.cjs` — узкий мост `window.craftlink` без утечки `ipcRenderer` и без проверок `navigator.platform`/User-Agent; `webUtils.getPathForFile` и in-memory fallback для вставленных файлов (`src/preload.cjs:40-46`) кроссплатформенны; WGC-часть (`sharedTexture`, `gameCapture`, `src/preload.cjs:3-37`) безопасно отключается, если `sharedTexture` отсутствует (`nativeFrames` = false).
- **Язык интерфейса:** `src/native-language.cjs` — чтение/запись `interface-language.json` с `mode: 0o600`.

### 1.2. Ядро сети, звонков и профиля

- **`src/core/session.cjs`, `certificate.cjs`, `invite.cjs`, `protocol.cjs`, `reconnect.cjs`, `guest-switch.cjs`** — не содержат платформенных веток (`process.platform`, `.exe`, PowerShell отсутствуют); TLS-сервер/клиент, UDP, валидация протокола и переподключение используют только Node.js API и переносимы.
- **`src/core/interface-observer.cjs`** — полностью кроссплатформенный опрос `os.networkInterfaces()` (`src/core/interface-observer.cjs:5-23,27-47`); отсутствие `RouteWatch` на Linux не отключает опрос (см. `src/main.cjs:167-177`).
- **Криптография профиля и карточек:** `src/direct/identity.cjs` — Ed25519-подписи, `publicCard`/`parseCard`/`shareCard` (`CCF1:`), `seal`/`unseal` (scrypt + AES-256-GCM, `src/direct/identity.cjs:56-73`), `ProfileStore`/`ChatStore` (AES-256-GCM для сообщений и вложений, `src/direct/chat-store.cjs:91-104`), `src/friends/account-card.mjs`, `src/friends/account-address.mjs`, `identity-verification.cjs` (кроме текста и флага `localStorageProtected`).
- **Direct-логика:** `src/direct/personal-chats.cjs`, `personal-attachments.cjs`, `networks.cjs`, `links.cjs`, `relay-client.cjs`, `service.cjs` — переносимы; исключения: доступ к keyring через `ProfileStore`/`ChatStore`/`GroupStore`, сообщение «Windows-приложения» (`src/direct/service.cjs:1024`) и недоступность локального TURN-помощника.
- **Группы:** `src/groups/model.cjs`, `service.cjs`, `files.cjs`, `transfer.cjs`, `recovery.cjs`, `voice.cjs`, `file-blobs.cjs`, `file-handoff.cjs` — переносимы (SQLite через встроенный `node:sqlite`, `fs.linkSync`, `statfs`); блокер — только `GroupStore.open` (`src/groups/store.cjs:19-23`) и Windows-комментарии/`Zone.Identifier` в смежных модулях.
- **Файлы:** `src/files/storage.cjs` — `ShelfStorage` использует `fs.open`, `linkSync`, `statfs`, `createHash`, проверку `nlink`/`dev`/`ino`; NTFS-метка `Zone.Identifier` выполняется только на Windows (`src/files/storage.cjs:98-101,149-152`); `saved-download.cjs` использует `realpathSync.native`, `lstat` и `birthtimeNs`, переносимо; `pending-download-cleanup.cjs`, `partial-journal.cjs` — обычные Node FS-операции (но на Linux журнал не создаётся, см. раздел 2).
- **Медиа-транспорт:** WebRTC в рендерере (`src/renderer/peer.mjs`, `stream-codec.mjs`, `media-relay-route.mjs`), WebAudio-микшер/гейны/лимитеры (`src/renderer/audio.mjs`), захват микрофона через `getUserMedia` (`src/renderer/audio.mjs:297-329`), перечисление устройств (`src/renderer/app.mjs:1780-1790`). Платформенных проверок в `peer.mjs` нет.

### 1.3. Диагностика

- **`src/diagnostic-reports/contract.cjs`** — строгая схема событий, допускает `platform: 'linux'` (`src/diagnostic-reports/contract.cjs:38`), `arch: 'x64'` и т.д.
- **`src/diagnostic-reports/reports.cjs`** — собственный ZIP32-писатель на `node:zlib` (`deflateRaw`, `crc32`, `src/diagnostic-reports/reports.cjs:119-151`), фиксированный набор ASCII-имён (`README_RU.txt`, `events.jsonl`, `summary.json`, `manifest.json`, `SHA256SUMS.txt`, `src/diagnostic-reports/reports.cjs:140-151`), redaction через типизированный контракт и повторную валидацию при чтении/экспорте (`src/diagnostic-reports/reports.cjs:92-115,155-169`), проверки симлинков/`nlink`/inode (`src/diagnostic-reports/reports.cjs:14-28,30-45`), атомарная запись с `0o600` (`src/diagnostic-reports/reports.cjs:212-229`). Всё это кроссплатформенно; `fs.statfs` в `manager.cjs:36` поддерживается Node 22 на Linux.
- **`src/diagnostic-reports/manager.cjs`** — сессия записи, лимиты, `resources.main`, `media.sample` по одноразовому ticket, `boundary()` при смене профиля/выходе (`src/diagnostic-reports/manager.cjs:101-240`). `platform` берётся из `process.platform` (`manager.cjs:114`); `openDirectory` — `shell.openPath` (`src/main.cjs:322`).
- **`src/renderer/diagnostic-recorder.mjs`, `diagnostic-media.mjs`, `diagnostics.mjs`** — формирование сводок и UI; Windows-специфика только в текстовых строках WASAPI/MMCSS (`src/renderer/diagnostics.mjs:39,60`) и WGC (`:87`).
- **`scripts/compare-diagnostics.cjs`** — офлайн-сравнение отчётов, не зависит от ОС.

### 1.4. Рендерер и прочее

- **`src/renderer/index.html`, `app.mjs`, `peer.mjs`, `audio.mjs`, `private-chat.mjs`, `groups.mjs`, `room-files.mjs`, `workspace.mjs`** — платформа определяется через `await api.environment()` (`src/renderer/app.mjs:2635-2645`), а не через `navigator.platform`/User-Agent. `navigator.platform`, `userAgent`, `process.platform` в рендерере не используются (проверено поиском).
- **`src/assistance/window.cjs`, `controller.cjs`, `room.cjs`, `contact.cjs`, `channel.cjs`, `board*.js/css/html`** — доска помощи и её окно не содержат Windows-only вызовов (`src/assistance/window.cjs:1-101`); переносимы. Windows-only только удалённый помощник Windows (`src/assistance/desktop.cjs`).
- **`src/chat-links.cjs`, `src/youtube-player.cjs`, `src/notice-center.cjs` (логика), `src/storage-controls.cjs`** — в основном переносимы (у `notice-center.cjs` проблема только с `displayBalloon`/иконкой, см. раздел 2).
- **`scripts/check.cjs`** — синтаксическая проверка всех `*.cjs/mjs/js` через `node --check`, кроссплатформенна (`scripts/check.cjs:18-25`); `scripts/build-*.cjs`, `package-win.cjs`, `package-*.py`, `public-release.py`, `handoff.cjs`, `verify-windows-payload.cjs` — Windows-only (см. таблицу).
- **Кодировка/форматы:** JSON, SQLite (`node:sqlite`, `src/direct/chat-store.cjs:48`, `src/groups/store.cjs:3`), `fs`-флаги `0o600/0o700` рассчитаны и на POSIX.

---

## 2. Windows-only модули и места

Таблица сгруппирована по областям. В колонке «Поведение на Linux» указано фактическое поведение по коду (или «проверить на .250», если поведение зависит от Electron/портала).

### 2.1. Хранилище ключей / `safeStorage`

| № | Файл:строка | Что делает | Поведение на Linux | Приоритет |
|---|---|---|---|---|
| 1 | `src/direct/identity.cjs:74-80` | `protectedWrite()` требует `storage.isEncryptionAvailable()` и на Linux запрещает `getSelectedStorageBackend()==='basic_text'`, иначе `throw Error(tr('Хранилище ключей ОС недоступно.'))`; шифрует `storage.encryptString(JSON.stringify(data))`. | Без keyring (`basic_text`) **нельзя создать/сохранить профиль LINK**: `ProfileStore.write` (`:116-118`), `create`/`import` (`src/direct/service.cjs:99-103,1022-1027`), сохранение библиотеки (`src/library/service.cjs:45-48`), обновление профиля при любом изменении. | **P0 · MVP-1** |
| 2 | `src/direct/chat-store.cjs:39-43` | `ChatStore.open()` проверяет `isEncryptionAvailable()` и запрещает `basic_text`; создаёт/шифрует метаданные SQLite (`:54-62`). | Бросает исключение; `PersonalChats.open()` ловит его и отключает локальную историю (`src/direct/personal-chats.cjs:27-35`), после чего `usable()` = false и личные чаты недоступны (`personal-chats.cjs:41,47-53`). На Linux уже есть `chmod 0o600` (`chat-store.cjs:54`) — это плюс. | **P0 · MVP-1** |
| 3 | `src/groups/store.cjs:19-23` | `GroupStore.open()` требует keyring и запрещает `basic_text` на Linux; комментарий «protected by this Windows account's keystore» (`:7`). | Бросает ошибку; `Groups.start()` ловит и выставляет `active=false`, `issue` (`src/groups/service.cjs:19-22`); список групп пуст, создание/вход в группы недоступны. | **P0 · MVP-1** |
| 4 | `src/friends/account-profile.cjs:11-13,19-24` | `available()` требует `safeStorage` и не-`basic_text` на Linux; `save()` иначе бросает «Хранилище ОС недоступно. Вход действует до закрытия приложения.», `load()` возвращает `null`. | Запоминание входа Jabber/аккаунта не работает: `internet` `save` → ошибка (`src/main.cjs:526`), `load` → `null` (`:524`); текст ошибки вводит в заблуждение (вход не сохраняется даже до закрытия). | **P0 · MVP-1** (если вход в аккаунт входит в MVP-1; иначе P1) |
| 5 | `src/main.cjs:914` (и `:899`) | `AccountProfile(userData, safeStorage)`; в `:899` `new ProfileStore(userData, safeStorage)` — но этот блок под `if (process.platform==='win32')` (`:893-912`) и на Linux не исполняется. | `AccountProfile` на Linux переходит в режим «нет keyring» (см. №4). Профильный `safeStorage` из `:899` на Linux не используется, но `direct/ipc.cjs:60` создаёт `ProfileStore(..., safeStorage)` при первом `direct`-запросе. | **P0 · MVP-1** (в составе №1) |
| 6 | `src/direct/identity-verification.cjs:55-56`; `src/renderer/identity-verification.mjs:35-37` | `localStorageProtected` = `isEncryptionAvailable() && !(linux && basic_text)`; UI пишет «История и очередь сообщений защищены хранилищем Windows на этом ПК.». | При keyring `true` (но текст остаётся про Windows); без keyring `false` и сообщение «Защищённое локальное хранилище недоступно.». Требуется платформенно-нейтральный текст («хранилищем ОС/связкой ключей»). | **P1 · MVP-1/2** (текст/корректность) |
| 7 | `src/library/service.cjs:32-47` | Загрузка/сохранение библиотеки через `store.storage.decryptString/encryptString` и `protectedWrite`. | Без keyring `Library.save()` бросает; `DirectService.start()` ловит ошибку конструктора (`src/direct/service.cjs:70-73`) и помечает `libraryError`; библиотека недоступна. При keyring — работает (но см. ограничения манифеста в 2.4). | **P2 · MVP-3** (после keyring — P1) |
| 8 | `src/main.cjs:6,899,914`; `src/direct/ipc.cjs:6,60` | Импорт и передача `safeStorage` в хранилища. | Точки внедрения нового `KeyStore`-провайдера; см. план в разделе 3. | **P0 · MVP-1** |

> Примечание: `isEncryptionAvailable()` на Linux может возвращать `true` и при `basic_text`, поэтому проверять нужно именно backend (`getSelectedStorageBackend()`), как уже сделано в коде. На Hyprland Electron может не выбрать `gnome_libsecret` автоматически, даже если keyring запущен; см. раздел 3.

### 2.2. Захват экрана, звук системы, игра, окна

| № | Файл:строка | Что делает | Поведение на Linux | Приоритет |
|---|---|---|---|---|
| 9 | `src/main.cjs:643-671` | `sources`: `desktopCapturer.getSources({types:[type], thumbnailSize: 300×180})`, фильтр `source.id.startsWith(type + ':')` (`:656`), до 200 источников, `inspectSources` для окон (`:658`), `scopedAudio` (`:666`). | На Wayland/portal `getSources` может сам открывать системный выбор источника; формат `source.id` может не начинаться с `screen:`/`window:` → после фильтра список пуст («Экраны не найдены»). `inspectSources` на Linux всегда пуст (`window-sources.cjs:15-16`) → `verifiedWindow:false`, `scopedAudio:false`. Для обычного показа окно остаётся выбираемым (блокировка только в `playPicking`, `app.mjs:1544-1547`), для Play/Assist — нет. | **P0 · MVP-1** |
| 10 | `src/main.cjs:763-793` | `setDisplayMediaRequestHandler`: одноразовый `captureSelection`, проверка `trustedFrame`, повторный `getSources` (`:773-777`), сверка владельца окна, `callback({video: source})`, опция `{useSystemPicker: false}` (`:793`). | На Wayland portal повторный `getSources` внутри обработчика может открыть второй портальный диалог; при `useSystemPicker:true` обработчик может не вызываться/`request.frame` может быть невалиден (проверить на .250). На X11/XWayland схема ближе к Windows, но `inspectSources` пуст → `selected.owner` отсутствует, проверка `identical` пропускается (`:779-782`), что для обычного показа допустимо. `request.videoRequested` и `trustedFrame` — потенциальные точки отказа на portal (проверить). | **P0 · MVP-1** |
| 11 | `src/main.cjs:672-693` | `select-source`: проверка свежести списка (60 с), `withAudio && !systemAudioSupported` → ошибка «Системный звук в этой версии поддерживается только в Windows.» (`:680-682`), `play` требует `verifiedWindow` (`:685-686`), `audioPlan` (`:687`), выдача TTL-токена (15 с, `:33,691`). | Видео-показ без звука (`withAudio:false`) проходит. Со звуком — ошибка на `:681`. На Linux `play`/`assist` невозможны (нет verifiedWindow) — ожидаемо. | **P0 · MVP-1** (видео), **P1** (звук) |
| 12 | `src/window-sources.cjs:4,15-16,43-58,60-71` | `helper = bin/link-audio.exe`; `probe()` для не-Windows возвращает `[]`; `inspectSources` → пустая Map; `audioPlan` для `application`/`game` требует `validOwner` и `hwnd` из `window:<hwnd>:<0/1>` (`:6-13,64-71`). | `inspectSources` всегда пуст; `audioPlan` для `application`/`game` вернёт `null` → `select-source` бросит «Выберите режим звука.» даже при включённом `systemAudioSupported`, если рендерер пришлёт `audioMode:'application'` для окна. Для Linux нужен режим только `system` (monitor) и отключение проверки владельца. | **P1 · MVP-1/2** |
| 13 | `src/protected-audio.cjs:3-6,31-37,48` | `ProtectedAudio` запускает `bin/link-audio.exe` (`--window-audio` для приложения), ждёт заголовок `CCPCM01\n`/`CCPCM02\n`, читает PCM 48 кГц stereo s16le (кадр 4 байта, `:10`), таймаут 5,5 с (`:48`), парсит `CCPCMSTAT1` (WASAPI/MMCSS, `:15-16,18-29`). | На Linux `spawn` несуществующего `.exe` → событие `error` → `stop()` → `reject('Защищённый захват звука остановлен.')`; `openProtectedAudio` (`src/renderer/capture.mjs:38`) падает, `startCapture` ловит (`src/renderer/app.mjs:1679`) и показывает тост «Windows не открыла защищённый звук…» (`:1726`). Видео продолжается без звука. | **P1 · MVP-1/2** (звук системы) |
| 14 | `src/main.cjs:204`; `src/renderer/app.mjs:1479-1483,1567-1584,1726` | `systemAudioSupported = platform==='win32' && winBuild>=19041`; UI гасит чекбокс `withSystemAudio`, скрывает `audioScopeRow`, при окне посылает `audioMode = audioScope.value` (по умолчанию `'application'`, `app.mjs:1483,1569`). | `systemAudioSupported:false` → звук системы недоступен, чекбокс выключен, подсказка «На этой системе доступен показ без звука компьютера». Если просто включить флаг на Linux, рендерер для окна всё равно пришлёт `application` → `audioPlan` вернёт `null`; нужна правка и main, и рендерера. | **P1 · MVP-1/2** |
| 15 | `src/game-capture.cjs:14,48-68,125` | WGC-захват игры через `require('../bin/link-wgc.node')`, `sharedTexture.importSharedTexture/sendSharedTexture`, NV12/D3D11, коды ошибок Windows. | `sharedTexture` в Electron Linux отсутствует/не имеет методов → `start()` возвращает `false` (`:50-52`), исключения ловятся (`:67`). `gameCapture` не активен; Play/Assist на Linux отключены в UI. | **P2 · MVP-3** |
| 16 | `src/main.cjs:45-69,694-704`; `src/preload.cjs:3-37` | `GameCapture` и IPC `game-capture`, `sharedTexture`-получатель в preload. | Безопасно неактивно (см. №15); `preload.gameCapture` возвращает `false` при `!nativeFrames` (`preload.cjs:30`). | **P2 · MVP-3** |
| 17 | `src/main.cjs:580-590`; `src/renderer/app.mjs:2637-2642` | `recording-privacy` открывает `ms-settings:privacy-*` (только `win32`, иначе `null`); `capture-border-settings` — `ms-settings:privacy-graphicscapturewithoutborder` (только `win32`/build>=20348). | Возвращают `null`/`false`; UI скрывает блоки на не-Windows (`captureBorderInfo.hidden=!windows`, `borderSettings.hidden=!supported`). Безопасно. | **P2 · MVP-2/3** |
| 18 | `src/main.cjs:367-374`; `src/assistance/desktop.cjs:8-17,37-46`; `src/renderer/desktop-help.mjs:24` | `desktop-help` работает только при `process.platform==='win32'` (`main.cjs:369`); `wizard()` запускает `bin/link-play.exe --assistance-check/--assistance-open`. | На Linux `focused()` всегда `false` → команда возвращает `'busy'` (не `'unavailable'`); UI скрыт (`desktop-help.mjs:24`). При прямом вызове `wizard()` получит `ENOENT` и вернёт `'unavailable'`, без краша. | **P2 · MVP-3** |
| 19 | `src/main.cjs:383-396`; `src/renderer/play-panel.mjs:123`; `src/play/overlay.cjs:164-171` | `launcher`/`overlay` для Play Together: `launcher` возвращает `null`, если `process.platform!=='win32'` (`main.cjs:384`); рендерер включает Play только на `win32` (`play-panel.mjs:123`); overlay использует `alwaysOnTop('pop-up-menu')`, `skipTaskbar`, `focusable:false`. | Play Together на Linux скрыт/недоступен; IPC `play` всё равно зарегистрирован (`main.cjs:375`), но UI его не вызывает. | **P2 · MVP-3** |
| 20 | `src/main.cjs:339-365`; `src/play/adapter-control.cjs:47-69,156-160`; `src/play/adapter-setup.cjs:17-23,91-160` | Настройка/проверка геймпад-адаптера: `power` только `win32&&x64` (`main.cjs:339`); `enabled()` только `win32&&x64` (`main.cjs:359`); `adapter-setup.supported()` требует Windows 10 1903+ x64 и качает `viiper.exe`/`USBip-*.exe`, PowerShell-скрипты. | `adapterControl.run()` сразу возвращает `{state:'unsupported'}` (`adapter-control.cjs:69`); UI `play-adapter.mjs:22,99` показывает «Настройка доступна в … Windows». Безопасно. | **P2 · MVP-3** |
| 21 | `src/renderer/app.mjs:1726`; `src/renderer/chat-composer.mjs:77` | Тексты ошибок: «Windows не открыла защищённый звук…», «Проверьте доступ к устройствам … в параметрах конфиденциальности Windows». | На Linux показываются Windows-формулировки; нужно заменить на платформенно-нейтральные (или Linux-специфичные) в ru/en (`src/renderer/l10n/en.json`, соответствующие ключи). | **P2 · MVP-1/2** (текст) |
| 22 | `src/renderer/audio.mjs:265-269` | `setOutput(sinkId)`: если `AudioContext.setSinkId` недоступен и `sinkId` не пуст — ошибка «…Используйте устройство по умолчанию Windows.». | В Chromium Linux `AudioContext.setSinkId` обычно есть; если нет — текст про Windows. В остальном выбор вывода переносим (проверить на PipeWire). | **P2 · MVP-2** (текст/проверка) |

### 2.3. Трей, уведомления, меню, обновления, целостность

| № | Файл:строка | Что делает | Поведение на Linux | Приоритет |
|---|---|---|---|---|
| 23 | `src/main.cjs:833-848` | Создание `Tray` и `attachTray` только под `if (process.platform === 'win32')`; иконка `craftlink.ico` (`:837`); `Notification` с иконкой `.ico` (`:838`); при ошибке — диалог «Значок в трее недоступен…» (`:844-847`). | На Linux `trayController` не создаётся; `tray-state`/`ring`/`offerUpdate` работают через `?.` (без трея). Закрытие окна не перехватывается (`tray.cjs` не подключён) → окно закрывается, `window-all-closed` → `app.quit()` (`main.cjs:924`). Уведомлений и индикации звонка в трее нет. | **P1 · MVP-2** |
| 24 | `src/tray.cjs:39,45-48,49-57`; `src/main.cjs:111` | `tray.on('click', show)`; подписка на Windows-события `query-session-end`/`session-end`; `close` → `preventDefault` + `window.hide()` (сворачивание в трей). | На Linux события `query-session-end`/`session-end` не приходят; `click` на AppIndicator может не доставляться (меню остаётся рабочим); `hide()` работает. Второй экземпляр вызывает `reveal(mainWindow)` (`main.cjs:111`), что в Wayland зависит от композитора (фокус может не передаться — проверить). | **P1 · MVP-2** |
| 25 | `src/notice-center.cjs:10-32,50-59` | `tray.on('balloon-click')` (`:32`), `tray.displayBalloon()` (`:30`), `createNotification` (`:52`), при `failed` — снова `balloon()` (`:57`), `window.flashFrame` (`:50`). | `Tray.displayBalloon` и событие `balloon-click` — Windows-only API. Если `createNotification` вернёт `null` (например, `Notification.isSupported()===false` без демона уведомлений) или `native` упадёт, вызовется `balloon()` → `TypeError: tray.displayBalloon is not a function`; внутри `catch` снова `balloon()` → исключение выходит из `show()` (потенциальный необработанный reject в IPC `ring`/`internet`). При рабочем демоне уведомлений `new Notification` работает. | **P1 · MVP-2** |
| 26 | `src/main.cjs:913`; `src/main-window.cjs:18` | `Menu.setApplicationMenu(null)`; `autoHideMenuBar: true`. | Меню приложения на Linux отсутствует (нет стандартных пунктов Copy/Paste/Reload/DevTools); горячие клавиши рендерера работают, но, например, открыть DevTools в dev-режиме нечем. Не блокер MVP-1. | **P2 · MVP-2** |
| 27 | `src/main.cjs:922-924`; `src/tray.cjs:50-56` | Выход по `window-all-closed`; скрытие в трей зависит от наличия `trayController`. | Без трея закрытие окна = выход (приемлемая деградация); с треем — скрытие, пока `quitting` не выставлен в `before-quit` (`main.cjs:926-935`). | **P1 · MVP-2** |
| 28 | `src/release-update.cjs:40-41,80-99`; `src/update-service.cjs:10,57,80` | `supported = process.platform==='win32' && process.arch==='x64'` (`release-update.cjs:41`); `install-release` бросает «Этот установщик предназначен для Windows x64.» (`:82`); `UpdateService.start()` бросает то же (`update-service.cjs:80`); `schedule()` не планирует проверки при `!supported` (`:57`). | Автообновление на Linux отключено: проверки не запускаются, установка невозможна; ручной `releases.check` вернёт `unsupported`/ошибку. `registerUpdates` всё равно создаёт `UpdateService`, `cleanup`/`restore` работают. | **P2 · MVP-3** |
| 29 | `src/renderer/update-controls.mjs:15,62` | Всегда показывает блок `githubUpdates` (`:15`), при `!supported` выводит «Этот установщик предназначен для Windows x64.» (`:62`), дизейблит кнопки. | В настройках Linux-сборки виден блок обновлений с сообщением про Windows x64. Для MVP-1 лучше скрыть блок или показать «Обновления для Linux не настроены». | **P2 · MVP-3** (текст/UI) |
| 30 | `src/offline-update.cjs:19-26`; `src/release-version.cjs:12` | Подписанный офлайн-пакет `LINKUPD1...`, имя установщика всегда `CRAFTCODE-LINK-<ver>-Setup-x64.exe`; проверка RSA-PSS. | Криптография переносима, но формат/имя привязаны к Windows Setup `.exe`; на Linux офлайн-обновление неприменимо. | **P2 · MVP-3** |
| 31 | `src/main.cjs:209-215`; `src/install-integrity.cjs:11-189,266-290` | `installed: app.isPackaged && process.platform==='win32'` (`main.cjs:211`); каталог `files` содержит `CRAFTCODE-LINK.exe`, `resources/app/src/...`, `bin/*.exe`, `wintun.dll` (`install-integrity.cjs:12-188`). | В dev-режиме и на Linux `installed=false` → `verifyInstalledVersion` возвращает `{status:'not-packaged'}` (`install-integrity.cjs:266-267`); UI не показывает ошибку. Если попытаться включить проверку на Linux, она вернёт `mismatch`/`unavailable` из-за Windows-каталога. | **P2 · MVP-2/3** |
| 32 | `src/graphics.cjs:31-34,56-59` | `canSwitch` только `win32`; `setPlayback` при `!canSwitch` бросает «Недопустимое значение настройки.»; `automatic`/`disable-accelerated-video-encode` работают на всех платформах. | Переключатель игрового режима воспроизведения (field trial `WebRTC-ForcePlayoutDelay`) на Linux недоступен; общий переключатель GPU-ускорения работает. Проверить, скрывает ли UI `restartPlayback` при `canSwitch:false`. | **P2 · MVP-2/3** |
| 33 | `src/main.cjs:536-539`; `src/renderer/app.mjs:1366` | `internet op:'show-executable'` — только `win32 && app.isPackaged`, `shell.showItemInFolder(process.execPath)`; кнопка скрыта на не-Windows. | Возвращает `undefined`, кнопка скрыта. Безопасно. | **P2 · MVP-2** |
| 34 | `src/main.cjs:96-107,100-102,519`; `src/storage-location.cjs:74-77,99-106,525,531-539` | Специфика путей: `freshDirectory` рядом с `process.execPath` для упакованной сборки (`main.cjs:101`), `anchor` по платформе (`:96`), PowerShell в `StorageLocation` (вызовы только под `win32`), `roots` для `writeCard` (`:519`). | В dev-режиме (`npm start`) `freshDirectory` не задан; `checkMaintenance`/`guard` — no-op. В будущей упакованной Linux-сборке (AppImage/read-only `/opt`) создание `CRAFTCODE LINK Data` рядом с исполняемым файлом может быть невозможно; потребуется отдельная политика каталога данных. | **P2 · MVP-3** (упаковка) |

### 2.4. Игры, библиотека, Play Together, помощь, сеть, скрипты, нативные модули

| № | Файл:строка | Что делает | Поведение на Linux | Приоритет |
|---|---|---|---|---|
| 35 | `src/game/windows.cjs:135-151`; `src/game/network.cjs:62-86` | `launch()` запускает `bin/link-game.exe` через PowerShell `Start-Process -Verb RunAs` (UAC), с `wintun.dll`; на не-Windows бросает «Игровой адаптер доступен в Windows.». | Включение игровой сети в UI (`game-panel.mjs:347`) приводит к ошибке `e.message` = «Игровой адаптер доступен в Windows.»; `GameNetwork.start()` ловит и сохраняет `error` (`network.cjs:85`). При этом создание комнаты, приглашения, чат и передача файлов через игровую комнату остаются доступны (логика `game/room.cjs`, `game/files.cjs` переносима), но без виртуального адаптера LAN-трафик игры не идёт. | **P2 · MVP-3** |
| 36 | `src/game/launcher.cjs:6-11,27-39`; `src/game/unreal-launch.cjs:18-20,43,62`; `src/game/generals-options.cjs:22-28,43-47` | Выбор/запуск игры: `selectGame` требует `win32` (`launcher.cjs:29`), `launchSelection` принимает только `^[a-z]:[\\/].+\.exe$` (`:8`); Unreal-запуск проверяет `platform!=='win32'` (`unreal-launch.cjs:20`), фильтр «Приложение Windows»/`.exe` (`:43`), `path.win32` (`:62`); `generals-options` читает реестр через PowerShell (`generals-options.cjs:22-28`). | Выбор игры на Linux бросает «Запуск игр доступен в Windows.»; кнопка/панель запуска в UI остаётся, но завершается ошибкой. `generals-options` недостижим (нет Windows-пути выбора). | **P2 · MVP-3** |
| 37 | `src/library/manifest.cjs:16-19`; `src/library/import.cjs:229`; `src/library/lifecycle.cjs:51-56`; `src/library/install.cjs:54` | `verifyTree()` требует `build.platform==='win32-x64'` и `entry` с `.exe`; импорт ищет исполняемые `.exe` (`import.cjs:229`); запуск спавнит `build.entry` (`lifecycle.cjs:56`); ограничение длины пути Win32-260 только на `win32` (`install.cjs:54`). | Опубликовать/установить/запустить Linux-сборку через библиотеку нельзя: `LIBRARY_INVALID_BUILD`; существующие Windows-сборки тоже не запустятся без Wine (не поддерживается). Метаданные/арт/сеть библиотеки работают при keyring. | **P2 · MVP-3** |
| 38 | `src/play/device.cjs:8`; `src/play/xbox.cjs:8`; `src/play/adapter-power.cjs:5`; `src/play/adapter-control.cjs:4`; `src/play/adapter-setup.cjs:17-23,91-160`; `src/play/ipc.cjs:7,25,82` | Помощник `bin/link-play.exe` (ввод, XInput, power, VIIPER/usbip-win2); `globalShortcut` `Control+Shift+F9`/`Shift+\`` (`ipc.cjs:7,82`); overlay `BrowserWindow` с `alwaysOnTop`/`skipTaskbar`. | UI Play Together отключён на не-Windows (`play-panel.mjs:123`); IPC-обработчики зарегистрированы, но не вызываются из UI. `globalShortcut` на Wayland может не работать (нужен portal GlobalShortcuts) — для MVP-1 не важно. | **P2 · MVP-3** |
| 39 | `src/assistance/desktop.cjs:6-17,37-46`; `src/renderer/desktop-help.mjs:24,77-84` | «Удалённый помощник Windows» запускается через `bin/link-play.exe` (`:10`), диалоги и тексты про Windows Remote Assistance. | На Linux UI скрыт (`platform==='win32'`), `wizard()` вернул бы `'unavailable'`; доска помощи (`assistance/window.cjs`, `room.cjs`) работает независимо. | **P2 · MVP-3** |
| 40 | `src/media/peer-turn.cjs:5-9`; `src/direct/service.cjs:691` | Локальный TURN-помощник `bin/link-peer-turn.exe`, `available()` проверяет наличие файла (`peer-turn.cjs:6`); `friendSignal` рекламирует `mediaRelay` только при `available()` (`service.cjs:691`). | `available()` = false (нет `.exe`), локальный резервный TURN не создаётся; `media-relay-ice` возвращает `[]` (`direct/ipc.cjs:182`). Звонки идут напрямую/LAN/через настроенный STUN/TURN; для NAT-сценариев без публичного TURN возможны проблемы (риск). Go-исходник `native/peer-turn/main.go` кроссплатформенный, но скрипт собирает только `GOOS=windows` (`scripts/build-peer-turn.cjs:19`). | **P2 · MVP-2/3** |
| 41 | `src/core/route-watch.cjs:7,22` | Наблюдатель таблицы маршрутов Windows (`bin/link-route-watch.exe`); `start()` возвращает `false`, если `platform!=='win32'` (`:22`). | Подсказок `route-table` нет; `InterfaceObserver` продолжает опрашивать интерфейсы каждые 3 с (`main.cjs:167-177`), `networkChanged('interface')` и `resume`-события работают. Корректная деградация. | **P2 · MVP-2** |
| 42 | `src/install-integrity.cjs:11-189`; `src/main.cjs:211` | Список компонентов Windows-сборки (`.exe`, `wintun.dll`, `resources/app/src/...`). | См. №31; на Linux не используется (`not-packaged`). | **P2 · MVP-3** |
| 43 | `src/main.cjs:40,893-912`; `src/files/partial-journal.cjs:25-37`; `src/files/storage.cjs:22-23,127-128,203`; `src/groups/files.cjs:404,415` | `PartialJournal` и восстановление незавершённых загрузок создаются только под `win32` (`main.cjs:893-912`); на Linux `partialJournal=null`. | Обычные передачи файлов работают (`ShelfStorage` с `journal=null`, optional chaining в `track/forget`). Постоянная докачка (`resumable`) и `reopen()` на Linux не работают: `journalRecord` = `undefined` → `fail()` (`storage.cjs:127-128`); групповая `recovery.begin` пропускается при `!shelf.journal` (`groups/files.cjs:415`). После аварийного выхода частичные `.part` не отслеживаются/не чистятся. | **P1 · MVP-1/2** (базовая передача файлов — P0, уже работает; resume/cleanup — P1) |
| 44 | `src/files/storage.cjs:13-16,98-101,149-152` | `safe()` дополнительно запрещает Windows-имена (`con`, `aux`, `nul`, `com1`, `lpt1`), `:`/`*`/`?` и т.п.; `Zone.Identifier` пишется только на NTFS/Windows. | Имена файлов на Linux излишне нормализуются (например, `aux.txt` → `_aux.txt`, `a:b` → `a_b`), но без потери данных; NTFS-метка не пишется (на Linux аналог не требуется). | **P2 · MVP-1/2** |
| 45 | `src/files/offer-check.cjs:4,31` | Для отображаемого имени использует `path.win32.basename(filename)`. | На Linux файл с обратным слэшем в имени (`a\b.txt`) отобразится как `b.txt` (только отображение прогресса проверки; сам путь и SHA не меняются). | **P2 · MVP-1** (косметика) |
| 46 | `src/direct/service.cjs:1022-1027` | При импорте профиля с другим `root` сообщение «…нужен новый локальный профиль Windows-приложения.». | На Linux показывается та же Windows-формулировка; функционально импорт работает (если keyring доступен). | **P2 · MVP-1** (текст) |
| 47 | `src/storage-location.cjs:38-47` | `directory()` отклоняет любой симлинк в компонентах пути (не только Windows-специфика). | На Linux с dotfiles-конфигурацией (`~/.config` — симлинк) `StorageLocation.bootstrap()` может упасть с «Не удалось безопасно открыть расположение данных LINK», и приложение не запустится. Проверить на `.250`; при необходимости — политика для доверенных родительских симлинков или явная ошибка/подсказка. | **P1 · MVP-1** (риск запуска) |
| 48 | `src/renderer/app.mjs:2435`; `src/renderer/diagnostics.mjs:39,60,87`; `src/renderer/l10n/en.json:213,1092,2011-2012` | Текст `connectionHint` «Запустите CRAFTCODE-LINK.exe…»; диагностика печатает «WASAPI…» / «Планировщик звука Windows (MMCSS)» (MMCSS-строки только при наличии `timing.wasapi`, `diagnostics.mjs:57-65`); переводы про Windows keystore. | `connectionHint` практически не виден в Electron-окне (показывается только при открытии HTML в браузере); WASAPI-строки на Linux не появятся, если Linux-помощник не присылает `CCPCMSTAT1`; остальные тексты требуют нейтральной формулировки. | **P2 · MVP-1/2** (тексты) |
| 49 | `scripts/package-win.cjs:103-195`; `scripts/package-setup.py:25-43`; `scripts/package-portable.py:9-10`; `scripts/public-release.py:120-236`; `scripts/handoff.cjs:39-80`; `scripts/verify-windows-payload.cjs:9-104`; `scripts/package-playtest.cjs:1-149`; `scripts/build-wgc.cjs`; `scripts/build-audio.cjs`; `scripts/build-game.cjs`; `scripts/build-play.cjs`; `scripts/build-route-watch.cjs`; `scripts/build-peer-turn.cjs:19` | Сборка/упаковка/проверка Windows-релизов: `electron-v*-win32-x64.zip`, переименование `electron.exe` → `CRAFTCODE-LINK.exe`, NSIS-мастер, проверка PE-заголовков, Go-сборки с `GOOS=windows`, `cl.exe`/WGC, `-H=windowsgui`. | Неприменимы на Linux; `package.json:9-19` не содержит Linux-упаковки (только `pack:win`). Для MVP-1 запуск через `npm start` (dev Electron) возможен без этих скриптов; для поставки на Linux понадобится отдельная упаковка (tar/AppImage/deb) и политика обновлений. | **P2 · MVP-3** |
| 50 | `native/game-lan/main_windows.go`, `recovery_windows.go`, `vendor/*/wintun.dll`; `native/loopback/main_windows.go` (WASAPI); `native/play/*_windows.go`; `native/route-watch/main_windows.go`; `native/wgc/capture.cpp`; `native/peer-turn/main.go` + `scripts/build-peer-turn.cjs:19` | Нативные помощники: игровой адаптер (Wintun), WASAPI-loopback, Play/ввод/XInput/USB/IP, route-watch (ETW/Windows), WGC (Direct3D11/NV12), локальный TURN (Go/pion). | Только `native/peer-turn` написан на кроссплатформенном Go (без Windows-only импортов в `main.go`), но собирается скриптом только под `GOOS=windows` с `-H=windowsgui`; остальные каталоги — Windows-only. Для Linux нужны альтернативы: PipeWire/Pulse monitor (вместо loopback), TUN через `tun`/`systemd-networkd`/wireguard-go (вместо Wintun), XDG Desktop Portal RemoteDesktop/InputCapture (вместо SendInput/UI Automation) — задачи MVP-3. | **P2 · MVP-3** |
| 51 | `package.json:9-19,29`; `src/main.cjs:109-110,554-567`; `src/graphics.cjs` | Нет Linux-скриптов сборки/запуска, кроме `npm start` (`electron .`); `graphics` использует `app.getGPUFeatureStatus`, `app.isHardwareAccelerationEnabled`. | `npm start` должен работать после `npm ci` на Linux (Electron 45.2.3 скачает linux-x64). `graphics-playback` вернёт ошибку при `canSwitch:false` (`graphics.cjs:31,57`); `graphics-status`/`graphics-save` работают. | **P1 · MVP-1** (проверить запуск) |
| 52 | `src/main.cjs:855-856`; `src/main.cjs:738-746`; `src/main.cjs:763-793` | Проверка диапазона UDP WebRTC `45832–45863` (`getWebRTCUDPPortRange`), разрешения `media`/`display-capture`/`speaker-selection`/`local-network`. | Chromium Linux поддерживает `setWebRTCUDPPortRange`/`setWebRTCIPHandlingPolicy`; если диапазон не установится, `loadWindow()` бросит ошибку и окно не загрузится — проверить на `.250`. `speaker-selection` нужен для `selectAudioOutput` (в коде не используется; `setSinkId` работает без него). | **P0 · MVP-1** (проверить) |

---

## 3. Минимальный план правок для запуска MVP-1 на `.250`

Порядок шагов выбран так, чтобы после каждого шага можно было проверить конкретный сценарий. Изменения кода — минимальные, с сохранением модели безопасности проекта (контракт `IMPLEMENTATION_CONTRACT.md`, `SECURITY.md`, `AGENTS.md`): главный процесс владеет файлами/сетью/разрешениями, рендерер получает только узкий мост, ввод и согласие проверяются локально.

### Шаг 0. Подготовка окружения `.250` и первичная диагностика (без правок кода)

1. Проверить версию Node/npm (нужен Node `>=22.12`, `package.json:34`) и установить зависимости:
   - системные пакеты Arch: `gtk3`, `nss`, `alsa-lib`, `libxss`, `libnotify`, `xdg-desktop-portal`, `xdg-desktop-portal-hyprland`, `pipewire`, `pipewire-pulse`, `pipewire-audio`, `wireplumber`, `pulseaudio-utils` (для `parec`/`pactl`), `gnome-keyring`, `libsecret` (для `secret-tool`), `libayatana-appindicator` (для трея), `xdg-utils` (для `shell.openPath`), `qt6-wayland`/`qt5-wayland` (портал-пикер Hyprland), `vulkan-icd-loader`/`nvidia-utils` (NVIDIA 580);
   - `npm ci` в `repo-src` (скачает официальный Electron 45.2.3 linux-x64 и нативные prebuilds `hyperdht`/`sodium-native`/`udx-native`; если `npm ci` падает на postinstall Electron — проверить `ELECTRON_MIRROR`/сеть).
2. Запустить `npm start` (или `npx electron .`). Проверить: окно открывается, в консоли нет ошибок sandbox/GPU, `window.craftlink.environment()` возвращает `platform:'linux'`, `electron:'45.2.3'`, `systemAudioSupported:false`.
3. Проверить keyring:
   ```bash
   secret-tool store --label="test link" service craftcode-link-test key x   # ввести значение
   secret-tool lookup service craftcode-link-test key x
   ```
   и наличие `org.freedesktop.secrets` в D-Bus (`busctl --user list | grep -i secret`). Если `secret-tool` не работает — сначала поднять `gnome-keyring-daemon --start --components=secrets` (через `exec-once` в Hyprland или user unit), разблокировать связку при входе (PAM/greetd/uwsm) и убедиться, что `login` keyring разблокирован. Альтернатива — KWallet + `--password-store=kwallet6`.
4. Проверить `xdg-desktop-portal-hyprland`:
   ```bash
   systemctl --user status xdg-desktop-portal-hyprland xdg-desktop-portal
   ```
   и что в `~/.config/xdg-desktop-portal/portals.conf`/`hyprland-portals.conf` для `org.freedesktop.impl.portal.ScreenCast` выбран `hyprland` (а не `gnome`/`kde`/`gtk`). Проверить, что приложение запущено в сессии с `XDG_CURRENT_DESKTOP=Hyprland`, `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`.
5. **Критерий шага 0:** окно открывается, `safeStorage`-провайдер доступен (см. шаг 1), портал отвечает на тестовый `gdbus`/`getDisplayMedia`.

### Шаг 1. Keyring / `safeStorage`: провайдер ключей для Linux (P0)

**Цель:** создать локальный профиль, личные чаты, группы, запоминание входа и библиотеку на Linux без `basic_text`.

**1.1. Ввести единый слой `KeyStore` (новый файл, например `src/security/key-store.cjs`).**
Обёртка должна предоставлять тот же синхронный интерфейс, что используется сейчас (`isEncryptionAvailable()`, `encryptString(str) -> Buffer`, `decryptString(Buffer) -> string`, `getSelectedStorageBackend()`), чтобы заменить `safeStorage` в конструкторах без переписывания хранилищ.

Провайдеры по приоритету:
1. **Electron `safeStorage` с явно выбранным backend.** В начале `src/main.cjs` до `app.whenReady()` (до первого обращения к `safeStorage`) добавить выбор:
   - если `process.platform === 'linux'` и не задан `--password-store`, добавить `app.commandLine.appendSwitch('password-store', process.env.CRAFTCODE_PASSWORD_STORE || 'gnome-libsecret')` (для KWallet — `kwallet6`/`kwallet5`, проверять наличие);
   - либо запускать `npm start -- --password-store=gnome-libsecret`.
   Провайдер считается доступным, только если `safeStorage.isEncryptionAvailable()` и `getSelectedStorageBackend() !== 'basic_text'` (значения `gnome_libsecret`, `kwallet`, `kwallet5`, `kwallet6` — принимать; `basic_text`, `unknown` — нет).
2. **Secret Service через `secret-tool` (libsecret).** Если Electron не выбрал keyring (частая ситуация на Hyprland, т.к. `XDG_CURRENT_DESKTOP=Hyprland` не распознаётся Chromium), получать/создавать 32-байтный мастер-ключ через `secret-tool lookup/store` (`spawnSync('secret-tool', ['lookup','service','craftcode-link','profile', profileId])`, при отсутствии — `store`). Шифрование данных выполнять локально AES-256-GCM с этим ключом. Это не зависит от эвристики Electron и работает с `gnome-keyring`; для KWallet использовать `--password-store=kwallet6` + Electron `safeStorage`.
3. **Локальный ключ 0600 (только явный fallback).** Если Secret Service недоступен, предложить пользователю настройку «Разрешить локальный ключ для этого профиля» (по умолчанию выключено) и создать `app.getPath('userData')/keystore-v1.key`: 32 случайных байта, файл `0o600`, каталог `0o700`, `O_EXCL`; шифровать AES-256-GCM (nonce 12 байт, tag 16 байт) с AAD, включающим версию/назначение. Это **слабее** keyring: файл доступен любому процессу того же пользователя. По уровню защиты это ближе к модели `SECURITY.md:61,124` («приложения с правами той же учётной записи могут получить доступ»), но без жёстко зашитого пароля `basic_text`. Обязательно:
   - никогда не использовать `basic_text` (захардкоженный пароль Electron) для записи;
   - добавить префикс формата (например, `CCKS1` + версия + keyId), чтобы новые Linux-файлы не смешивались с сырым выводом `safeStorage` Windows; при чтении поддерживать старый формат (raw `safeStorage`), чтобы существующие Windows-профили/копии не ломались;
   - обновить `SECURITY.md` (раздел про хранилище ключей и Linux) и `docs/PRIVACY_RU.md` по правилам `AGENTS.md`.

**1.2. Заменить точки использования `safeStorage`.**
- `src/main.cjs:6,899,914`: импортировать `KeyStore`; создавать `keystore = new KeyStore({safeStorage, directory: app.getPath('userData'), settings: ...})` после `app.whenReady()` (или лениво), передавать `keystore` вместо `safeStorage` в `AccountProfile`, `ProfileStore`, `direct/ipc.cjs`.
- `src/direct/ipc.cjs:60`: `new ProfileStore(app.getPath('userData'), keyStore)`; прокинуть `keyStore` из `main.cjs` (например, в `directIPC({...})`).
- `src/direct/identity.cjs:74-80`: проверка `protectedWrite` должна спрашивать `storage`-обёртку; при `CCKS1`-формате `encryptString` уже возвращает Buffer, `writeProfileFile` не меняется. `ProfileStore.read` (`:88-90`): добавить понятную ошибку при `decryptString` (keyring разблокирован? профиль от другого ключа?). `ProfileStore.write` (`:116-118`) остаётся.
- `src/direct/chat-store.cjs:39-43,57,62`: `open()` проверяет `storage.isEncryptionAvailable()` (обёртка уже учитывает backend); метаданные SQLite шифруются/дешифруются обёрткой. `chmod 0o600` (`:54`) уже есть.
- `src/groups/store.cjs:21-22,30,36,48,63`: аналогично; заменить комментарий про Windows keystore (`:7`).
- `src/friends/account-profile.cjs:11-24`: `available()` — по обёртке; `save`/`load` без изменений формата (шифрует обёртка).
- `src/library/service.cjs:35,47`: через `s.store.storage` (уже обёртка).
- `src/direct/identity-verification.cjs:55-56`: `localStorageProtected` = `keystore.isEncryptionAvailable()` и backend не `basic_text`; для `local-key` можно возвращать `true` с оговоркой в тексте либо `false` (решить по политике; текст в `src/renderer/identity-verification.mjs:35-37` заменить на «хранилищем ключей ОС на этом ПК» / «локальным ключом профиля»).
- `src/direct/service.cjs:69`: `chats.open()` теперь не должен молча отключаться при рабочем keyring; при отказе keyring оставить текущее поведение (issue-сообщение), но с понятным текстом.

**1.3. Проверка шага 1 (PASS/BLOCKED):**
- `npm start` → создать профиль LINK → перезапустить → профиль на месте; `save`/`load` проходят.
- Создать личный чат (DM) → сообщение сохраняется после перезапуска; `link-personal-chats-v1.sqlite` имеет права `0600`.
- Создать группу → перезапуск → группа и история на месте.
- «Запомнить вход» в Jabber/аккаунте → перезапуск → вход сохранён; `forget` удаляет файл.
- Проверить, что при остановленном keyring приложение не падает, а показывает понятную ошибку и не пишет `basic_text`.

### Шаг 2. Показ экрана через PipeWire/portal (P0)

**2.1. Флаги запуска Electron на Wayland.**
- Основной режим: `--ozone-platform=wayland` (или `--ozone-platform-hint=auto`) и `--enable-features=WebRTCPipeWireCapturer,WaylandWindowDecorations` (если в Electron 45 `WebRTCPipeWireCapturer` уже включён по умолчанию — флаг не обязателен, но явный безопаснее). Можно добавить в `src/main.cjs` до `whenReady()` по `process.env.WAYLAND_DISPLAY && !process.argv.includes('--ozone-platform=x11')` либо запускать `npm start -- --ozone-platform=wayland --enable-features=WebRTCPipeWireCapturer`. Проверить, что Electron 45 на `.250` по умолчанию уже идёт через Wayland (в Electron 38+ Wayland включается по умолчанию при Wayland-сессии; проверить `environment.platform`/логи Chromium).
- Аварийный/диагностический режим XWayland: `ELECTRON_OZONE_PLATFORM_HINT=x11 npm start -- --ozone-platform=x11` (или `--ozone-platform-hint=x11`). В XWayland `desktopCapturer` использует X11-перечисление окон/экранов; нативные Wayland-окна могут не отображаться/быть чёрными — использовать как fallback для проверки, а не как основной путь на Hyprland.

**2.2. Развилка выбора источника: системный пикер портала или собственный список.**
На Wayland/Hyprland портал `xdg-desktop-portal-hyprland` сам показывает выбор монитора/окна. Нужно выбрать один из двух вариантов и закрепить его в коде:

- **Вариант A (рекомендуется для Hyprland, минимум кода): системный пикер.**
  - В `setDisplayMediaRequestHandler` (`src/main.cjs:793`) на Linux/Wayland передавать `{ useSystemPicker: true }`; при этом Chromium/Electron показывает портальный выбор, а обработчик может не вызываться или вызываться с `request.frame === null` — проверить на `.250`. Если `request.frame` доступен и обработчик вызывается, разрешать запрос только для доверенного `mainWindow` (проверка `isAppURL(contents.getURL())`/`trustedContents`), без `captureSelection`.
  - В рендерере (`src/renderer/app.mjs:1462-1487`) на Linux при `platform==='linux'` не открывать собственный `sourceDialog`/`sources()`: по нажатию «Показать экран» сразу вызывать `getDisplayMedia({video: captureConstraints(q), audio:false})` (уже есть в `:1641-1644`). Диалог можно оставить как информационный экран с кнопкой «Выбрать экран» или убрать вкладки «Экран/Окно/Камера» для Linux (камера отдельно через `getUserMedia` остаётся).
  - Если нужен звук системы (шаг 3): после успешного `getDisplayMedia` выдать одноразовый `audioGrant` через отдельный IPC (например, `select-source` с синтетическим `id:'system'`, `withAudio:true`, `audioMode:'system'` — main на Linux принимает такой id без `lastSources` и без владельца окна, привязывает к `roomGeneration` и TTL 15 с), затем `openProtectedAudio(api, token, ...)`. Это сохраняет модель «одноразовое разрешение + TTL» из `IMPLEMENTATION_CONTRACT.md:32`.
  - Плюсы: один портальный диалог, работает и для мониторов, и (если портал поддерживает) для окон; не нужно перечислять окна. Минусы: нет превью-миниатюр в приложении, нельзя проверить владельца окна, нет `restore_token` (см. 2.4).

- **Вариант B (если нужен собственный список/превью): перечисление через portal с кэшированием `DesktopCapturerSource`.**
  - В `handle('sources')` (`src/main.cjs:643-671`) на Linux:
    - не фильтровать по `source.id.startsWith(type + ':')` (`:656`) — использовать запрошенный `type` как тип источника (или определять по `source.id`, если формат известен после теста); ограничение 200 оставить;
    - сохранять сами объекты `DesktopCapturerSource` в `Map` (`id -> source`) с TTL ~60 с и лимитом (например, 200), а не только `Set(ids)`;
    - `inspectSources` на Linux не вызывать (или вызывать, но результат заведомо пуст); для обычного показа это не нужно, для Play — Play на Linux отключён.
  - В `setDisplayMediaRequestHandler` (`src/main.cjs:763-793`) на Linux не вызывать `getSources` повторно (это второй портальный диалог): брать сохранённый `source` из `captureSelection`/`Map` по `selected.id`; тип для проверки брать из `selected.type`, а не из `id.startsWith('screen:')` (`:774`). Если сохранённый объект недоступен/устарел — `callback(null)` с понятной ошибкой «Выберите источник заново».
  - Проверить на `.250`, что `getSources({types:['screen']})` и `getSources({types:['window']})` в portal-режиме действительно возвращают список, а не открывают диалог на каждый вызов. Если портал всегда открывает диалог при `getSources`, вариант B вырождается в A: оставить A и скрыть вкладки/список.
  - `select-source` (`:672-693`): для `withAudio:false` достаточно проверить TTL/наличие id; для `withAudio:true` на Linux разрешать только `audioMode:'system'` и не требовать `windowOwners` (см. шаг 3).

**2.3. Правки `sources`/`select-source`/`display-media` для Linux (минимальный набор).**
- `environmentInfo()` (`src/main.cjs:193-207`): добавить `platform` (уже есть) и, при необходимости, `captureBackend: process.platform==='linux' ? 'portal' : 'desktop'`.
- `sources`: убрать Windows-предположение о префиксе id на Linux; для `type:'window'` на Wayland, если портал не поддерживает окна, вернуть пустой список с понятным текстом (UI уже пишет «Окна не найдены…», `app.mjs:1538`).
- `select-source`: на Linux не требовать `verifiedWindow`/`windowOwners` для обычного показа; `audioPlan` на Linux — отдельная функция (см. шаг 3).
- `setDisplayMediaRequestHandler`: `callback({video: source})` без аудио-дорожки (как сейчас, `:787`), чтобы не передавать в рендерер непроверенный системный звук; звук идёт только через шаг 3.
- Ошибки портала (`NotAllowedError`, отмена, `NotReadableError`) уже обрабатываются в `startCapture` (`app.mjs:1728-1744`) и показываются пользователю; проверить тексты и добавить подсказку про портал при `NotAllowedError` на Linux.

**2.4. Portal restore token.**
- В `xdg-desktop-portal` `org.freedesktop.portal.ScreenCast` поддерживает `restore_token` (параметр `SelectSources` и возврат в `Start`), чтобы портал не спрашивал выбор при каждом захвате. В публичном API Electron 45 (`desktopCapturer.getSources`, `setDisplayMediaRequestHandler`) **нет документированного способа передать/получить `restore_token`** (проверить в типах/исходниках Electron 45 на `.250`/в документации; не полагаться на предположение).
- План MVP-1: принять один портальный запрос на каждый старт показа (или на смену источника); в справке/подсказке написать, что Hyprland/портал покажет окно выбора. Если `restore_token` всё же недоступен через API:
  - краткосрочно: не пересоздавать поток без необходимости (смена качества/пауза не должны вызывать новый `getDisplayMedia`; проверить `app.mjs` — смена источника вызывает новый захват, это ожидаемо);
  - средне/долгосрочно: либо патч Electron/Chromium (сохранение токена в `userData` и передача в `SelectSources`), либо отдельный portal-клиент через `gdbus` + PipeWire (вне MVP-1).
- Не хранить токен в профиле без необходимости; если добавлять — только в main-процессе, с привязкой к профилю/устройству, как остальные секреты.

**2.5. Проверка шага 2 (PASS/BLOCKED):**
- На `.250` под Hyprland/Wayland: «Показать экран» → портальный выбор → превью/показ второго экрана/окна → удалённый участник видит декодированные кадры (проверить на втором устройстве или через диагностику/статистику).
- Отмена портала → понятная ошибка, комната не ломается, можно повторить.
- Переключение источника/остановка показа → портальная сессия закрывается (проверить `pw-cli`/`wpctl status` на отсутствие зависших потоков), повторный показ работает.
- Проверить `useSystemPicker:true` vs `false` и XWayland-fallback; зафиксировать в отчёте, какой вариант сработал.

### Шаг 3. Системный звук через PipeWire monitor и `systemAudioSupported` (P1)

**3.1. Принцип.** На Linux нет WASAPI loopback; аналог — monitor-источник активного sink PipeWire/PulseAudio (обычно `<default_sink>.monitor`, в `pactl`/`parec` доступен как `@DEFAULT_MONITOR@`). Нужно встроить его в существующий защищённый контур `ProtectedAudio` → IPC `stream-audio` → `openProtectedAudio` (`src/renderer/capture.mjs:10-64`), чтобы сохранить ограниченные буферы, TTL и независимый микрофон.

**3.2. Main-процесс: Linux-помощник вместо `link-audio.exe`.**
- Добавить `src/linux-monitor-audio.cjs` (или расширить `protected-audio.cjs`), который:
  - определяет monitor: `pactl get-default-sink` → `<sink>.monitor`, либо `parec --device=@DEFAULT_MONITOR@`; fallback `wpctl get-default`/`pw-record --target <monitor>`;
  - запускает `spawn('parec', ['--device=@DEFAULT_MONITOR@','--format=s16le','--rate=48000','--channels=2','--latency-msec=20'], {stdio:['ignore','pipe','ignore']})` или `spawn('pw-record', ['--target', monitor, '--format','s16','--rate','48000','--channels','2','-'], ...)`; `shell:false`, без `windowsHide` (на Linux игнорируется);
  - сразу пишет в stdout заголовок `CCPCM01\n` (тот же, что ждёт `ProtectedAudio`, `protected-audio.cjs:6,69-75`), затем PCM 48000 Гц, stereo s16le — тогда существующий класс `ProtectedAudio` можно использовать без изменений протокола, только с другой фабрикой запуска (`new ProtectedAudio(target => target ? ... : launchLinuxMonitor())` в `src/main.cjs:46`); для `target` (звук приложения/игры) на Linux возвращать отказ (P2/P3);
  - при ошибке запуска/выходе процесса/отсутствии `parec`/`pw-record` завершает сессию так же, как `ProtectedAudio.stop`, чтобы `openProtectedAudio` получил reject и показал видео-без-звука;
  - не отправляет `CCPCMSTAT1` (WASAPI-поля), чтобы диагностика не рисовала MMCSS/WASAPI на Linux; при желании можно добавить отдельную версию статистики позже.
- В `environmentInfo()` (`src/main.cjs:193-207`) на Linux определять `systemAudioSupported` асинхронной проверкой при старте (наличие `parec`/`pw-record` + `pactl`/`wpctl` + наличие monitor-источника). Обработчик `environment` уже `async` (`main.cjs:574-579`), поэтому можно `await monitorProbe` и вернуть флаг; до готовности — `false`. Помнить, что `acceptSelection` (`:55`) и `select-source` (`:680`) используют `environmentInfo().systemAudioSupported` синхронно — заменить на кэшированный результат `monitorAvailable`.
- `select-source` (`:672-693`): на Linux при `withAudio:true` принимать только `audioMode:'system'`, не требовать `lastSources`/`windowOwners` (разрешить синтетический id или id из списка), `audioPlan` для Linux возвращать `{mode:'system', target:null}`; для `application`/`game` — ошибка «На Linux доступен только общий системный звук» (или скрыть в UI).
- `acceptSelection` (`:51-56`) уже выдаёт `audioGrant`, если `plan.mode!=='off' && systemAudioSupported`; для Linux этого достаточно, если `plan.mode='system'`.
- `streamAudio` (`:705-717`) не меняется: `start` вызывает `streamAudio.start(token, plan.target=null)` → Linux-фабрика.

**3.3. Рендерер: режим звука на Linux.**
- `openSources` (`app.mjs:1479-1483`): на Linux не показывать `audioScopeRow` и не отправлять `audioMode:'application'`; выставлять `audioScope.value='system'` или вычислять `captureSoundMode()` как `'system'` для экрана/окна (независимо от `audioScope`).
- `renderSoundChoice` (`:1571-1585`): при `platform==='linux'` скрыть выбор «Только это приложение/Звук компьютера без LINK» (или показывать только «Звук компьютера»); подсказка: «Захватывается общий системный звук PipeWire (monitor). Голоса LINK могут попадать в захват — см. ограничение ниже»; если `systemAudioSupported:false` — оставить текущее поведение (показ без звука).
- `startCapture` (`:1622`): `audioMode = captureSoundMode()` → `'system'`; `api.selectSource({id, withAudio, audioMode, play:false})`.
- Тексты ошибок: заменить `app.mjs:1726` на платформенно-нейтральные: «Не удалось открыть системный звук. Показ идёт без звука компьютера. Микрофон работает отдельно.» (ru/en).

**3.4. Исключение голосов LINK из захвата — обязательное требование безопасности.**
`SECURITY.md:155` фиксирует, что на Windows loopback исключает дерево процессов LINK; в `app.mjs:1584` UI обещает «Голоса из звонка исключаются». На Linux monitor default-sink **включает всё, что играет на этом sink**, в том числе удалённые голоса из LINK и ваш микрофон-монитор (если он выводится), что даёт эхо/обратную связь собеседникам. Варианты:
1. **MVP-1 (безопасный минимум):** `systemAudioSupported:false` на Linux; показ только видео. Это уже работает после шага 2 (с `withAudio:false`).
2. **MVP-2 (opt-in):** захват monitor с явным предупреждением в UI и документации; одновременно автоматически приглушать локальное воспроизведение звонка на время показа (пользователь не слышит собеседников, но и они не слышат себя) — плохой UX, но без эха; либо
3. **MVP-2 (предпочтительно):** маршрутизация вывода LINK в отдельный sink (`AudioMixer` через `AudioContext.setSinkId('craftcode_link_call')`, создать null-sink через `pactl load-module module-null-sink sink_name=craftcode_link_call`) и вывод этого sink пользователю через отдельное устройство/loopback **вне захватываемого monitor** — на одном физическом выходе это невозможно без эхо-компенсации; поэтому проверить `module-echo-cancel` (AEC WebRTC) или захват monitor другого sink, куда перенесены все остальные приложения (инвазивно). Реалистичный компромисс: отдельный null-sink для LINK + `module-echo-cancel`/`link-call` monitor, тест на `.250`; если AEC не даёт приемлемого результата — оставить system audio выключенным по умолчанию и помечать функцию как экспериментальную.
Не включать захват monitor по умолчанию без решения вопроса эха; обновить `SECURITY.md` и справку (ru/en) при включении.

**3.5. Проверка шага 3:**
- `pactl info`/`wpctl status` видят PipeWire 1.6.12; `parec --device=@DEFAULT_MONITOR@ ... | head -c 200000 | xxd` даёт ненулевой PCM при воспроизведении музыки.
- В LINK: показ экрана с включённым звуком → второй участник слышит системный звук (музыку), микрофон отдельно; при остановке показа процесс `parec`/`pw-record` завершается.
- Проверка отсутствия эха: при выключенном system audio и включённом микрофоне собеседник не слышит себя; при включённом system audio — зафиксировать поведение и при необходимости отключить функцию по умолчанию.

### Шаг 4. Трей и уведомления (P1 / MVP-2)

1. **`src/main.cjs:833-848`:** убрать общий `if (process.platform === 'win32')` вокруг создания трея; оставить Windows-ветку для `setAppDetails` (`:834`) и выбора иконки:
   - Windows: `craftlink.ico` (как сейчас), Linux: `craftlink.png` (уже есть в `src/renderer/assets/craftlink.png`);
   - `new Tray(iconPath)` в `try/catch`; при ошибке — текущий диалог «Значок в трее недоступен…» и работа без трея (закрытие окна = выход);
   - `createNotification`: на Linux использовать `craftlink.png` (не `.ico`); `Notification.isSupported()` оставить.
2. **`src/notice-center.cjs`:**
   - `balloon(item)`: перед `tray.displayBalloon(...)` проверить `typeof tray.displayBalloon === 'function'`, иначе не вызывать (например, `flashFrame(true)`/`return`); `tray.on('balloon-click', ...)` обернуть проверкой `typeof tray.displayBalloon === 'function'` или не регистрировать на Linux;
   - в `catch` не вызывать `balloon(item)` повторно безусловно, чтобы не получить необработанное исключение; при отсутствии нативного `Notification` просто вернуть `false`/показать `flashFrame`;
   - `window.flashFrame` на Hyprland может игнорироваться — не критично.
3. **`src/tray.cjs`:**
   - `tray.on('click', show)` оставить, но на Linux не полагаться на него: в контекстном меню уже есть «Открыть CRAFTCODE LINK» (`tray.cjs:31-36`);
   - подписки `query-session-end`/`session-end` (`:45-48`) на Linux не срабатывают — обернуть в `if (process.platform === 'win32')` для чистоты (или оставить, безвредно);
   - закрытие в трей (`:49-57`) работает, если трей создан; проверить, что `before-quit` (`main.cjs:926-935`) не блокируется скрытым окном.
4. **`src/main.cjs:2639` (рендерер `app.mjs`):** `systemNoticesRow` сейчас скрывается на не-Windows (`$('systemNoticesRow').hidden = ... !windows`). После появления трея/уведомлений на Linux показывать настройки уведомлений и на Linux (например, `!['darwin'].includes(platform)` или по флагу `trayAvailable` из `environment`). Текст «Уведомления Windows»/«Скрывать имена в уведомлениях Windows» (`l10n/en.json:1931-1933`) сделать нейтральным («Уведомления» / «Скрывать имена в уведомлениях»), обновив ru/en и справку.
5. **Проверка:** на `.250` с Waybar (модуль `tray`, пакет `libayatana-appindicator`) и демоном уведомлений (mako/dunst/swaync): значок появляется, меню «Открыть/Остановить показ/Завершить звонок/Выйти» работает; закрытие окна сворачивает в трей; входящий звонок/сообщение показывает уведомление, клик открывает LINK; при `Notification.isSupported()===false` приложение не падает.

### Шаг 5. Скрыть/отключить Windows-only возможности в UI Linux (P1/P2)

Чтобы пользователь не нажимал кнопки, ведущие в Windows-ошибки, и чтобы не показывались ложные сообщения:
1. Расширить `environment()` (`src/main.cjs:574-579`) флагами возможностей: `{ gameLan: platform==='win32', play: platform==='win32', desktopHelp: platform==='win32', libraryWindowsBuilds: platform==='win32', updates: platform==='win32'&&arch==='x64', systemAudioSupported: ... }` (или проверять `platform` в рендерере).
2. `src/renderer/game-panel.mjs:320,342-348`: на Linux скрыть/задизейблить кнопку «Включить игровую сеть Windows» и показывать пояснение «Игровая LAN-сеть доступна только в Windows; чат и приглашения работают» (ru/en). Либо оставить кнопку с явным сообщением при нажатии (сейчас ошибка «Игровой адаптер доступен в Windows.» — приемлемо, но лучше не предлагать действие).
3. `src/renderer/update-controls.mjs:15,62`: на Linux скрыть `githubUpdates` или показывать «Обновления для Linux не настроены»; не показывать «Этот установщик предназначен для Windows x64.» как основную надпись.
4. `src/renderer/library-panel.mjs` / `library-publish.mjs:69-70`: на Linux скрыть публикацию/установку Windows-сборок или явно писать «Библиотека игр в Linux-версии не поддерживается» (метаданные/просмотр можно оставить).
5. `src/renderer/play-panel.mjs:123`, `desktop-help.mjs:24` уже скрывают Play/помощник; проверить, что пункты настроек не ведут в пустые диалоги; `play-adapter.mjs:22` уже пишет про Windows.
6. Тексты: `src/renderer/audio.mjs:268`, `chat-composer.mjs:77`, `identity-verification.mjs:35-37`, `app.mjs:1726,2435`, `diagnostics.mjs:39,60`, `l10n/en.json` (ключи с «Windows»); при изменении UI обновлять ru/en и `src/renderer/help-content.mjs`/справку по `AGENTS.md`.
7. `src/main.cjs:913`: при желании на Linux поставить минимальное меню (`Edit` с ролями `copy/paste/selectAll`, `View` с `reload`/`toggleDevTools` в dev) вместо `null` — не блокер, но удобно для отладки и работы с буфером обмена.

### Шаг 6. Диагностика на Linux (P0/P1 — проверить и допилить)

Код `src/diagnostic-reports/*` уже переносим; на `.250` нужно:
1. В `src/diagnostic-reports/manager.cjs:116` исправить `osBuild` для Linux: `os.release()` вида `6.12.3-arch1-1` даёт `Number('3-arch1-1') = NaN` → `clamp` вернёт `0`; заменить на извлечение числового patch-компонента (`/^(\d+)\.(\d+)\.(\d+)/`) или для Linux писать `0` осознанно. Схема допускает `uint`.
2. Проверить запись/экспорт/очистку: `diagnostics.start` → маркер → `stop` → `export`; ZIP открывается, `SHA256SUMS.txt` совпадает, `events.jsonl` валиден; `open` открывает папку через `xdg-open` (`shell.openPath`, `main.cjs:322`); `clear` удаляет только свои файлы; при отключённом диске/ошибке записи статус `partial`/`failed`.
3. Проверить, что `media.sample` не содержит идентификаторов/адресов (контракт `contract.cjs:26-36`), а `openDirectory` не принимает путь из рендерера.
4. `main.cjs:211` на Linux оставляет `installation.status='not-packaged'` — UI не показывает ошибку; для упакованной Linux-сборки позже сделать свой каталог целостности или явно `not-packaged` в политике.

### Шаг 7. Запуск и приёмка MVP-1

1. `npm ci` на `.250`; `npm start` (при необходимости с флагами `--ozone-platform=wayland --enable-features=WebRTCPipeWireCapturer` и `--password-store=gnome-libsecret`).
2. Прогнать сценарии MVP-1 на двух профилях (можно на `.250` + второе устройство или два `--craftlink-profile=`):
   - окно открывается, закрывается/перезапускается, второй экземпляр фокусирует первый;
   - создание локального профиля, перезапуск, сохранение изменений (шаг 1);
   - вход/аккаунт (если входит в MVP-1), друзья, личные сообщения, группы, вложения (шаг 1, 6);
   - звонок: микрофон (`getUserMedia`), приём/передача голоса, выбор устройств, mute/громкость (проверить `AudioContext.setSinkId`, AEC/NS/AGC на PipeWire);
   - показ экрана/окна через portal (шаг 2), при наличии — системный звук (шаг 3);
   - передача файлов в комнате/чате/группе (включая большой файл и отмену); отметить, что докачка после перезапуска на Linux не работает (шаг №43);
   - диагностика: запись → экспорт → проверка архива.
3. Проверить `scripts/check.cjs` (синтаксис) и, при желании, `node --test` — часть тестов Windows-ориентирована; фиксировать PASS/BLOCKED/NOT TESTED по `AGENTS.md:13`.

---

## 4. Риски и неизвестные, которые надо проверить запуском на `.250`

### 4.1. Критические для запуска

1. **`safeStorage` на Hyprland.** Даже при запущенном `gnome-keyring` Chromium/Electron может выбрать `basic_text` из-за `XDG_CURRENT_DESKTOP=Hyprland`/отсутствия автоопределения. Проверить фактический `getSelectedStorageBackend()` (логи/временный вывод в main), работу с `--password-store=gnome-libsecret`, `kwallet6` и через `secret-tool`. Убедиться, что keyring разблокирован при входе (PAM/greetd/uwsm), иначе `isEncryptionAvailable()` может быть `false`/расшифровка упадёт после перезагрузки. Без этого шаг 1 не проходит.
2. **Symlink в пути профиля.** `StorageLocation.directory()` (`src/storage-location.cjs:38-47`) отвергает любой симлинк в компонентах пути. Если `~/.config` или `~` содержит симлинк (dotfiles, NixOS-like, перенос home), приложение не запустится с ошибкой хранилища. Проверить `realpath ~/.config` и `~/.config/CRAFTCODE LINK` на `.250`; при необходимости смягчить проверку для доверенных родителей или документировать требование.
3. **Electron sandbox на Arch.** `sandbox:true` (`main-window.cjs:22`), запуск из `node_modules/electron/dist/electron` требует работающего user namespace sandbox или корректного `chrome-sandbox`; на Arch с `kernel.unprivileged_userns_clone=1` обычно работает, но AppArmor/ограничения могут дать ошибку `SUID sandbox helper binary`. Проверить запуск; не отключать sandbox без крайней необходимости.
4. **Electron 45 на FX-8370 (x86-64-v2, без AVX2).** Официальный linux-x64 Electron/Chromium обычно требует SSE4.2 (у FX-8370 есть), AVX2 не обязателен, но нужно убедиться, что бинарник не собран с `-mavx2`/x86-64-v3 (особенно если использовать системный `electron` из репозитория Arch вместо npm-версии 45.2.3). Проверить `electron --version`, запуск окна, отсутствие `Illegal instruction`. Если системный Electron не подходит — использовать официальный npm Electron 45.2.3 (`package.json:29`).
5. **NVIDIA 580 + Wayland.** Возможны чёрное окно, артефакты, падения GPU-процесса при `--ozone-platform=wayland`; проверить также XWayland (`--ozone-platform=x11`) для захвата экрана и работы окна. `graphics.cjs` на Linux не даёт переключать игровой режим (`canSwitch=false`), но `automatic`/`--disable-accelerated-video-encode` доступны. Проверить `gpu-info-update`, `app.getGPUFeatureStatus()`.
6. **Кодирование экрана без аппаратного ускорителя.** На Linux/NVIDIA Chromium обычно не имеет VA-API encode; VP8/VP9 кодируются CPU. FX-8370 (8 ядер, без AVX2) может не вытягивать 1080p60 при 4–8 участниках. Проверить 720p30/1080p30 на реальном показе; при необходимости снизить дефолтное качество/битрейт для Linux (не ломая совместимость протокола) или использовать `contentHint`/кодек.
7. **`setWebRTCUDPPortRange` на Linux.** `loadWindow()` (`main.cjs:850-856`) бросает ошибку, если Chromium не принял диапазон `45832–45863`; проверить, что на Linux вызов возвращает именно этот диапазон. Если нет — окно не загрузится; потребуется Linux-ветка (например, не требовать точного диапазона или задать его иначе).

### 4.2. Захват экрана и портал

8. **Поведение `desktopCapturer.getSources` на Wayland/portal.** Неизвестно, возвращает ли Electron 45 на `.250` список источников или открывает портальный диалог при каждом вызове; какой формат id (`screen:...`/`window:...`/portal-id); поддерживает ли `xdg-desktop-portal-hyprland` выбор отдельных окон через portal (`types:['window']`) и возвращает ли превью. От этого зависит выбор варианта A/B из шага 2. Проверить на `.250` с `useSystemPicker:false` и `true`.
9. **`useSystemPicker:true` и `request.frame`.** Если обработчик вызывается с `request.frame === null` или не вызывается вовсе, текущая проверка `trustedFrame` (`main.cjs:767`) отклонит запрос; нужно скорректировать логику под фактическое поведение Electron 45. Также проверить, не показывается ли два пикера (приложение + портал).
10. **Portal restore token.** В Electron API 45, вероятно, нет передачи `restore_token`; каждый новый захват может требовать подтверждения портала. Проверить, запоминает ли `xdg-desktop-portal-hyprland` выбор в рамках сессии/приложения; при частых перезапросах — принять как UX-ограничение MVP-1 или планировать патч/нативный portal-клиент.
11. **Мультимонитор/масштабирование Hyprland.** Захват всего экрана vs выбранного монитора, разные `scale`, `captureConstraints(q)` с `width/height/frameRate` и `contentHint`; проверить, что ограничения не ломают portal-поток (Chromium может игнорировать часть constrain).
12. **XWayland fallback.** В X11-режиме `desktopCapturer` может не видеть нативные Wayland-окна и/или давать чёрный кадр; для диагностики использовать, но не считать полноценным решением. Проверить, не конфликтует ли `--ozone-platform=x11` с NVIDIA 580 и порталом.

### 4.3. Системный звук

13. **Доступность `parec`/`pw-record`/`pactl`/`wpctl`.** В PipeWire 1.6.12 на Arch `pipewire-pulse` предоставляет PulseAudio-совместимый сервер; проверить, что `parec --device=@DEFAULT_MONITOR@` реально работает в сессии Hyprland (иногда нужен `PULSE_SERVER=unix:...`/`XDG_RUNTIME_DIR`). Проверить `pw-record --target` как fallback; формат `s16le/48000/2ch` и отсутствие щелчков/тишины при смене default sink.
14. **Эхо/обратная связь.** Как описано в шаге 3.4, monitor default-sink включает голоса LINK; без решения (отдельный sink + AEC или отключение system audio) возможен Feedback Loop. Проверить на двух машинах: при включённом system audio и выключенном микрофоне — слышит ли собеседник себя; при включённом микрофоне — эхо. Зафиксировать решение в `SECURITY.md`/справке.
15. **`systemAudioSupported` и UI.** После включения флага на Linux рендерер должен слать `audioMode:'system'` для окна и не показывать «Только это приложение»; иначе `audioPlan` вернёт `null` и показ со звуком упадёт с «Выберите режим звука.» (см. №12). Проверить оба типа источника (экран и окно).
16. **Микрофон и устройства вывода.** `getUserMedia` на PipeWire: проверить, что `enumerateDevices` отдаёт метки после разрешения, `deviceId` стабилен, переключение микрофона во время звонка работает; `AudioContext.setSinkId` на Linux поддерживается Chromium (проверить выбор вывода и что нет ошибки «…устройство по умолчанию Windows»). AEC/NS/AGC: проверить, применяются ли флаги `echoCancellation/noiseSuppression/autoGainControl` в Chromium Linux/PipeWire; при проблемах — оставить как есть или документировать.

### 4.4. Трей, уведомления, окно

17. **SNI/AppIndicator в Waybar.** `new Tray(png)` требует `libayatana-appindicator` (или `libappindicator`) и включённого модуля `tray` в Waybar; проверить, что иконка видна, меню обновляется при `setContextMenu` (в `tray.cjs` меню пересобирается в `setCall`), левый клик может не работать — использовать меню. Если трей не создаётся, проверить сообщение диалога и работу без трея.
18. **Демон уведомлений.** `new Notification` на Linux требует `org.freedesktop.Notifications` (mako/dunst/swaync); проверить `Notification.isSupported()`, доставку, клик, `silent:true`, иконку PNG. При отсутствии демона `notice-center.cjs` не должен падать (см. шаг 4).
19. **Фокус/второй экземпляр на Hyprland.** `reveal()` вызывает `show()/focus()/flashFrame(false)`; Hyprland может не передать фокус по запросу приложения (focus-stealing prevention), `flashFrame` может игнорироваться. Проверить сценарий второго запуска и `tray` «Открыть». При необходимости использовать `window.show()` + `app.focus({steal:true})`/`xdg-activation` токен (V2).
20. **`window-all-closed` vs скрытие в трей.** Убедиться, что при работающем трее `close` скрывает окно, а не завершает приложение, и что `app.quit()` из меню/`before-quit` корректно завершает `closeRoom`/`direct.stop`/`diagnostics.close` (`main.cjs:926-935`).

### 4.5. Пакет/зависимости/прочее

21. **`npm ci` на Linux и нативные зависимости.** `hyperdht`/`@hyperswarm/secret-stream` тянут `sodium-native`, `udx-native` и др. с prebuilds; убедиться, что на linux-x64 установились рабочие бинарники (иначе DHT-сеть/relay не стартуют). `node:sqlite` должен быть доступен в Node, встроенном в Electron 45 (на Windows уже используется; проверить на Linux, что `require('node:sqlite').DatabaseSync` не бросает). `original-fs` в Electron Linux доступен (используется библиотекой).
22. **Файловая система загрузок.** `files/storage.cjs` использует `fs.linkSync` (жёсткая ссылка) для публикации файла и `statfs`; на Linux работает на обычных ФС (ext4/btrfs/xfs), но проверить на `.250` с `~/Downloads` (xdg-user-dir) и на внешнем/сетевом томе; `birthtimeNs` на некоторых ФС может быть 0 — проверить, что `fileIdentity` и проверки возобновления/очистки не ломаются (сейчас resume на Linux отключён из-за `partialJournal=null`, но обычные загрузки и `removeSavedDownload` зависят от `fileIdentity`).
23. **Ограничения Windows-only функций на Linux.** Игровая LAN (Wintun), Play Together (ввод/геймпад/overlay), запуск игр, библиотека Windows-сборок, удалённый помощник Windows, WGC-захват игры, route-watch и локальный TURN-помощник на Linux недоступны; это нужно явно отразить в интерфейсе, справке (ru/en) и `docs/` чтобы не создавать ложных ожиданий. `mediaRelay` через `link-peer-turn.exe` отсутствует: звонки через DHT/NAT без публичного TURN могут не установиться (проверить на `.250` сценарий звонка через интернет; LAN/IP-комнаты и звонки в одной сети должны работать).
24. **Обновления/целостность.** На Linux `release-update`/`install-integrity` отключены; подпись и проверка целостности Linux-поставки не определены. Не включать `verifyInstalledVersion` на Linux без отдельного каталога; для MVP-1 запускать из исходников/`npm start`, а для поставки позже определить формат пакета и обновления.
25. **Диагностика: `openPath` и пути.** `shell.openPath` на Hyprland использует `xdg-open`; проверить, что папка `reports/diagnostics` открывается файловым менеджером. `reports.cjs` требует `ordinary()` (`isFile`, не symlink, `nlink===1`) — на необычных ФС/оверлеях проверить. ZIP не использует системный `zip` — работает везде.
26. **Права и umask.** Все приватные файлы создаются с `0o600/0o700`, но итоговые права зависят от umask; проверить `stat -c '%a'` для `link-direct-v1.bin`, `link-personal-chats-v1.sqlite`, `link-groups-v1.sqlite`, `reports/diagnostics/*.jsonl`, `keystore-v1.key`. Каталог профиля `~/.config/CRAFTCODE LINK` создаётся `mkdirSync(anchor,{recursive:true,mode:0o700})` (`main.cjs:104`), но для уже существующего каталога с другими правами `chmod` не выполняется — проверить и при необходимости вызвать `chmod 0700` после `mkdir`.
27. **Обновление документации и переводов.** По `AGENTS.md:11` любые изменения UI/сценариев требуют синхронного обновления русских и английских строк, справки (`src/renderer/help-content.mjs`, `README_RU.md`/`README.md`), подсказок; при изменении модели хранения/безопасности — `SECURITY.md` и `docs/PRIVACY_RU.md`. В таблицах выше отмечены места, где на Linux сейчас показываются Windows-формулировки.

---

## Приложение A. Сводка ключевых точек для патча

| Файл | Строки | Что менять |
|---|---|---|
| `src/main.cjs` | 193-207 (`environmentInfo`), 574-579 (`environment`) | `systemAudioSupported` для Linux (проба monitor), флаги возможностей (`updates`, `gameLan`, `play`, `desktopHelp`, `trayAvailable`). |
| `src/main.cjs` | 643-671 (`sources`), 672-693 (`select-source`), 763-793 (`setDisplayMediaRequestHandler`) | Linux/portal-ветка: `useSystemPicker`, без повторного `getSources`, без фильтра по префиксу id, `audioPlan` для `system`, `audioGrant` для Linux. |
| `src/main.cjs` | 833-848 | Создание Tray/Notification на Linux (PNG-иконка), сохранить fallback при ошибке. |
| `src/main.cjs` | 899, 914; `src/direct/ipc.cjs:60` | Передать `KeyStore` вместо `safeStorage`. |
| `src/main.cjs` | 45-47 | `ProtectedAudio` с Linux-фабрикой monitor-захвата. |
| `src/security/key-store.cjs` (новый) | — | Провайдеры: Electron safeStorage (non-`basic_text`), `secret-tool`, локальный ключ 0600 (opt-in); формат `CCKS1`. |
| `src/direct/identity.cjs` | 74-80, 88-90, 116-118 | Проверка/ошибки через `KeyStore`, чтение старого и нового формата. |
| `src/direct/chat-store.cjs` | 39-43, 57, 62 | Через `KeyStore`; убрать Windows-комментарии. |
| `src/groups/store.cjs` | 7, 19-23, 30-36, 48, 63 | Через `KeyStore`; текст ошибки. |
| `src/friends/account-profile.cjs` | 11-24 | Через `KeyStore`; понятный текст ошибки сохранения. |
| `src/direct/identity-verification.cjs` + `src/renderer/identity-verification.mjs` | 55-56; 35-37 | Флаг защиты и нейтральный текст. |
| `src/notice-center.cjs` | 30-32, 50-59 | Guard для `displayBalloon`/`balloon-click`; не бросать при отсутствии `Notification`. |
| `src/tray.cjs` | 39, 45-48, 49-57 | Linux-совместимость, меню как основной вход. |
| `src/renderer/app.mjs` | 1479-1483, 1567-1585, 1622, 1726, 2637-2642 | Linux-режим показа (portal/системный звук), скрытие Windows-only строк, `systemNoticesRow`. |
| `src/renderer/update-controls.mjs` | 15, 62 | Скрыть/нейтрализовать блок обновлений на Linux. |
| `src/renderer/game-panel.mjs` / `library-publish.mjs` | 320, 342-348 / 69-70 | Скрыть/пояснить Windows-only действия. |
| `src/diagnostic-reports/manager.cjs` | 116 | Парсинг `os.release()` для Linux. |
| `src/renderer/audio.mjs`, `chat-composer.mjs`, `src/renderer/l10n/en.json` | 268; 77; ключи с «Windows» | Платформенно-нейтральные тексты + ru/en. |

## Приложение B. Минимальный набор флагов запуска на `.250` (для проверки)

```bash
# основной вариант (после шага 1, если не задано в main.cjs)
npm start -- --ozone-platform=wayland \
  --enable-features=WebRTCPipeWireCapturer,WaylandWindowDecorations \
  --password-store=gnome-libsecret

# диагностический XWayland-fallback для захвата экрана
ELECTRON_OZONE_PLATFORM_HINT=x11 npm start -- --ozone-platform=x11 \
  --password-store=gnome-libsecret

# KWallet вместо gnome-keyring
npm start -- --ozone-platform=wayland --password-store=kwallet6
```

Флаги `--password-store`, `--ozone-platform*` и feature-флаги в итоговой реализации лучше добавлять в `src/main.cjs` до `app.whenReady()` (по `process.platform`/`process.env`), чтобы запуск `npm start` не требовал ручного набора; для отладки оставить env-override.
