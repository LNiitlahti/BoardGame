// BoardGame/dev/tests/emulator/run-emulator-suite.js
// TIER 1 ENTRY POINT. One command, safe to run alone:
//   npm run test:emulator                 (from BoardGame/)
//   npm run test:emulator -- --only=smoke,registration
//   npm run test:emulator -- --list
// Starts the Firebase emulators from the repo-root firebase.emulator.json
// (project demo-boardgame, permissive rules), then runs suite-inner.js in
// `emulators:exec`, which also shuts the emulators down afterwards.
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const JDK_BIN = 'C:/Program Files/Microsoft/jdk-21.0.13.103-hotspot/bin';

const env = { ...process.env, E2E_EMULATOR: '1' };
if (fs.existsSync(JDK_BIN) && !/jdk-21/i.test(env.PATH || '')) {
  env.PATH = `${JDK_BIN}${path.delimiter}${env.PATH || ''}`;
}
const javaCheck = spawnSync('java', ['-version'], { env, encoding: 'utf8' });
if (javaCheck.status !== 0) {
  console.error('Java not found. Install OpenJDK 21 or fix JDK_BIN in run-emulator-suite.js.');
  process.exit(1);
}

const innerArgs = process.argv.slice(2).map(a => `"${a}"`).join(' ');
const inner = `node "${path.join(__dirname, 'suite-inner.js')}" ${innerArgs}`.trim();
const firebaseCmd = process.platform === 'win32' ? 'firebase.cmd' : 'firebase';
const r = spawnSync(firebaseCmd, [
  '--config', 'firebase.emulator.json', '--project', 'demo-boardgame',
  'emulators:exec', '--only', 'firestore,auth,functions', `"${inner.replace(/"/g, '\\"')}"`
], { cwd: REPO_ROOT, env, stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
