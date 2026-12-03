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
const net = require('net');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const BASE_PORTS = { auth: 9099, firestore: 8089, functions: 5001, ui: 4000, hub: 4400, web: 8080 };
const JDK_BIN = 'C:/Program Files/Microsoft/jdk-21.0.13.103-hotspot/bin';


function slotPorts(slot) {
  return Object.fromEntries(Object.entries(BASE_PORTS).map(([k, v]) => [k, v + slot * 100]));
}

// Reads the repo firebase.emulator.json, moves every emulator port to the slot
// and leaves the other paths untouched.
function writeSlotConfig(slot, outDir = REPO_ROOT, repoRoot = REPO_ROOT) {
  const cfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firebase.emulator.json'), 'utf8'));
  const ports = slotPorts(slot);
  for (const k of ['auth', 'firestore', 'functions', 'ui', 'hub']) {
    if (cfg.emulators && cfg.emulators[k]) cfg.emulators[k].port = ports[k];
  }
  // The logging emulator defaults to 4500, which is slot 1's hub port.
  // Same for eventarc (default 9299 = slot 2's auth) and tasks (default 9499).
  cfg.emulators.logging = { port: 4900 + slot };
  cfg.emulators.eventarc = { port: 9600 + slot };
  cfg.emulators.tasks = { port: 9700 + slot };
  // firebase-tools resolves rules/functions paths against the directory of the config file and
  // rejects absolute paths, so the copy must live in the repo root and the paths stay relative.
  const file = path.join(outDir, `firebase.emulator.slot${slot}.json`);
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
  return file;
}

function portFree(port) {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, () => srv.close(() => resolve(true)));
  });
}

async function slotFree(slot) {
  for (const p of Object.values(slotPorts(slot))) if (!(await portFree(p))) return false;
  return true;
}

function takeLock(slot) {
  const dir = path.join(REPO_ROOT, 'reports', 'logs', `emulator-slot-${slot}.lock`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try { fs.mkdirSync(dir); return dir; } catch (e) { if (e.code === 'EEXIST') return null; throw e; }
}

async function chooseSlot() {
  if (process.env.E2E_PORT_SLOT !== undefined && process.env.E2E_PORT_SLOT !== '') {
    const slot = Number(process.env.E2E_PORT_SLOT);
    const lock = takeLock(slot);
    if (!lock) { console.error(`[runner] slot ${slot} is locked by another run (reports/logs/emulator-slot-${slot}.lock)`); process.exit(1); }
    return { slot, lock };
  }
  for (let slot = 0; slot <= 3; slot++) {
    const lock = takeLock(slot);
    if (!lock) continue;
    if (await slotFree(slot)) return { slot, lock };
    fs.rmSync(lock, { recursive: true, force: true });
  }
  console.error('[runner] no free port slot (0..3). Wait for another run to finish.');
  process.exit(1);
}

async function main() {
  const env = { ...process.env, E2E_EMULATOR: '1' };
  if (fs.existsSync(JDK_BIN) && !/jdk-21/i.test(env.PATH || '')) {
    env.PATH = `${JDK_BIN}${path.delimiter}${env.PATH || ''}`;
  }
  const javaCheck = spawnSync('java', ['-version'], { env, encoding: 'utf8' });
  if (javaCheck.status !== 0) {
    console.error('Java not found. Install OpenJDK 21 or fix JDK_BIN in run-emulator-suite.js.');
    process.exit(1);
  }

  const { slot, lock } = await chooseSlot();
  const release = () => { try { fs.rmSync(lock, { recursive: true, force: true }); } catch (e) { /* ignore */ } };
  process.on('exit', release);
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
  const P = slotPorts(slot);
  console.log(`[runner] using port slot ${slot} (web ${P.web}, firestore ${P.firestore}, auth ${P.auth})`);
  env.E2E_PORT_SLOT = String(slot);
  const cfgFile = writeSlotConfig(slot);
  process.on('exit', () => { try { fs.rmSync(cfgFile, { force: true }); } catch (e) { /* ignore */ } });

  const innerArgs = process.argv.slice(2).map(a => `"${a}"`).join(' ');
  const inner = `node "${path.join(__dirname, 'suite-inner.js')}" ${innerArgs}`.trim();
  const firebaseCmd = process.platform === 'win32' ? 'firebase.cmd' : 'firebase';
  const r = spawnSync(firebaseCmd, [
    '--config', `"${cfgFile}"`, '--project', 'demo-boardgame',
    'emulators:exec', '--only', 'firestore,auth,functions', `"${inner.replace(/"/g, '\\"')}"`
  ], { cwd: REPO_ROOT, env, stdio: 'inherit', shell: true });
  process.exit(r.status ?? 1);
}

if (require.main === module) main();
module.exports = { slotPorts, writeSlotConfig };
