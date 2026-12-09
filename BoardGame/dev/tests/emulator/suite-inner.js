// BoardGame/dev/tests/emulator/suite-inner.js
// Runs INSIDE `firebase emulators:exec`. For each scenario: wipe -> seed ->
// spawn the script with the patched server up. Collects pass/fail counts and
// writes reports/round-NN.md. Usage (via run-emulator-suite.js):
//   node suite-inner.js [--only=name[,name]] [--list] [--label=text] [--minutes=N]
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { PORTS, SLOT, TD, PLAYERS, requireEmulatorGuard } = require('./config');

const BOARDGAME_DIR = path.resolve(__dirname, '..', '..', '..');
const REPO_ROOT = path.resolve(BOARDGAME_DIR, '..');
const REPORTS_DIR = path.join(REPO_ROOT, 'reports');

// Order matters: cheap and foundational first. `legacy` entries are the
// existing dev/tests scripts, run with env so they use the patched server.
const SCENARIOS = [
  { name: 'smoke', file: 'emulator/e2e-em-smoke.js', timeoutMin: 3 },
  { name: 'registration', file: 'emulator/e2e-em-registration.js', timeoutMin: 6 },
  { name: 'full-flow', file: 'e2e-full-flow.js', args: ['--teams=5'], timeoutMin: 20, legacy: true },
  { name: 'player-journey', file: 'emulator/e2e-em-player-journey.js', timeoutMin: 12 },
  { name: 'admin-corrections', file: 'emulator/e2e-em-admin-corrections.js', timeoutMin: 12 },
  { name: 'viewer', file: 'emulator/e2e-em-viewer.js', timeoutMin: 12 },
  { name: 'resilience', file: 'emulator/e2e-em-resilience.js', timeoutMin: 12 },
  { name: 'ten-players', file: 'emulator/e2e-em-ten-players.js', timeoutMin: 12 },
  { name: 'spell-log', file: 'emulator/e2e-em-spell-log.js', timeoutMin: 12 },
  { name: 'tablet-admin', file: 'emulator/e2e-em-tablet-admin.js', timeoutMin: 12 },
  { name: 'tv-watchdog', file: 'emulator/e2e-em-tv-watchdog.js', timeoutMin: 8 },
  { name: 'rehearsal', file: 'prod-rehearsal.js', timeoutMin: 40 },
  { name: 'tv-soak', file: 'emulator/e2e-em-tv-soak.js', timeoutMin: 70, optional: true },
  { name: 'god-load-probe', file: 'emulator/e2e-em-god-load-probe.js', timeoutMin: 30, optional: true },
  { name: 'tv-sync-probe', file: 'emulator/e2e-em-tv-sync-probe.js', timeoutMin: 10, optional: true },
  { name: 'readme-shots', file: 'emulator/readme-shots.js', timeoutMin: 45, optional: true }
];

function parseScenarioOutput(text) {
  const m = text.match(/^SUMMARY \S+ pass=(\d+) fail=(\d+)/m);
  if (!m) return { pass: 0, fail: 1, failures: ['no SUMMARY line (script crashed)'] };
  const failures = [...text.matchAll(/^FAILURE (.+)$/gm)].map(x => x[1]);
  return { pass: Number(m[1]), fail: Number(m[2]), failures };
}

// Writes the next free round-NN.md; the wx flag makes two simultaneous full
// runs bump the number instead of overwriting each other.
function writeRoundFile(dir, build) {
  let n = nextRoundNumber(fs.readdirSync(dir));
  for (;;) {
    const file = path.join(dir, `round-${String(n).padStart(2, '0')}.md`);
    try { fs.writeFileSync(file, build(n), { flag: 'wx' }); return { file, round: n }; }
    catch (e) { if (e.code !== 'EEXIST') throw e; n++; }
  }
}

function nextRoundNumber(files) {
  const nums = files.map(f => /^round-(\d+)\.md$/.exec(f)).filter(Boolean).map(m => Number(m[1]));
  return (nums.length ? Math.max(...nums) : 0) + 1;
}

function renderRoundReport(round, date, results, label = '') {
  const pass = results.reduce((a, r) => a + r.pass, 0);
  const fail = results.reduce((a, r) => a + r.fail, 0);
  const lines = [
    `# ${round ? 'Round ' + String(round).padStart(2, '0') : 'Dev run'} — ${date.toISOString().slice(0, 16).replace('T', ' ')} UTC${label ? ` — ${label}` : ''}`,
    '',
    `Tier 1 (emulator). ${pass} passed, ${fail} failed across ${results.length} scenarios.`,
    '',
    '| Scenario | Pass | Fail | Time | Exit |',
    '|---|---|---|---|---|',
    ...results.map(r => `| ${r.name} | ${r.pass} | ${r.fail} | ${r.seconds}s | ${r.exitCode} |`),
    ''
  ];
  const failed = results.filter(r => r.fail > 0);
  if (failed.length) {
    lines.push('## Failures', '');
    for (const r of failed) {
      lines.push(`### ${r.name}`, '');
      for (const f of r.failures) lines.push(`- ${f}`);
      lines.push('', `Screenshots: BoardGame/dev/tests/screenshots/emulator/${r.name}/ — log: reports/logs/${r.name}.log`, '');
    }
    lines.push('## Verdicts', '', 'Filled in by hand after re-running the failed scenarios: `- scenario/check — CRITICAL|MAJOR|MINOR — real|flaky — repro — screenshot`.', '', '_pending_', '');
  } else {
    lines.push('No failures.', '');
  }
  return lines.join('\n');
}

function runScript(sc, env, extraArgs) {
  return new Promise(resolve => {
    const started = Date.now();
    const file = path.join(BOARDGAME_DIR, 'dev', 'tests', sc.file);
    const child = spawn(process.execPath, [file, ...(sc.args || []), ...extraArgs], { cwd: BOARDGAME_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { out += '\nTIMEOUT: killed by suite-inner\n'; child.kill(); }, sc.timeoutMin * 60000);
    child.stdout.on('data', d => { out += d; process.stdout.write(d); });
    child.stderr.on('data', d => { out += d; process.stderr.write(d); });
    child.on('exit', code => {
      clearTimeout(timer);
      const parsed = sc.legacy ? legacyResult(out, code) : parseScenarioOutput(out);
      resolve({ name: sc.name, ...parsed, seconds: Math.round((Date.now() - started) / 1000), exitCode: code ?? -1, log: out });
    });
  });
}

// Existing scripts have no CHECK lines: exit 0 = 1 pass, else 1 fail with the last error line.
function legacyResult(out, code) {
  if (code === 0) return { pass: 1, fail: 0, failures: [] };
  const errLine = out.split('\n').reverse().find(l => /error|assert|fail/i.test(l)) || 'non-zero exit';
  return { pass: 0, fail: 1, failures: [errLine.trim().slice(0, 300)] };
}

async function main() {
  requireEmulatorGuard();
  const argv = process.argv.slice(2);
  if (argv.includes('--list')) { SCENARIOS.forEach(s => console.log(s.name + (s.optional ? ' (optional)' : ''))); return; }
  const only = (argv.find(a => a.startsWith('--only='))?.slice(7) || '').split(',').filter(Boolean);
  const label = argv.find(a => a.startsWith('--label='))?.slice(8) || '';
  const passThrough = argv.filter(a => a.startsWith('--minutes='));
  const chosen = SCENARIOS.filter(s => only.length ? only.includes(s.name) : !s.optional);
  if (!chosen.length) { console.error(`No scenario matches --only=${only.join(',')}`); process.exit(2); }

  const { wipe } = require('./wipe');
  const { seed } = require('./seed');
  const { startPatchedServer } = require('./patched-server');
  const server = await startPatchedServer(BOARDGAME_DIR, PORTS.web);

  const env = {
    ...process.env, E2E_EMULATOR: '1', BASE_URL: `http://localhost:${PORTS.web}`, E2E_PORT: String(PORTS.web + 1),
    TD_EMAIL: TD.email, TD_PASSWORD: TD.password, TEST_TOURNAMENT_ID: 'e2e-emulator'
  };
  PLAYERS.forEach((p, i) => { env[`PLAYER${i + 1}_EMAIL`] = p.email; env[`PLAYER${i + 1}_PASSWORD`] = p.password; });

  const results = [];
  const logsDir = path.join(REPORTS_DIR, 'logs', SLOT > 0 ? `slot${SLOT}` : '');
  fs.mkdirSync(logsDir, { recursive: true });
  try {
    for (const sc of chosen) {
      console.log(`\n${'='.repeat(70)}\n  ${sc.name}\n${'='.repeat(70)}`);
      await wipe();
      await seed();
      const r = await runScript(sc, env, passThrough);
      fs.writeFileSync(path.join(logsDir, `${sc.name}.log`), r.log);
      delete r.log;
      results.push(r);
    }
  } finally {
    server.close();
  }
  // A partial run (--only=...) is a development run: it goes to reports/dev/
  // and does not consume a round number. Only full-suite runs are rounds.
  const partial = only.length > 0;
  const labelText = partial ? `dev run: ${only.join(',')}${label ? ' — ' + label : ''}` : label;
  let file, round = 0, md;
  if (partial) {
    md = renderRoundReport(0, new Date(), results, labelText);
    const devDir = path.join(REPORTS_DIR, 'dev');
    fs.mkdirSync(devDir, { recursive: true });
    file = path.join(devDir, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}${SLOT > 0 ? `-slot${SLOT}` : ''}-${only.join('+')}.md`);
    fs.writeFileSync(file, md);
  } else {
    const w = writeRoundFile(REPORTS_DIR, n => { md = renderRoundReport(n, new Date(), results, labelText); return md; });
    file = w.file; round = w.round;
  }
  fs.writeFileSync(path.join(REPORTS_DIR, SLOT > 0 ? `latest-slot${SLOT}.json` : 'latest.json'), JSON.stringify({ round, partial, results }, null, 2));
  console.log(`\n${md}\nReport: ${path.relative(REPO_ROOT, file).replace(/\\/g, '/')}`);
  process.exitCode = results.some(r => r.fail) ? 1 : 0;
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
module.exports = { writeRoundFile, parseScenarioOutput, renderRoundReport, nextRoundNumber, SCENARIOS };
