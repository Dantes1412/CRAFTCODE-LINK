'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createKeystore, KEY_FILE, MAGIC } = require('../src/keystore.cjs');

function fakeBackend({ available = true, backend = 'gnome_libsecret', failEncrypt = false } = {}) {
  return {
    calls: { encrypt: 0, decrypt: 0 },
    isEncryptionAvailable() { return available; },
    getSelectedStorageBackend() { return backend; },
    encryptString(text) {
      if (failEncrypt) throw Error('os backend failed');
      this.calls.encrypt++;
      return Buffer.concat([Buffer.from('OS:'), Buffer.from(text, 'utf8')]);
    },
    decryptString(value) {
      this.calls.decrypt++;
      if (!Buffer.from(value).subarray(0, 3).equals(Buffer.from('OS:'))) throw Error('bad os ciphertext');
      return Buffer.from(value).subarray(3).toString('utf8');
    },
  };
}

function dir() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-keystore-'));
  test.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}

test('linux uses OS backend when Secret Service is selected', () => {
  const folder = dir();
  const backend = fakeBackend();
  const store = createKeystore({ backend, directory: folder, platform: 'linux' });
  assert.equal(store.isEncryptionAvailable(), true);
  assert.equal(store.getSelectedStorageBackend(), 'gnome_libsecret');
  const blob = store.encryptString('secret');
  assert.equal(blob.toString(), 'OS:secret');
  assert.equal(store.decryptString(blob), 'secret');
  assert.equal(backend.calls.encrypt, 1);
  assert.equal(fs.existsSync(path.join(folder, KEY_FILE)), false);
});

test('linux rejects basic_text and falls back to a 0600 local key', () => {
  const folder = dir();
  const backend = fakeBackend({ backend: 'basic_text' });
  const store = createKeystore({ backend, directory: folder, platform: 'linux' });
  assert.equal(store.isEncryptionAvailable(), true);
  assert.equal(store.getSelectedStorageBackend(), 'linux_local_key');
  const blob = store.encryptString('профиль');
  assert.equal(blob.subarray(0, 5).toString(), MAGIC.toString());
  assert.equal(store.decryptString(blob), 'профиль');
  assert.equal(backend.calls.encrypt, 0);
  assert.equal(backend.calls.decrypt, 0);
  const stat = fs.statSync(path.join(folder, KEY_FILE));
  // Windows exposes synthesized read/write mode bits; POSIX 0600 is enforced
  // and asserted on Linux/macOS where chmod is meaningful.
  if (process.platform !== 'win32') assert.equal(stat.mode & 0o777, 0o600);
  assert.match(fs.readFileSync(path.join(folder, KEY_FILE), 'utf8').trim(), /^[0-9a-f]{64}$/);
});

test('local ciphertext survives switching to a keyring backend', () => {
  const folder = dir();
  const fallback = createKeystore({ backend: fakeBackend({ available: false }), directory: folder, platform: 'linux' });
  const local = fallback.encryptString('миграция');
  const keyed = createKeystore({ backend: fakeBackend(), directory: folder, platform: 'linux' });
  assert.equal(keyed.getSelectedStorageBackend(), 'gnome_libsecret');
  assert.equal(keyed.decryptString(local), 'миграция');
  assert.equal(keyed.decryptString(keyed.encryptString('os')), 'os');
});

test('tampered local ciphertext is rejected', () => {
  const folder = dir();
  const store = createKeystore({ backend: fakeBackend({ available: false }), directory: folder, platform: 'linux' });
  const blob = store.encryptString('целостность');
  blob[blob.length - 1] ^= 1;
  assert.throws(() => store.decryptString(blob));
});

test('key file symlink is refused', (t) => {
  const folder = dir();
  const target = path.join(folder, 'elsewhere.key');
  fs.writeFileSync(target, '0'.repeat(64) + '\n');
  try {
    fs.symlinkSync(target, path.join(folder, KEY_FILE));
  } catch (error) {
    // Unprivileged Windows requires Developer Mode or elevation for symlinks.
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error?.code)) {
      t.skip('Windows symlink privilege unavailable in this session');
      return;
    }
    throw error;
  }
  const store = createKeystore({ backend: fakeBackend({ available: false }), directory: folder, platform: 'linux' });
  assert.equal(store.isEncryptionAvailable(), false);
  assert.throws(() => store.encryptString('x'));
});

test('windows never uses the linux local fallback', () => {
  const folder = dir();
  const unavailable = createKeystore({ backend: fakeBackend({ available: false }), directory: folder, platform: 'win32' });
  assert.equal(unavailable.isEncryptionAvailable(), false);
  assert.equal(unavailable.getSelectedStorageBackend(), 'unavailable');
  assert.throws(() => unavailable.encryptString('x'));
  assert.equal(fs.existsSync(path.join(folder, KEY_FILE)), false);
  const store = createKeystore({ backend: fakeBackend(), directory: folder, platform: 'win32' });
  assert.equal(store.encryptString('win').toString(), 'OS:win');
  assert.equal(store.getSelectedStorageBackend(), 'gnome_libsecret');
});
