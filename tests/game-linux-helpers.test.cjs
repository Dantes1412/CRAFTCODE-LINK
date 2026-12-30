'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {createHmac, randomBytes} = require('node:crypto');
const linux = require('../src/game/linux.cjs');
const windowsGame = require('../src/game/windows.cjs');
const buildHelpers = require('../scripts/build-linux-helpers.cjs');

const TOKEN = 'ab'.repeat(32);

function deferred() {
  let resolve;
  const promise = new Promise(done => {resolve = done;});
  return {promise, resolve};
}

test('linux helper path defaults to bin/linux/link-game and supports an explicit override', () => {
  const expected = path.resolve(__dirname, '../bin/linux/link-game');
  assert.equal(linux.helperPath({}), expected);
  assert.equal(linux.helperPath({CRAFTLINK_LINK_GAME_HELPER: ''}), expected);
  const override = path.join(os.tmpdir(), 'craftlink-test', 'link-game');
  assert.equal(linux.helperPath({CRAFTLINK_LINK_GAME_HELPER: override}), path.resolve(override));
});

test('linux helper arguments keep the HMAC token out of argv and add repair only when requested', () => {
  assert.deepEqual(linux.helperArgs({ip: '10.222.133.2'}, 4242), ['10.222.133.2', '4242']);
  assert.deepEqual(linux.helperArgs({ip: '10.222.133.2', repair: false}, 4242), ['10.222.133.2', '4242']);
  assert.deepEqual(linux.helperArgs({ip: '10.222.133.2', repair: 'yes'}, 4242), ['10.222.133.2', '4242']);
  assert.deepEqual(linux.helperArgs({ip: '10.222.133.2', repair: true}, 4242), ['10.222.133.2', '4242', 'repair']);
});

test('linux launch starts the chosen helper through supervise, sends the token on stdin and passes minimal env', async () => {
  const calls = [];
  const child = Object.assign(new EventEmitter(), {stdin: {data: '', end(value) { this.data += value; }}});
  const options = {ip: '10.222.133.2', repair: true};
  const helper = path.join(os.tmpdir(), 'craftlink-opt', 'link-game');
  const env = {PATH: '/usr/bin', SECRET_TOKEN: 'must-not-leak', CRAFTLINK_LINK_GAME_HELPER: helper};
  let supervised;
  const adapter = {close() {}};
  const result = await linux.launch(options, (receivedOptions, startHelper) => {
    supervised = receivedOptions;
    calls.push(startHelper(5555, TOKEN));
    return adapter;
  }, {
    env,
    exists: file => {calls.push(file); return true;},
    spawn: (file, args, settings) => {calls.push({file, args, settings}); return child;},
  });
  assert.equal(result, adapter);
  assert.equal(supervised, options);
  assert.equal(calls[0], path.resolve(helper));
  assert.deepEqual(calls[1], {
    file: path.resolve(helper),
    args: ['10.222.133.2', '5555', 'repair'],
    settings: {shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'], env: {PATH: '/usr/bin'}},
  });
  assert.equal(child.stdin.data, TOKEN + '\n');
  assert.equal(calls[2], child);
});

test('linux launch reports a missing helper before supervising', async () => {
  let supervised = 0;
  const missing = path.join(os.tmpdir(), `craftlink-missing-${process.pid}`, 'link-game');
  const previous = process.env.CRAFTLINK_LINK_GAME_HELPER;
  process.env.CRAFTLINK_LINK_GAME_HELPER = missing;
  try {
    await assert.rejects(linux.launch({ip: '10.222.133.2'}, () => {supervised++;}), error => {
      assert.equal(error.code, 'helper-missing');
      assert.equal(error.message, linux.HELPER_MISSING);
      assert.match(error.message, /scripts\/build-linux-helpers\.cjs/);
      return true;
    });
  } finally {
    if (previous === undefined) delete process.env.CRAFTLINK_LINK_GAME_HELPER;
    else process.env.CRAFTLINK_LINK_GAME_HELPER = previous;
  }
  assert.equal(supervised, 0);
});

test('the shared launch dispatcher selects the Linux helper without spawning', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  const previous = process.env.CRAFTLINK_LINK_GAME_HELPER;
  process.env.CRAFTLINK_LINK_GAME_HELPER = path.join(os.tmpdir(), `craftlink-missing-${process.pid}`, 'link-game');
  Object.defineProperty(process, 'platform', {value: 'linux', configurable: true});
  try {
    await assert.rejects(windowsGame.launch({ip: '10.222.133.2'}), error => {
      assert.equal(error.code, 'helper-missing');
      assert.equal(error.message, 'Не найден хелпер игровой LAN для Linux. Соберите bin/linux/link-game (scripts/build-linux-helpers.cjs) или переустановите пакет.');
      return true;
    });
  } finally {
    Object.defineProperty(process, 'platform', descriptor);
    if (previous === undefined) delete process.env.CRAFTLINK_LINK_GAME_HELPER;
    else process.env.CRAFTLINK_LINK_GAME_HELPER = previous;
  }
});

async function expectSetupError(code, pattern) {
  const started = deferred();
  const proc = new EventEmitter();
  proc.kill = () => {};
  let cancel;
  const adapter = windowsGame.supervise({packet() {}, closed() {}, abort(fn) {cancel = fn;}}, (port, token) => {
    started.resolve({port, token});
    return proc;
  });
  const {port, token} = await started.promise;
  const socket = net.connect({host: '127.0.0.1', port, allowHalfOpen: true});
  socket.on('error', () => {});
  const nonce = randomBytes(32);
  const proof = label => createHmac('sha256', Buffer.from(token, 'hex')).update(label).update(nonce).digest();
  const received = deferred();
  let buf = Buffer.alloc(0);
  socket.on('data', part => {
    buf = Buffer.concat([buf, part]);
    if (buf.length >= 32) received.resolve(buf);
  });
  socket.write(Buffer.concat([nonce, proof('helper')]));
  assert.deepEqual((await received.promise).subarray(0, 32), proof('app'));
  const rejected = assert.rejects(adapter, error => {
    assert.equal(error.code, code);
    assert.match(error.message, pattern);
    return true;
  });
  const frame = Buffer.from(code, 'ascii');
  socket.write(Buffer.concat([Buffer.from([0, frame.length]), frame]));
  await rejected;
  socket.destroy();
  await cancel();
}

test('authenticated Linux setup failures carry clear Russian messages', {timeout:5000}, async () => {
  await expectSetupError('permission', /CAP_NET_ADMIN/);
  await expectSetupError('tun', /TUN-интерфейс/);
});

test('Linux helper build script describes its targets and finds Go in PATH or mise shims', () => {
  assert.deepEqual(buildHelpers.targets.map(target => [target.name, target.source]), [
    ['link-game', 'native/game-lan'],
    ['link-route-watch', 'native/route-watch'],
    ['link-audio', 'native/loopback'],
    ['link-input', 'native/linux-input'],
  ]);
  for (const target of buildHelpers.targets) buildHelpers.checkSources(path.join(buildHelpers.root, target.source), target.entry);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'craftlink-go-'));
  try {
    const binary = process.platform === 'win32' ? 'go.exe' : 'go';
    const tools = path.join(temp, 'tools');
    fs.mkdirSync(tools);
    fs.writeFileSync(path.join(tools, binary), '#!/bin/sh\nexit 0\n', {mode: 0o755});
    fs.chmodSync(path.join(tools, binary), 0o755);
    assert.equal(buildHelpers.findGo({PATH: tools}, path.join(temp, 'empty')), path.join(tools, binary));
    const shims = path.join(temp, '.local', 'share', 'mise', 'shims');
    fs.mkdirSync(shims, {recursive: true});
    fs.writeFileSync(path.join(shims, binary), '#!/bin/sh\nexit 0\n', {mode: 0o755});
    fs.chmodSync(path.join(shims, binary), 0o755);
    assert.equal(buildHelpers.findGo({PATH: ''}, temp), path.join(shims, binary));
    assert.throws(() => buildHelpers.findGo({PATH: ''}, path.join(temp, 'empty')), /Go toolchain not found/);
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
});
