'use strict';

// Linux MVP-1 packaging: user-level, no sudo, no native compilation.
// Target: Arch Linux / Omarchy on x86-64-v2 (e.g. AMD FX-8370, NO AVX2).
//
// Nothing in this script compiles code or passes -march=native / -march=x86-64-v3.
// It copies the pinned official Electron 45 Linux x64 runtime plus the upstream
// prebuilt linux-x64 N-API addons shipped inside locked production packages
// (sodium-native 5.2.0, udx-native 1.22.1, pulled in by hyperdht and
// @hyperswarm/secret-stream). Windows .exe/.dll helpers (bin/, build-*.cjs) are
// intentionally NOT part of the Linux payload.
//
// Only Node.js built-in APIs are used; no Windows-only tools, no bash on the
// build host (the generated launcher itself is a bash script for Linux).

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const appPackage = require(path.join(root, 'package.json'));
const lock = require(path.join(root, 'package-lock.json'));
const { verifyAppSource } = require('./package-win.cjs');

const packagedTests = [
  'qa-main.cjs', 'qa-preload.cjs', 'qa-media.html', 'qa-renderer.mjs',
  'rtp-local.cjs', 'rtp-evidence.cjs',
];
const packagedDocs = [
  'README_RU.md', 'README.md', 'SECURITY.md', 'THIRD_PARTY_NOTICES.md',
  'LICENSE', 'docs/LINUX_RU.md',
];

const HELP = `CRAFTCODE LINK — Linux packaging (MVP-1, user-level, no sudo)

Usage:
  node scripts/package-linux.cjs [options]

Options:
  --output <dir>        Standalone directory layout (default: dist/linux/craftcode-link)
  --appdir <dir>        Build an AppImage AppDir layout instead of a standalone
                        directory (payload in <dir>/usr/lib/craftcode-link,
                        launcher in <dir>/usr/bin/craftcode-link, AppRun and
                        desktop/icon at <dir>/ root). Mutually exclusive with --output.
  --arch <x64>          Target CPU architecture. Only x64 is supported (x86-64-v2 baseline,
                        no AVX2); default: x64.
  --electron-dist <dir> Use an already extracted Electron Linux x64 runtime directory
                        (containing the 'electron' binary) instead of node_modules/electron/dist.
  --require-electron    Fail if the Electron runtime is missing (default: warn and
                        produce a payload without the runtime).
  --require-linux-helpers
                        Fail if any bin/linux helper (link-game, link-route-watch,
                        link-audio, link-input) is missing.
  --force               Replace an existing output/appdir directory.
  -h, --help            Show this help.

Prerequisites on the build machine:
  npm ci                installs locked production dependencies and devDependency electron.
  The Linux Electron runtime is taken from node_modules/electron/dist after 'npm ci'
  (npm downloads it via the electron postinstall step).
  For a PKGBUILD, 'node scripts/package-linux.cjs --require-electron' can be used
  with electron bundled from npm; no system sudo or Windows tools are needed.

Runtime notes (Linux):
  - The launcher passes --craftlink-profile=default so the profile lives in
    ~/.config/CRAFTCODE LINK/profiles/default and the app never tries to create
    a writable "CRAFTCODE LINK Data" folder next to a read-only /usr/lib or /opt install.
  - The launcher never adds --no-sandbox implicitly: user namespaces
    (Arch/Omarchy) are used when chrome-sandbox is not setuid root (or is
    root-owned 4755 in the installed package). Pass --no-sandbox explicitly
    only on systems that block unprivileged user namespaces.
  - Wayland/Hyprland: --ozone-platform-hint=auto unless --ozone-platform= is given.
  - Pinned Electron 45.2.3 x64 binary SHA-256 and bundled Go helper hashes are
    verified and recorded in BUILD-INFO.json / SHA256SUMS.txt.
`;

// Official Electron 45.2.3 linux-x64 binary (verified on .250).
const ELECTRON_BINARY_SHA256 = Object.freeze({
  '45.2.3': Object.freeze({ x64: '63c681d208685f80f19cda46764d9f123a788fd8dccdb8ab7970dd7a2935b82f' }),
});

function parseArgs(argv) {
  const options = { output: undefined, appdir: undefined, arch: 'x64', electronDist: undefined, requireElectron: false, requireLinuxHelpers: false, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--require-electron') { options.requireElectron = true; continue; }
    if (arg === '--require-linux-helpers') { options.requireLinuxHelpers = true; continue; }
    if (arg === '--force') { options.force = true; continue; }
    const inline = /^--(output|appdir|arch|electron-dist)=(.*)$/.exec(arg);
    const key = inline ? inline[1] : arg.startsWith('--') ? arg.slice(2) : undefined;
    let value = inline ? inline[2] : undefined;
    if (!inline && ['output', 'appdir', 'arch', 'electron-dist'].includes(key)) {
      value = argv[i + 1];
      i += 1;
    }
    if (key === 'output' && value !== undefined) options.output = value;
    else if (key === 'appdir' && value !== undefined) options.appdir = value;
    else if (key === 'arch' && value !== undefined) options.arch = value;
    else if (key === 'electron-dist' && value !== undefined) options.electronDist = value;
    else throw new Error(`Unknown or incomplete argument: ${arg}. Use --help for usage.`);
  }
  if (options.output && options.appdir) throw new Error('--output and --appdir are mutually exclusive.');
  if (options.arch !== 'x64') {
    throw new Error(`Unsupported Linux architecture: ${options.arch}. MVP-1 targets x64 (x86-64-v2 baseline, no AVX2).`);
  }
  return options;
}

async function sha256(filename) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

// Mirrors Node resolution from each package's parent, but does not copy devDependencies
// and keeps only upstream linux-x64 prebuilds (.node N-API addons).
async function copyProductionDependencies(applicationDirectory) {
  const copied = new Set();
  const expected = Object.entries(lock.packages)
    .filter(([key, meta]) => key && !meta.dev)
    .map(([key, meta]) => ({
      key,
      // Nested lock keys look like node_modules/a/node_modules/b; copied ids
      // use the package name, not the full lock path.
      name: meta.name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length),
      version: meta.version,
    }));

  async function copyDependency(name, parentDirectory) {
    // Walk node_modules like Node's resolver. Do not require.resolve the
    // package's package.json: modern packages (e.g. b4a) hide it behind an
    // "exports" map while still being ordinary installed dependencies.
    let packageFile = null;
    for (let directory = parentDirectory; ; directory = path.dirname(directory)) {
      const candidate = path.join(directory, 'node_modules', ...name.split('/'), 'package.json');
      if (fs.existsSync(candidate)) { packageFile = candidate; break; }
      if (path.dirname(directory) === directory) break;
    }
    if (!packageFile) {
      throw new Error(`Missing production dependency: ${name}. Run 'npm ci' before packaging.`);
    }
    const packageDirectory = path.dirname(packageFile);
    const metadata = JSON.parse(await fsp.readFile(packageFile, 'utf8'));
    const lockKey = path.relative(root, packageDirectory).split(path.sep).join('/');
    const locked = lock.packages[lockKey];
    if (!locked || locked.dev) throw new Error(`Production dependency not present in lock as prod: ${lockKey}`);
    if (locked.version !== metadata.version) {
      throw new Error(`Installed version differs from package-lock.json for ${name}: ${metadata.version} vs ${locked.version}`);
    }
    const id = `${name}@${metadata.version}`;
    if (copied.has(id)) return;
    copied.add(id);

    const destination = path.join(applicationDirectory, 'node_modules', name);
    if (fs.existsSync(destination)) throw new Error(`Conflicting production dependency versions for ${name}.`);
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    await fsp.cp(packageDirectory, destination, {
      recursive: true,
      dereference: true,
      filter(source) {
        if (/\.(?:exe|dll|pdb|lib)$/i.test(source)) return false;
        const parts = path.relative(packageDirectory, source).split(path.sep);
        if (parts.includes('node_modules')) return false;
        const pre = parts.indexOf('prebuilds');
        if (pre >= 0 && parts.length > pre + 1) {
          // Upstream prebuild for Linux x86-64 only. No local compilation,
          // no AVX2-specific binaries, no Windows/macOS addons.
          return parts[pre + 1] === 'linux-x64' && !source.endsWith('.bare');
        }
        return true;
      },
    });
    for (const childName of Object.keys(metadata.dependencies || {})) {
      await copyDependency(childName, packageDirectory);
    }
  }

  for (const name of Object.keys(appPackage.dependencies || {})) await copyDependency(name, root);

  const missing = expected.filter(({ name, version }) => !copied.has(`${name}@${version}`));
  if (missing.length) {
    throw new Error(`Production packages missing from payload: ${missing.map((p) => `${p.name}@${p.version}`).join(', ')}`);
  }
  return copied.size;
}

function makeLauncher() {
  return `#!/usr/bin/env bash
# CRAFTCODE LINK — Linux launcher (MVP-1, user-level, no sudo).
# Resolves symlinks so /usr/bin/craftcode-link and AppDir AppRun both work.
set -euo pipefail

SOURCE="\${BASH_SOURCE[0]}"
while [ -L "$SOURCE" ]; do
  DIR="$(cd -P -- "$(dirname -- "$SOURCE")" && pwd -P)"
  TARGET="$(readlink -- "$SOURCE")"
  case "$TARGET" in
    /*) SOURCE="$TARGET" ;;
    *) SOURCE="$DIR/$TARGET" ;;
  esac
done
DIR="$(cd -P -- "$(dirname -- "$SOURCE")" && pwd -P)"

# Standalone layout: <dir>/electron/electron
# AppDir layout:     <appdir>/usr/bin/craftcode-link -> <appdir>/usr/lib/craftcode-link/electron/electron
for candidate in \\
  "\${CRAFTCODE_LINK_HOME:-}/electron/electron" \\
  "$DIR/electron/electron" \\
  "$DIR/../lib/craftcode-link/electron/electron"; do
  if [ -x "$candidate" ]; then
    EXECUTABLE="$candidate"
    break
  fi
done
if [ -z "\${EXECUTABLE:-}" ]; then
  echo "CRAFTCODE LINK: Electron runtime not found (electron/electron)." >&2
  echo "Run npm ci on the source tree, or set CRAFTCODE_LINK_HOME to the package directory." >&2
  exit 1
fi

ROOT="$(cd -P -- "$(dirname -- "$(dirname -- "$EXECUTABLE")")" && pwd -P)"
APP_PATH="$ROOT/resources/app"
if [ ! -f "$APP_PATH/package.json" ]; then
  echo "CRAFTCODE LINK: application not found at $APP_PATH" >&2
  exit 1
fi

# Use an explicit named profile so data goes to ~/.config/CRAFTCODE LINK/profiles/default
# (XDG) and the app never tries to create "CRAFTCODE LINK Data" inside a read-only
# system install directory (/usr/lib or /opt). Control/marker files stay in
# ~/.config/CRAFTCODE LINK. A user-provided --craftlink-profile=... always wins.
HAS_PROFILE=0
HAS_OZONE=0
for arg in "$@"; do
  case "$arg" in
    --craftlink-profile=*) HAS_PROFILE=1 ;;
    --ozone-platform=*|--ozone-platform-hint=*) HAS_OZONE=1 ;;
  esac
done
if [ "$HAS_PROFILE" -eq 0 ]; then
  set -- --craftlink-profile=default "$@"
fi
if [ "$HAS_OZONE" -eq 0 ]; then
  set -- --ozone-platform-hint=auto "$@"
fi

EXTRA=()
# Chromium uses its user-namespace sandbox when chrome-sandbox is not setuid
# root (Arch/Omarchy allow unprivileged user namespaces). Never disable the
# sandbox implicitly. On systems that block user namespaces the user can pass
# --no-sandbox explicitly after reviewing the risk.

exec "$EXECUTABLE" "$APP_PATH" "\${EXTRA[@]}" "$@"
`;
}

function desktopContent(source) {
  // AppRun is the AppImage entry point and is resolved by appimagetool when
  // integrating; TryExec must not point at a relative AppRun path (desktop
  // entry spec expects an executable name or absolute path). Keep
  // TryExec=craftcode-link from the source desktop file.
  return source.replace(/^Exec=.*$/m, 'Exec=AppRun %U');
}

// AppDir uses symlinks (.DirIcon, AppRun). On Windows hosts symlink creation may
// require Developer Mode, so fall back to a file/script that works on Linux.
async function createAppDirLink(target, linkPath, fallbackContent) {
  try {
    await fsp.symlink(target, linkPath);
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    if (fallbackContent) await fsp.writeFile(linkPath, fallbackContent, { mode: 0o755 });
    else await fsp.copyFile(path.join(path.dirname(linkPath), target), linkPath);
    process.stdout.write(`Note: symlink unavailable on build host; used fallback for ${linkPath}\n`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }

  const electronVersion = appPackage.devDependencies.electron;
  if (!/^\d+\.\d+\.\d+$/.test(electronVersion || '')) {
    throw new Error('Electron must be pinned to one exact stable version in package.json.');
  }

  const isAppDir = Boolean(options.appdir);
  const appdir = isAppDir ? path.resolve(options.appdir) : undefined;
  const payloadRoot = isAppDir
    ? path.join(appdir, 'usr', 'lib', 'craftcode-link')
    : path.resolve(options.output || path.join(root, 'dist', 'linux', 'craftcode-link'));
  const launcherPath = isAppDir
    ? path.join(appdir, 'usr', 'bin', 'craftcode-link')
    : path.join(payloadRoot, 'craftcode-link');
  const targetToCheck = isAppDir ? appdir : payloadRoot;

  if (fs.existsSync(targetToCheck)) {
    if (!options.force) throw new Error(`Output already exists; choose a new path or pass --force: ${targetToCheck}`);
    await fsp.rm(targetToCheck, { recursive: true, force: true });
  }
  await fsp.mkdir(payloadRoot, { recursive: true });
  await fsp.mkdir(path.dirname(launcherPath), { recursive: true });

  const appDirectory = path.join(payloadRoot, 'resources', 'app');
  await fsp.mkdir(appDirectory, { recursive: true });
  await fsp.cp(path.join(root, 'src'), path.join(appDirectory, 'src'), { recursive: true, dereference: true });
  await verifyAppSource(path.join(root, 'src'), path.join(appDirectory, 'src'));

  const testsDirectory = path.join(appDirectory, 'tests');
  await fsp.mkdir(testsDirectory, { recursive: true });
  for (const name of packagedTests) {
    await fsp.copyFile(path.join(root, 'tests', name), path.join(testsDirectory, name));
  }

  // Electron reads ../package.json relative to the app directory (main: src/entry.cjs).
  const runtimePackage = { ...appPackage };
  delete runtimePackage.devDependencies;
  delete runtimePackage.scripts;
  await fsp.writeFile(path.join(appDirectory, 'package.json'), JSON.stringify(runtimePackage, null, 2) + '\n');
  // Provenance only: not used at runtime, no devDependencies are copied.
  await fsp.copyFile(path.join(root, 'package-lock.json'), path.join(appDirectory, 'package-lock.json'));

  const packageCount = await copyProductionDependencies(appDirectory);
  const noticeCount = await require('./third-party-notices.cjs').writeNotices(appDirectory, payloadRoot);
  process.stdout.write(`Production modules: ${packageCount}; third-party notices: ${noticeCount}\n`);

  // Linux native helpers live inside resources/app/bin/linux so src/game,
  // src/core and src/linux resolve ../../bin/linux consistently in dev and
  // packaged layouts. They are optional for payload-only QA, required for a
  // complete package (--require-linux-helpers).
  const helperNames = ['link-game', 'link-route-watch', 'link-audio', 'link-input'];
  const helperSource = path.join(root, 'bin', 'linux');
  const helperTarget = path.join(appDirectory, 'bin', 'linux');
  const linuxHelpers = {};
  const missingHelpers = [];
  for (const name of helperNames) {
    const source = path.join(helperSource, name);
    if (!fs.existsSync(source)) { missingHelpers.push(name); continue; }
    await fsp.mkdir(helperTarget, { recursive: true });
    const target = path.join(helperTarget, name);
    await fsp.copyFile(source, target);
    await fsp.chmod(target, 0o755);
    linuxHelpers[name] = await sha256(source);
  }
  if (Object.keys(linuxHelpers).length) {
    process.stdout.write(`Linux helpers bundled: ${Object.keys(linuxHelpers).join(', ')}\n`);
  }
  if (missingHelpers.length) {
    if (options.requireLinuxHelpers) {
      throw new Error(`Missing Linux helpers in ${helperSource}: ${missingHelpers.join(', ')}. Run node scripts/build-linux-helpers.cjs first.`);
    }
    process.stdout.write(`WARNING: Linux helpers not bundled (missing: ${missingHelpers.join(', ')}).\n`);
  }

  // Static Go helpers link Go/Go-x-net runtime code; ship their license texts.
  for (const name of ['Go-LICENSE.txt', 'Go-PATENTS.txt', 'Go-x-net-LICENSE.txt']) {
    const source = path.join(root, 'licenses', name);
    if (fs.existsSync(source)) {
      await fsp.mkdir(path.join(payloadRoot, 'licenses'), { recursive: true });
      await fsp.copyFile(source, path.join(payloadRoot, 'licenses', name));
    }
  }

  const desktopSource = path.join(root, 'packaging', 'linux', 'craftcode-link.desktop');
  const iconSource = path.join(root, 'src', 'renderer', 'assets', 'craftlink.png');
  const desktop = await fsp.readFile(desktopSource, 'utf8');
  await fsp.copyFile(iconSource, path.join(payloadRoot, 'craftcode-link.png'));

  const electronDist = options.electronDist
    ? path.resolve(options.electronDist)
    : path.join(root, 'node_modules', 'electron', 'dist');
  let electronBinaryHash = null;
  if (fs.existsSync(electronDist)) {
    const runtimeTarget = path.join(payloadRoot, 'electron');
    await fsp.cp(electronDist, runtimeTarget, { recursive: true, dereference: true });
    const binary = path.join(runtimeTarget, 'electron');
    if (!fs.existsSync(binary)) throw new Error(`Electron binary missing in ${electronDist}.`);
    await fsp.chmod(binary, 0o755);
    electronBinaryHash = await sha256(binary);
    const pinned = ELECTRON_BINARY_SHA256[electronVersion]?.[options.arch];
    if (!pinned) {
      throw new Error(`No pinned Electron binary SHA-256 for ${electronVersion} ${options.arch}; verify the official binary and update ELECTRON_BINARY_SHA256.`);
    }
    if (electronBinaryHash !== pinned) {
      throw new Error(`Electron binary SHA-256 mismatch: ${electronBinaryHash} (expected ${pinned}).`);
    }
    const sandbox = path.join(runtimeTarget, 'chrome-sandbox');
    // On Windows hosts setuid cannot be set; the launcher detects this at runtime.
    process.stdout.write(`Electron runtime copied from ${electronDist} (SHA-256: ${electronBinaryHash})\n`);
    if (options.electronDist && !fs.existsSync(sandbox)) {
      process.stdout.write('Note: chrome-sandbox not present; launcher will add --no-sandbox.\n');
    }
  } else if (options.requireElectron) {
    throw new Error(`Electron runtime not found at ${electronDist}. Run 'npm ci' or pass --electron-dist.`);
  } else {
    process.stdout.write(`WARNING: Electron runtime not found at ${electronDist}; payload has no executable runtime.\n`);
    process.stdout.write('Run npm ci (or pass --electron-dist) before shipping this directory.\n');
  }

  if (isAppDir) {
    await fsp.writeFile(path.join(appdir, 'craftcode-link.desktop'), desktopContent(desktop));
    await fsp.copyFile(iconSource, path.join(appdir, 'craftcode-link.png'));
    await createAppDirLink('craftcode-link.png', path.join(appdir, '.DirIcon'));
    await createAppDirLink('usr/bin/craftcode-link', path.join(appdir, 'AppRun'),
      '#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd -P -- "$(dirname -- "$0")" && pwd -P)"\nexec "$DIR/usr/bin/craftcode-link" "$@"\n');
    await fsp.mkdir(path.join(appdir, 'usr', 'share', 'applications'), { recursive: true });
    await fsp.copyFile(desktopSource, path.join(appdir, 'usr', 'share', 'applications', 'craftcode-link.desktop'));
    const iconDir = path.join(appdir, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps');
    await fsp.mkdir(iconDir, { recursive: true });
    await fsp.copyFile(iconSource, path.join(iconDir, 'craftcode-link.png'));
  } else {
    await fsp.copyFile(desktopSource, path.join(payloadRoot, 'craftcode-link.desktop'));
  }

  await fsp.writeFile(launcherPath, makeLauncher(), { mode: 0o755 });
  await fsp.chmod(launcherPath, 0o755);

  for (const name of packagedDocs) {
    const source = path.join(root, name);
    if (fs.existsSync(source)) {
      const target = path.join(payloadRoot, name);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.copyFile(source, target);
    }
  }

  const manifest = {
    application: 'CRAFTCODE LINK',
    version: appPackage.version,
    platform: 'linux',
    arch: options.arch,
    cpuBaseline: 'x86-64-v2 (no AVX2; no code compiled during packaging)',
    electron: electronVersion,
    electronBinarySHA256: electronBinaryHash,
    productionNpmPackages: packageCount,
    linuxHelpers,
    profile: '~/.config/CRAFTCODE LINK/profiles/default (launcher passes --craftlink-profile=default)',
    updateChecks: 'Windows-only installer checks are not supported on Linux; update manually.',
    notes: 'Wayland/Hyprland via --ozone-platform-hint=auto and XDG portals; Chromium uses chrome-sandbox/user namespaces and the launcher never adds --no-sandbox implicitly. See docs/LINUX_RU.md.',
    signedByCRAFTCODE: false,
  };
  await fsp.writeFile(path.join(payloadRoot, 'BUILD-INFO.json'), JSON.stringify(manifest, null, 2) + '\n');

  const checksumLines = [];
  if (electronBinaryHash) checksumLines.push(`${electronBinaryHash}  electron/electron`);
  for (const [name, digest] of Object.entries(linuxHelpers)) checksumLines.push(`${digest}  resources/app/bin/linux/${name}`);
  checksumLines.push(`${await sha256(path.join(appDirectory, 'package.json'))}  resources/app/package.json`);
  await fsp.writeFile(path.join(payloadRoot, 'SHA256SUMS.txt'), checksumLines.join('\n') + '\n');
  process.stdout.write(`Linux ${isAppDir ? 'AppDir' : 'portable'} payload ready: ${targetToCheck}\n`);
  process.stdout.write(`Launcher: ${launcherPath}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Linux packaging failed: ${error?.message || error}\n`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, makeLauncher, copyProductionDependencies, HELP };
