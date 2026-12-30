'use strict';

// Linux system-audio capture through the PipeWire/PulseAudio monitor source.
// No native code or root privilege is needed: parec emits raw s16le stereo
// 48 kHz PCM, which the renderer already consumes through stream-pcm.mjs.
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const CANDIDATES = ['/usr/bin/parec', '/bin/parec'];
const ARGS = [
  '--format=s16le',
  '--rate=48000',
  '--channels=2',
  '--device=@DEFAULT_MONITOR@',
  '--latency-msec=20',
  '--client-name=craftlink-link',
];

let cached;
function captureBinary() {
  if (cached !== undefined) return cached;
  cached = null;
  if (process.platform === 'linux') {
    for (const candidate of CANDIDATES) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        cached = candidate;
        break;
      } catch { /* try the next standard location */ }
    }
  }
  return cached;
}

function available() {
  return process.platform === 'linux' && captureBinary() !== null;
}

function spawnCapture(launch = spawn) {
  if (process.platform !== 'linux') throw Error('Linux audio capture is only available on Linux.');
  const binary = captureBinary();
  if (!binary) throw Error('PipeWire/PulseAudio monitor capture (parec) is not installed.');
  return launch(binary, ARGS, {
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

module.exports = { available, captureBinary, spawnCapture, CANDIDATES, ARGS };
