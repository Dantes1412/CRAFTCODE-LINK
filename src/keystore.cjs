'use strict';

// Keystore facade for Electron safeStorage.
//
// On Linux Chromium can fall back to `basic_text` (a hard-coded key) when it
// does not recognise the desktop's Secret Service provider. The project
// deliberately refuses that backend for profiles, chats and groups. main.cjs
// first asks Chromium for the native keyring (gnome-libsecret / kwallet6);
// when that is still unavailable this module provides a per-profile AES-256-GCM
// key stored with mode 0600 next to the profile (inside LUKS on the target
// machine). Local ciphertexts carry the CCLK1 magic prefix so they keep
// decrypting if a keyring becomes available later.

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { tr } = require('./native-language.cjs');

const KEY_FILE = 'keystore-v1.key';
const MAGIC = Buffer.from('CCLK1', 'ascii');
const AAD = Buffer.from('CRAFTCODE LINK keystore v1', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const KEY_PATTERN = /^[0-9a-f]{64}$/;

function osBackendUsable(backend, platform) {
  try {
    if (!backend || typeof backend.isEncryptionAvailable !== 'function' || !backend.isEncryptionAvailable()) return false;
    if (platform === 'linux' && typeof backend.getSelectedStorageBackend === 'function' &&
        backend.getSelectedStorageBackend() === 'basic_text') return false;
    return true;
  } catch {
    return false;
  }
}

function createKeystore({ backend, directory, platform = process.platform } = {}) {
  if (typeof directory !== 'string' || !directory) throw new TypeError('directory is required');
  const keyFile = path.join(directory, KEY_FILE);
  let localKey = null;

  const osUsable = () => osBackendUsable(backend, platform);

  function readExistingKey() {
    const info = fs.lstatSync(keyFile);
    if (!info.isFile() || info.isSymbolicLink()) throw Error(tr('Файл ключа хранилища повреждён.'));
    const raw = fs.readFileSync(keyFile, 'utf8').trim();
    if (!KEY_PATTERN.test(raw)) throw Error(tr('Файл ключа хранилища повреждён.'));
    return Buffer.from(raw, 'hex');
  }

  function readLocalKey({ create = false } = {}) {
    if (localKey) return localKey;
    try { localKey = readExistingKey(); return localKey; }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
    if (!create) throw Error(tr('Хранилище ключей ОС недоступно.'));
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const generated = randomBytes(KEY_BYTES);
    try {
      fs.writeFileSync(keyFile, generated.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
      localKey = generated;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      localKey = readExistingKey();
      return localKey;
    }
    try { fs.chmodSync(keyFile, 0o600); } catch { /* Best effort on filesystems without POSIX modes. */ }
    return localKey;
  }

  function localEncrypt(text) {
    const key = readLocalKey({ create: true });
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(AAD);
    const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
    return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
  }

  function localDecrypt(bytes) {
    const key = readLocalKey();
    const offset = MAGIC.length;
    const iv = bytes.subarray(offset, offset + IV_BYTES);
    const tag = bytes.subarray(offset + IV_BYTES, offset + IV_BYTES + TAG_BYTES);
    const body = bytes.subarray(offset + IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  }

  const localAvailable = () => {
    if (platform !== 'linux') return false;
    try { readLocalKey({ create: true }); return true; } catch { return false; }
  };

  return {
    isEncryptionAvailable() {
      return osUsable() || localAvailable();
    },
    getSelectedStorageBackend() {
      if (osUsable()) {
        try { return backend.getSelectedStorageBackend?.() || 'os'; } catch { return 'os'; }
      }
      if (localAvailable()) return 'linux_local_key';
      return 'unavailable';
    },
    encryptString(text) {
      if (osUsable()) return backend.encryptString(String(text));
      if (platform === 'linux') return localEncrypt(text);
      throw Error(tr('Хранилище ключей ОС недоступно.'));
    },
    decryptString(value) {
      const bytes = Buffer.from(value);
      if (bytes.length >= MAGIC.length + IV_BYTES + TAG_BYTES && bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
        return localDecrypt(bytes);
      }
      if (!osUsable()) throw Error(tr('Хранилище ключей ОС недоступно.'));
      return backend.decryptString(bytes);
    },
    describe() {
      return { backend: this.getSelectedStorageBackend(), available: this.isEncryptionAvailable() };
    },
  };
}

module.exports = { createKeystore, KEY_FILE, MAGIC };
