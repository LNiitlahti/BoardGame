// BoardGame/dev/tests/emulator/demo.js
// Starts the emulator stack for a HUMAN look: emulators + patched static server + seeded
// accounts + one linked 5-team tournament, then stays up until Ctrl+C. Nothing touches
// production: the served firebase.js is the synthetic demo-boardgame config with useEmulator().
//   node dev/tests/emulator/demo.js            (from BoardGame/; uses port slot 0)
//   E2E_PORT_SLOT=1 node dev/tests/emulator/demo.js
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const { slotPorts, writeSlotConfig } = require('./run-emulator-suite');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const JDK_BIN = 'C:/Program Files/Microsoft/jdk-21.0.13.103-hotspot/bin';

function main() {
  const env = { ...process.env, E2E_EMULATOR: '1' };
  if (fs.existsSync(JDK_BIN) && !/jdk-21/i.test(env.PATH || '')) env.PATH = `${JDK_BIN}${path.delimiter}${env.PATH || ''}`;
  const slot = Number(process.env.E2E_PORT_SLOT || 0);
  env.E2E_PORT_SLOT = String(slot);
  const P = slotPorts(slot);
  console.log(`[demo] port slot ${slot} (web ${P.web}, firestore ${P.firestore}, auth ${P.auth}, emulator UI ${P.ui})`);
  const cfgFile = writeSlotConfig(slot);
  process.on('exit', () => { try { fs.rmSync(cfgFile, { force: true }); } catch (e) { /* ignore */ } });
  const inner = `node "${path.join(__dirname, 'demo-inner.js')}"`;
  const firebaseCmd = process.platform === 'win32' ? 'firebase.cmd' : 'firebase';
  const r = spawnSync(firebaseCmd, [
    '--config', `"${cfgFile}"`, '--project', 'demo-boardgame',
    'emulators:exec', '--only', 'firestore,auth,functions', '--ui', `"${inner.replace(/"/g, '\\"')}"`
  ], { cwd: REPO_ROOT, env, stdio: 'inherit', shell: true });
  process.exit(r.status ?? 1);
}
main();
