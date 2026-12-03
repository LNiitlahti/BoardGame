// prod-smoke.js - Tier 2: tiny, additive smoke run against PRODUCTION.
//
// Only run when the owner asks. Without --yes it prints the read/write estimate
// and exits 0 before puppeteer is even required (no browser, no network).
//
// Rules (hard):
//   - Only ADDS data, inside tournament `E2E-TEST-<YYYY-MM-DD>` (-2, -3 for later runs).
//   - Never deletes anything, never writes to another tournament.
//   - The only other write is what god.html's own link action does: the
//     `assignedTournamentId` of the standing e2e player accounts (PLAYER1..10).
//   - Never creates users or referral codes.
//   - Max 3 runs per day (reports/prod-smoke-runs.json).
//   - Every created path is appended to reports/prod-test-data.md.
//   - Refuses when E2E_EMULATOR is set, or BASE_URL is missing / not https.
//
// USAGE (from BoardGame/):
//   node dev/tests/prod-smoke.js          # dry run: estimate only
//   node dev/tests/prod-smoke.js --yes    # the real production run

const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const YES = argv.includes('--yes');
const HEADED = argv.includes('--headed');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const REPORTS = path.join(REPO_ROOT, 'reports');
const RUNS_FILE = path.join(REPORTS, 'prod-smoke-runs.json');
const DATA_FILE = path.join(REPORTS, 'prod-test-data.md');
const MAX_RUNS_PER_DAY = 3;
const PLAYER_COUNT = 10;
const TEAM_COUNT = 5;

function die(msg) {
  console.error(`\nREFUSED: ${msg}\n`);
  process.exit(1);
}

// 1. Emulator guard first, before anything else is read.
if (process.env.E2E_EMULATOR) {
  die('E2E_EMULATOR is set. prod-smoke.js is the production script and never runs in emulator mode.');
}

require('dotenv').config({ path: path.join(__dirname, '.env.e2e') });
// dotenv does not override an existing var; a stray E2E_EMULATOR in .env.e2e would still be caught here.
if (process.env.E2E_EMULATOR) die('E2E_EMULATOR is set (via .env.e2e).');

const BASE_URL = (process.env.BASE_URL || '').replace(/\/+$/, '');
const TD_EMAIL = process.env.TD_EMAIL;
const TD_PASSWORD = process.env.TD_PASSWORD;

const today = new Date();
const DATE = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

function readRuns() {
  try { return JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8')); } catch { return {}; }
}
const runsToday = Number(readRuns()[DATE] || 0);

// 2. Daily cap.
if (runsToday >= MAX_RUNS_PER_DAY) {
  die(`already ${runsToday} production smoke runs today (${DATE}); max is ${MAX_RUNS_PER_DAY}.`);
}

const runNumber = runsToday + 1;
const TOURNAMENT_ID = `E2E-TEST-${DATE}${runNumber > 1 ? `-${runNumber}` : ''}`;

// 3. Banner + estimate.
const ESTIMATE = {
  writes: [
    ['tournament doc + subcollection seeds', 1],
    ['player link updates (users.assignedTournamentId)', 10],
    ['phase saves', 8],
    ['match docs', 2],
    ['eventLog / actionLog docs', 20],
    ['other (meta, onboarding, registry)', 4]
  ],
  reads: [
    ['logins (11 x 3)', 33],
    ['admin/god page loads (x20)', 100],
    ['TV listener + existence check + uid lookups', 17]
  ]
};
const sum = (rows) => rows.reduce((a, [, n]) => a + n, 0);
const WRITES = sum(ESTIMATE.writes);
const READS = sum(ESTIMATE.reads);

function estimateText() {
  const lines = [];
  lines.push(`Tournament id : ${TOURNAMENT_ID}  (run ${runNumber} of ${MAX_RUNS_PER_DAY} today)`);
  lines.push('Plan          : login TD -> existence check -> setup wizard (5 teams x 2) -> link PLAYER1..10 via god.html');
  lines.push('                -> admin to Matches -> slot 1 to a confirmed result -> view.html check -> endTournamentViaPhase');
  lines.push('Writes allowed: tournaments/' + TOURNAMENT_ID + '/** and users/{standing player}.assignedTournamentId only. No deletes.');
  lines.push('');
  lines.push('Estimate      | count');
  lines.push('--------------+------');
  for (const [k, n] of ESTIMATE.writes) lines.push(`write: ${k.padEnd(48)} ${String(n).padStart(4)}`);
  lines.push(`TOTAL writes  ~ ${WRITES}`);
  for (const [k, n] of ESTIMATE.reads) lines.push(`read : ${k.padEnd(48)} ${String(n).padStart(4)}`);
  lines.push(`TOTAL reads   ~ ${READS}`);
  return lines.join('\n');
}

console.log('='.repeat(72));
console.log(`PRODUCTION RUN against ${BASE_URL || '(BASE_URL missing in .env.e2e)'}`);
console.log('='.repeat(72));
console.log(estimateText());
console.log('');

if (!YES) {
  console.log('Dry run only (no --yes): no browser launched, no network opened.');
  if (!/^https:\/\//i.test(BASE_URL)) {
    console.log('NOTE: BASE_URL in .env.e2e is missing or not https; a --yes run would be refused until it points at the production https site.');
  }
  if (!TD_EMAIL || !TD_PASSWORD) console.log('NOTE: TD_EMAIL / TD_PASSWORD missing from .env.e2e.');
  console.log('Re-run with --yes to go ahead.');
  process.exit(0);
}

// ---- Past this point: real run. Validate everything before touching anything. ----
if (!/^https:\/\//i.test(BASE_URL)) die('BASE_URL in .env.e2e is missing or not https.');
if (!TD_EMAIL || !TD_PASSWORD) die('TD_EMAIL / TD_PASSWORD missing from dev/tests/.env.e2e.');
const PLAYERS_ENV = [];
for (let i = 1; i <= PLAYER_COUNT; i++) {
  const email = process.env[`PLAYER${i}_EMAIL`];
  const password = process.env[`PLAYER${i}_PASSWORD`];
  if (!email || !password) die(`PLAYER${i}_EMAIL/PASSWORD missing from .env.e2e.`);
  PLAYERS_ENV.push({ email, password, envIndex: i });
}

// puppeteer is required only here, after the --yes gate.
const {
  login, gotoTournamentPage, launchBrowser, assert, sleep, screenshot, VIEWPORT
} = require('./e2e-harness');

const SHOT_DIR = 'prod-smoke';
let shotSeq = 0;
const shot = async (page, slug) => {
  shotSeq += 1;
  try { return await screenshot(page, `${String(shotSeq).padStart(2, '0')}-${slug}`, SHOT_DIR); }
  catch (e) { console.log(`  [shot failed] ${slug}: ${e.message}`); }
};
const log = (m) => console.log(m);

const PHASE = { MATCHES: 'Matches', FINISHED: 'Finished' };

function autoAcceptDialogs(page) {
  page.on('dialog', async (d) => {
    log(`    [dialog accepted] ${d.type()}: ${d.message().slice(0, 90)}`);
    try { await d.accept(); } catch { /* handled */ }
  });
}

const flowPhase = (page) => page.$eval('#flowPhaseName', el => el.textContent.trim()).catch(() => null);
const primaryLabel = (page) => page.$eval('#flowPrimaryBtn', el => el.textContent.trim()).catch(() => null);
const primaryDisabled = (page) => page.$eval('#flowPrimaryBtn', el => el.disabled).catch(() => true);

async function isModalOpen(page, id) {
  return page.evaluate((mid) => {
    const m = document.getElementById(mid);
    if (!m) return false;
    if (m.classList.contains('modal-overlay')) return m.classList.contains('active');
    return getComputedStyle(m).display !== 'none';
  }, id);
}

async function resolveFlowConfirm(page) {
  if (!(await isModalOpen(page, 'flowConfirmModal'))) return false;
  const title = await page.$eval('#flowConfirmTitle', el => el.textContent.trim()).catch(() => '');
  log(`    [confirm] ${title}`);
  await page.click('#flowConfirmBtn');
  await sleep(700);
  return true;
}

async function clickPrimary(page) {
  await page.waitForSelector('#flowPrimaryBtn:not([disabled])', { timeout: 15000 });
  const label = await primaryLabel(page);
  await page.click('#flowPrimaryBtn');
  await sleep(600);
  await resolveFlowConfirm(page);
  return label;
}

async function walkToPhase(page, target, maxSteps = 30) {
  for (let step = 0; step < maxSteps; step++) {
    const phase = await flowPhase(page);
    if (phase === target) return phase;
    if (await primaryDisabled(page)) {
      throw new Error(`Flow stuck at "${phase}" heading for "${target}": primary is disabled (no hex placement in smoke run)`);
    }
    const label = await clickPrimary(page);
    const now = await flowPhase(page);
    log(`    ${phase} --[${label}]--> ${now}`);
    if (now === phase) await sleep(800);
  }
  throw new Error(`walkToPhase: never reached "${target}"`);
}

const slotSubPhase = (page, slot) => page.evaluate((s) => {
  const gs = window.gameState || (typeof gameState !== 'undefined' ? gameState : null);
  return gs && gs.currentPhase && gs.currentPhase.slots ? gs.currentPhase.slots[s] : null;
}, slot);

async function confirmAnyOngoingMatch(page, round, slot) {
  const ongoing = await page.evaluate(() => {
    const gs = window.gameState || (typeof gameState !== 'undefined' ? gameState : null);
    return (gs && gs.gameQueue || []).filter(m => m.status === 'ongoing' && !m.isBreak)
      .map(m => ({ id: m.id, matchNumber: m.matchNumber, sides: (m.teams || []).length }));
  });
  if (!ongoing.length) return false;
  const match = ongoing[0];
  const winnerIdx = (round + slot) % Math.max(1, match.sides);
  log(`    confirming match #${match.matchNumber} winner side ${winnerIdx}`);
  await page.evaluate((id) => window.openQuickConfirm(id), match.id);
  await sleep(800);
  await page.evaluate(async (id, idx) => { await window.quickConfirmResult(id, idx); }, match.id, winnerIdx);
  await sleep(1800);
  await resolveFlowConfirm(page);
  await sleep(600);
  return true;
}

// Drive one slot: Auto-Generate -> Open Lobby -> Force Ready -> Start -> Confirm.
// The smoke run stops once slot 1 has a confirmed result (sub-phase 'done' or
// the result recorded); it does not need to play slot 2.
async function runMatchSlot(page, slot, round) {
  log(`  -- slot ${slot} --`);
  for (let guard = 0; guard < 14; guard++) {
    const sub = await slotSubPhase(page, slot);
    if (sub === 'done') { log(`    slot ${slot}: done`); return; }
    const btnSel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
    const btn = await page.$(btnSel);
    if (!btn) {
      if (sub === 'playing' && await confirmAnyOngoingMatch(page, round, slot)) continue;
      await sleep(900);
      continue;
    }
    const label = await page.$eval(btnSel, el => el.textContent.trim());
    const disabled = await page.$eval(btnSel, el => el.disabled);
    if (sub === 'playing' && !/start/i.test(label) && !/done/i.test(label)) {
      if (await confirmAnyOngoingMatch(page, round, slot)) continue;
      await sleep(900);
      continue;
    }
    if (disabled) {
      if (await confirmAnyOngoingMatch(page, round, slot)) continue;
      throw new Error(`slot ${slot} stuck in "${sub}": primary "${label}" disabled with nothing to confirm`);
    }
    log(`    slot ${slot} [${sub}] -> ${label}`);
    await page.click(btnSel);
    await sleep(900);
    if (await isModalOpen(page, 'matchDialog')) {
      await page.click('#matchDialogAddBtn');
      await sleep(1600);
    }
    await resolveFlowConfirm(page);
    await sleep(700);
    if ((await slotSubPhase(page, slot)) === 'playing') await confirmAnyOngoingMatch(page, round, slot);
  }
  throw new Error(`slot ${slot} never reached 'done' (last: ${await slotSubPhase(page, slot)})`);
}

// ---- Report bookkeeping ----
const HEADER = `# Production test data created by Tier 2 smoke runs

Written by \`BoardGame/dev/tests/prod-smoke.js\`. Each run appends one section below.

The standing e2e player accounts (PLAYER1..14 in \`BoardGame/dev/tests/.env.e2e\`) already exist in production and are re-used. No users and no referral codes are ever created by these runs.

Besides documents inside \`tournaments/E2E-TEST-*\`, the only other production write is the one god.html's own link action makes: \`users/{uid}.assignedTournamentId\` of the standing player accounts used.

**Nothing listed here may be deleted without the owner's say-so.** The two archived past tournaments must never be touched.
`;

function appendReport(entry) {
  fs.mkdirSync(REPORTS, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, HEADER);
  fs.appendFileSync(DATA_FILE, entry);
}

function bumpRunCounter() {
  const runs = readRuns();
  runs[DATE] = Number(runs[DATE] || 0) + 1;
  fs.mkdirSync(REPORTS, { recursive: true });
  fs.writeFileSync(RUNS_FILE, JSON.stringify(runs, null, 2) + '\n');
}

function reportEntry({ status, players, notes }) {
  const t = `tournaments/${TOURNAMENT_ID}`;
  const lines = [
    '', `## ${DATE} - ${TOURNAMENT_ID} - ${status}`, '',
    `- Run: ${runNumber} of ${MAX_RUNS_PER_DAY} on ${DATE}; finished ${new Date().toISOString()}`,
    `- Estimate: ~${WRITES} writes, ~${READS} reads`,
    '- Paths touched (all additions, nothing deleted):',
    `  - \`${t}\``, `  - \`${t}/eventLog\``, `  - \`${t}/actionLog\``,
    `  - \`${t}/matches\``, `  - \`${t}/meta\``, `  - \`${t}/onboarding\``,
    '- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `' + TOURNAMENT_ID + '`):'
  ];
  if (players && players.length) {
    for (const p of players) lines.push(`  - \`users/${p.uid}\` (PLAYER${p.envIndex})`);
  } else {
    lines.push('  - (none linked before the run ended)');
  }
  if (notes) lines.push(`- Notes: ${notes}`);
  lines.push('- Reminder: nothing here may be deleted without the owner\'s say-so.', '');
  return lines.join('\n');
}

// ---- Main ----
async function main() {
  const browser = await launchBrowser({
    headless: HEADED ? false : 'new',
    args: [`--window-size=${VIEWPORT.width},${VIEWPORT.height}`],
    protocolTimeout: 300000
  });
  const tdPage = await browser.newPage();
  await tdPage.setViewport(VIEWPORT);
  autoAcceptDialogs(tdPage);
  const pageErrors = [];
  tdPage.on('pageerror', (e) => pageErrors.push(e.message));

  let created = false;
  let linked = [];
  let status = 'ABORTED before creating anything';
  let notes = '';
  let ok = false;

  try {
    await login(tdPage, BASE_URL, TD_EMAIL, TD_PASSWORD);
    log('  TD logged in');

    // Resolve the standing players' uids (read-only), on a stable page.
    await tdPage.goto(`${BASE_URL}/full/home.html`, { waitUntil: 'domcontentloaded' });
    await tdPage.waitForFunction(() => typeof firebase !== 'undefined' && !!window.firebaseDB, { timeout: 20000 });
    await sleep(1200);

    // Existence check: setup.html would silently overwrite an existing doc.
    const exists = await tdPage.evaluate(async (id) => {
      const snap = await firebase.firestore().collection('tournaments').doc(id).get();
      return snap.exists;
    }, TOURNAMENT_ID);
    if (exists) throw new Error(`tournaments/${TOURNAMENT_ID} already exists; aborting (setup would overwrite it)`);
    log(`  tournaments/${TOURNAMENT_ID} does not exist, safe to create`);

    const resolved = await tdPage.evaluate(async (emails) => {
      const db = firebase.firestore();
      const out = {};
      for (const email of emails) {
        const snap = await db.collection('users').where('email', '==', email).limit(1).get();
        if (!snap.empty) {
          const d = snap.docs[0].data();
          out[email] = { uid: snap.docs[0].id, displayName: d.displayName || d.firstName || null };
        }
      }
      return out;
    }, PLAYERS_ENV.map(p => p.email));
    const players = PLAYERS_ENV.map((p) => {
      const hit = resolved[p.email];
      assert(hit && hit.uid, `no users/ doc found for PLAYER${p.envIndex}`);
      return { ...p, uid: hit.uid, name: hit.displayName || `E2ePlayer${p.envIndex}` };
    });
    log(`  ${players.length} standing players resolved`);

    // From here the run counts, even if it fails later.
    bumpRunCounter();

    // Setup wizard (same steps as e2e-full-flow ch2).
    log('  setup wizard');
    await tdPage.goto(`${BASE_URL}/full/setup.html`, { waitUntil: 'domcontentloaded' });
    await tdPage.waitForFunction(() => typeof firebase !== 'undefined' && !!window.firebaseDB, { timeout: 20000 });
    await tdPage.waitForFunction(() => document.querySelectorAll('#gamesGrid .game-card').length > 0, { timeout: 15000 });
    await tdPage.evaluate(() => {
      const cards = document.querySelectorAll('#gamesGrid .game-card');
      for (let i = 0; i < Math.min(3, cards.length); i++) cards[i].click();
    });
    await sleep(300);
    await tdPage.click('#nextBtn'); await sleep(400);

    await tdPage.evaluate((count) => { for (let i = 0; i < count; i++) window.addTeam(); }, TEAM_COUNT);
    await sleep(400);
    await tdPage.evaluate((names) => {
      names.forEach((pair, idx) => {
        window.updateTeam(idx, 'name', pair.teamName);
        window.updateTeam(idx, 'player1', pair.p1);
        window.updateTeam(idx, 'player2', pair.p2);
      });
    }, Array.from({ length: TEAM_COUNT }, (_, i) => ({
      teamName: `E2E Team ${i + 1}`, p1: players[i * 2].name, p2: players[i * 2 + 1].name
    })));
    await sleep(400);
    await shot(tdPage, 'setup-step2-teams');
    await tdPage.click('#nextBtn'); await sleep(600);

    await tdPage.waitForSelector('#roomSetupBoard [data-coord]', { timeout: 15000 });
    await tdPage.evaluate(() => window.loadLocalDefaultRoomsSetup());
    await sleep(600);
    await tdPage.click('#nextBtn'); await sleep(400);
    await tdPage.click('#nextBtn'); await sleep(400);

    await tdPage.type('#tournamentId', TOURNAMENT_ID);
    await tdPage.evaluate(() => { document.getElementById('winCondition').value = '15'; });
    await shot(tdPage, 'setup-step5-summary');
    created = true; // from here the tournament doc may exist
    status = 'FAILED after creating the tournament';
    await tdPage.evaluate(() => window.uploadTournament());
    await tdPage.waitForFunction(
      (tid) => window.location.pathname.endsWith('/admin.html') && window.location.search.includes(tid),
      { timeout: 30000 }, TOURNAMENT_ID
    );
    log(`  tournament created: ${TOURNAMENT_ID}`);
    await tdPage.waitForFunction(() => typeof firebase !== 'undefined' && !!window.firebaseDB, { timeout: 20000 });
    await sleep(2500);
    await shot(tdPage, 'admin-fresh-tournament');

    // Link players via god.html.
    await gotoTournamentPage(tdPage, BASE_URL, 'full/god.html', TOURNAMENT_ID);
    await tdPage.waitForFunction(() => window.godApp && window.godApp.gameState && (window.godApp.gameState.teams || []).length > 0, { timeout: 25000 });
    await tdPage.evaluate(() => window.switchGodTab('teams'));
    await sleep(800);
    await tdPage.evaluate(() => window.loadUnassignedUsers && window.loadUnassignedUsers());
    await sleep(2500);
    const slots = await tdPage.evaluate(() => (window.godApp.gameState.teams || []).map(t => ({
      teamId: t.id, playerIds: (t.players || []).map(p => p.id || p.playerId).filter(Boolean)
    })));
    for (let ti = 0; ti < slots.length; ti++) {
      for (let si = 0; si < slots[ti].playerIds.length; si++) {
        const player = players[ti * 2 + si];
        if (!player) continue;
        await tdPage.evaluate((uid) => window.selectUserForAssignment(uid), player.uid);
        await sleep(250);
        await tdPage.evaluate(
          async (teamId, pid) => { await window.replacePlayerWithUser(teamId, pid); },
          slots[ti].teamId, slots[ti].playerIds[si]
        );
        await sleep(900);
        linked.push(player);
      }
    }
    log(`  linked ${linked.length} accounts`);
    await shot(tdPage, 'god-teams-linked');

    // Admin to Matches, slot 1.
    await gotoTournamentPage(tdPage, BASE_URL, 'full/admin.html', TOURNAMENT_ID);
    await sleep(3000);
    if (await tdPage.$('button[onclick="initializePhaseSystem()"]')) {
      await tdPage.click('button[onclick="initializePhaseSystem()"]');
      await sleep(3000);
    }
    await tdPage.waitForSelector('#flowPrimaryBtn', { timeout: 20000 });
    await walkToPhase(tdPage, PHASE.MATCHES);
    await shot(tdPage, 'admin-matches');
    await runMatchSlot(tdPage, 1, 1);
    await shot(tdPage, 'admin-slot1-done');

    // TV check.
    const viewPage = await browser.newPage();
    await viewPage.setViewport(VIEWPORT);
    autoAcceptDialogs(viewPage);
    await gotoTournamentPage(viewPage, BASE_URL, 'full/view.html', TOURNAMENT_ID);
    await sleep(4000);
    const hf = await viewPage.$eval('#hfPhase', el => el.textContent.trim()).catch(() => null);
    await shot(viewPage, 'view-matches');
    assert(hf && /^matches$/i.test(hf), `view.html #hfPhase expected "Matches", got "${hf}"`);
    log(`  view.html #hfPhase = "${hf}"`);

    // Finish.
    await tdPage.bringToFront();
    await tdPage.evaluate(() => window.endTournamentViaPhase());
    await sleep(3000);
    const finalPhase = await flowPhase(tdPage);
    await shot(tdPage, 'admin-finished');
    assert(finalPhase === PHASE.FINISHED, `expected "${PHASE.FINISHED}", got "${finalPhase}"`);

    ok = true;
    status = 'PASSED';
    log('\n  PASS: production smoke run complete');
  } catch (err) {
    console.error(`\nFAILED: ${err.message}\n${err.stack}`);
    notes = `failure: ${err.message}`;
    try { await shot(tdPage, 'FAIL-admin'); } catch { /* page may be dead */ }
    process.exitCode = 1;
  } finally {
    if (pageErrors.length) notes += `${notes ? '; ' : ''}${pageErrors.length} page error(s)`;
    if (created) appendReport(reportEntry({ status, players: linked, notes }));
    try { await browser.close(); } catch { /* noop */ }
  }
  return ok;
}

main().catch((err) => { console.error(err); process.exit(1); });
