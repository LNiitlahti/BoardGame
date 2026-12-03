// BoardGame/dev/tests/emulator-slot.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');
const { writeSlotConfig, slotPorts } = require('./emulator/run-emulator-suite');

const BOARDGAME = path.resolve(__dirname, '..', '..');

function portsFor(slot) {
  const env = { ...process.env };
  if (slot === undefined) delete env.E2E_PORT_SLOT; else env.E2E_PORT_SLOT = String(slot);
  const r = spawnSync(process.execPath, ['-e', "console.log(JSON.stringify(require('./dev/tests/emulator/config').PORTS))"], { cwd: BOARDGAME, env, encoding: 'utf8' });
  return JSON.parse(r.stdout);
}

test('slot 2 shifts every port by 200', () => {
  const p = portsFor(2);
  assert.strictEqual(p.web, 8280);
  assert.strictEqual(p.firestore, 8289);
  assert.strictEqual(p.auth, 9299);
  assert.strictEqual(p.functions, 5201);
});

test('no slot keeps the original ports', () => {
  const p = portsFor(undefined);
  assert.deepStrictEqual(p, { auth: 9099, firestore: 8089, functions: 5001, ui: 4000, hub: 4400, web: 8080 });
});

test('writeSlotConfig moves ports and keeps project-relative paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slotcfg-'));
  const file = writeSlotConfig(1, dir);
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(cfg.emulators.auth.port, 9199);
  assert.strictEqual(cfg.emulators.firestore.port, 8189);
  assert.strictEqual(cfg.emulators.functions.port, 5101);
  assert.strictEqual(cfg.emulators.ui.port, 4100);
  assert.strictEqual(cfg.emulators.hub.port, 4500);
  assert.strictEqual(cfg.emulators.logging.port, 4901);
  // Paths stay relative to the config dir (the repo root): firebase-tools joins them onto it.
  assert.ok(!path.isAbsolute(cfg.firestore.rules));
  assert.ok(fs.existsSync(path.resolve(__dirname, '..', '..', '..', cfg.firestore.rules)));
  assert.strictEqual(cfg.functions[0].source, 'functions');
  assert.strictEqual(slotPorts(1).web, 8180);
  fs.rmSync(dir, { recursive: true, force: true });
});
