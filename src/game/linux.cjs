'use strict';
// Linux game LAN launcher. The helper owns one temporary TUN device; this
// module only resolves the binary and starts it for the shared authenticated
// supervise loop in windows.cjs. No shell, sudo or pkexec is used here.
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {tr} = require('../native-language.cjs');

const HELPER_MISSING = 'Не найден хелпер игровой LAN для Linux. Соберите bin/linux/link-game (scripts/build-linux-helpers.cjs) или переустановите пакет.';

function helperPath(env = process.env) {
  const override = env.CRAFTLINK_LINK_GAME_HELPER;
  if (override) return path.resolve(override);
  return path.resolve(__dirname, '../../bin/linux/link-game');
}

function helperArgs(options, port, token) {
  return [options.ip, String(port), token, ...(options.repair === true ? ['repair'] : [])];
}

async function launch(options, supervise, {env = process.env, spawn: spawnImpl = spawn, exists = fs.existsSync} = {}) {
  if (typeof supervise !== 'function') supervise = require('./windows.cjs').supervise;
  const helper = helperPath(env);
  if (!exists(helper)) throw Object.assign(Error(tr(HELPER_MISSING)), {code: 'helper-missing'});
  return supervise(options, (port, token) => spawnImpl(helper, helperArgs(options, port, token), {
    shell: false, windowsHide: true, stdio: 'ignore', env,
  }));
}

module.exports = {launch, helperPath, helperArgs, HELPER_MISSING};
