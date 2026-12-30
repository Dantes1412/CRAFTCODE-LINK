'use strict';
// Builds the four Linux x64 native helpers without sudo:
//   bin/linux/link-game         temporary TUN game LAN helper
//   bin/linux/link-route-watch  read-only netlink route observer
//   bin/linux/link-audio        PipeWire/PulseAudio monitor capture (parec)
//   bin/linux/link-input        uinput keyboard/mouse/gamepad helper
// Static Go binaries (CGO_ENABLED=0), x86-64 baseline, no external modules.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const targets = [
  {name: 'link-game', source: 'native/game-lan', entry: 'main_linux.go'},
  {name: 'link-route-watch', source: 'native/route-watch', entry: 'main_linux.go'},
  {name: 'link-audio', source: 'native/loopback', entry: 'main_linux.go'},
  {name: 'link-input', source: 'native/linux-input', entry: 'main.go'},
];

function goExecutableName(platform = process.platform) {
  return platform === 'win32' ? 'go.exe' : 'go';
}

function findGo(env = process.env, home = os.homedir()) {
  const platform = process.platform;
  const binary = goExecutableName(platform);
  const candidates = [];
  if (env.CRAFTLINK_GO) candidates.push(env.CRAFTLINK_GO);
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) {
    const clean = dir.trim().replace(/^"(.*)"$/, '$1');
    if (clean) candidates.push(path.join(clean, binary));
  }
  candidates.push(path.join(home, '.local', 'share', 'mise', 'shims', binary));
  const seen = new Set();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    try {
      if (!fs.statSync(resolved).isFile()) continue;
      if (platform !== 'win32') fs.accessSync(resolved, fs.constants.X_OK);
      return resolved;
    } catch {}
  }
  throw new Error('Go toolchain not found. Install Go (or mise go) or add ~/.local/share/mise/shims to PATH.');
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function checkSources(dir, entry = 'main_linux.go') {
  for (const name of ['go.mod', entry]) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      throw new Error(`Missing Linux helper source: ${path.relative(root, file)}`);
    }
  }
}

function build({outDir = path.join(root, 'bin', 'linux'), go = null, env = process.env, log = console.log} = {}) {
  const goBin = go || findGo(env);
  fs.mkdirSync(outDir, {recursive: true});
  const buildEnv = {
    ...env,
    CGO_ENABLED: '0',
    GOOS: 'linux',
    GOARCH: 'amd64',
    GOAMD64: 'v1',
    GOFLAGS: '',
    GOTOOLCHAIN: 'local',
    GOPROXY: 'off',
    GOSUMDB: 'off',
  };
  const results = [];
  for (const target of targets) {
    const sourceDir = path.resolve(root, target.source);
    checkSources(sourceDir, target.entry);
    const output = path.join(outDir, target.name);
    execFileSync(goBin, ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', output, '.'], {
      cwd: sourceDir,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: buildEnv,
      windowsHide: true,
    });
    fs.chmodSync(output, 0o755);
    const digest = sha256(output);
    const size = fs.statSync(output).size;
    results.push({name: target.name, path: output, sha256: digest, size});
    log(`${target.name}  ${digest}  ${size} bytes  ${path.relative(root, output)}`);
  }
  return results;
}

module.exports = {targets, root, findGo, checkSources, sha256, build};

if (require.main === module) {
  try {
    const results = build();
    console.log(`Linux helpers built: ${results.length} (amd64, static), output ${path.join('bin', 'linux')}`);
  } catch (error) {
    console.error(`Linux helper build failed: ${error?.message || error}`);
    process.exitCode = 1;
  }
}
