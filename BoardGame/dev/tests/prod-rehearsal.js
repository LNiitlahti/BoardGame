// prod-rehearsal.js - the scripted event rehearsal: every admin path the LAN uses, in ONE
// tournament, so one production run covers them all. Runs in two modes:
//
//   Emulator (Tier 1): under dev/tests/emulator/run-emulator-suite.js --only=rehearsal
//     (E2E_EMULATOR=1, BASE_URL=localhost, no daily cap, no report).
//   Production (Tier 2): BASE_URL=https://boardgame.niitlahti.fi node dev/tests/prod-rehearsal.js --yes
//     Same hard rules as prod-smoke.js: adds data only, inside tournaments/E2E-TEST-<date>-N
//     (plus the standing players' assignedTournamentId via god.html's own link action),
//     never deletes, max 3 runs a day (reports/prod-smoke-runs.json, shared with the smoke
//     run), every run appended to reports/prod-test-data.md. --resume=<tid> continues in an
//     existing test tournament (skips the wizard and linking, does not count as a new run).
//
// What it walks (each a CHECK line; a failed step is recorded and the walk goes on):
//   1  setup wizard (Predecessor 5v5, Age of Empires IV 3v3+2v2, Counter-Strike 2), 5 teams, Win At 200
//   2  god.html right after the wizard, link PLAYER1..10 (timing: KI-11 is emulator-only)
//   3  team.html as PLAYER1: no teammate e-mail (KI-23), team roster present
//   4  TV open; first admin click reaches the TV (timing)
//   5  Spells 1/4: two logged cards (one with the hex picked on the board), one removed
//   6  Challenges: created from the phase-header "Challenge" shortcut (KI-21), two-step dialog,
//      Challenge Game played to a confirmed result, TV shows the challenge card
//   7  Matches: slot 1 result -> toast Undo -> result again (rematch procedure)
//   8  Correct points +1, toolbar Undo
//   9  forced stale save refused, right version saves
//  10  round 2: hex placement with one tile on a side-heart hex; second challenge on that heart
//      hex, played to a result; Matches: 5v5 done card fits the TV (KI-22), 3v3+2v2 pair with
//      "Start both", both halves live on the TV, both confirmed
//  11  round 3 reached, tournament finished, TV shows the end
//
// Output: CHECK PASS/FAIL lines + "SUMMARY rehearsal pass=N fail=M" (suite-inner.js format).

const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const YES = argv.includes('--yes');
const RESUME = (argv.find(a => a.startsWith('--resume=')) || '').slice(9) || null;
const EMU = process.env.E2E_EMULATOR === '1';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const REPORTS = path.join(REPO_ROOT, 'reports');
const RUNS_FILE = path.join(REPORTS, 'prod-smoke-runs.json');
const DATA_FILE = path.join(REPORTS, 'prod-test-data.md');
const MAX_RUNS_PER_DAY = 3;

function die(msg) { console.error(`\nREFUSED: ${msg}\n`); process.exit(1); }

if (!EMU) require('dotenv').config({ path: path.join(__dirname, '.env.e2e') });
const BASE_URL = (process.env.BASE_URL || '').replace(/\/+$/, '');
if (EMU && /niitlahti\.fi/.test(BASE_URL)) die('E2E_EMULATOR is set but BASE_URL points at the production site.');
if (!EMU && !/^https:\/\//i.test(BASE_URL)) die('production mode needs BASE_URL=https://... (or run under the emulator suite).');
const TD_EMAIL = process.env.TD_EMAIL;
const TD_PASSWORD = process.env.TD_PASSWORD;
if (!TD_EMAIL || !TD_PASSWORD) die('TD_EMAIL / TD_PASSWORD missing.');
const PLAYERS_ENV = Array.from({ length: 10 }, (_, i) => ({ email: process.env[`PLAYER${i + 1}_EMAIL`], password: process.env[`PLAYER${i + 1}_PASSWORD`], envIndex: i + 1 }));
if (PLAYERS_ENV.some(p => !p.email || !p.password)) die('PLAYER1..10 EMAIL/PASSWORD missing.');

const today = new Date();
const DATE = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const readRuns = () => { try { return JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8')); } catch { return {}; } };
const runsToday = Number(readRuns()[DATE] || 0);
let runNumber = runsToday + (RESUME ? 0 : 1);
let TID;
if (EMU) TID = RESUME || `e2e-rehearsal-${Date.now()}`;
else {
  if (!YES) {
    console.log(`Dry run. Production rehearsal would create tournaments/E2E-TEST-${DATE}-${runNumber} (run ${runNumber} of ${MAX_RUNS_PER_DAY} today) on ${BASE_URL}.`);
    console.log('Writes: that tournament and its subcollections, plus users/{PLAYER1..10}.assignedTournamentId via god.html. No deletes. Re-run with --yes.');
    process.exit(0);
  }
  if (!RESUME && runsToday >= MAX_RUNS_PER_DAY) die(`already ${runsToday} production runs today (${DATE}); max is ${MAX_RUNS_PER_DAY}.`);
  TID = RESUME || `E2E-TEST-${DATE}-${runNumber}`;
}

const harness = require('./e2e-harness');
const { login, launchBrowser, sleep } = harness;
const flow = require('./emulator/flow.js');
const { PHASE } = flow;
const VIEWPORT = { width: 1920, height: 1080 };
const SHOT_DIR = EMU ? path.join('emulator', 'rehearsal') : 'prod-rehearsal';
let shotSeq = 0;
const shot = async (page, slug) => { shotSeq += 1; try { return await harness.screenshot(page, `${String(shotSeq).padStart(2, '0')}-${slug}`, SHOT_DIR); } catch (e) { console.log(`  [shot failed] ${slug}: ${e.message}`); } };

// ---- checks ----
const checks = { pass: 0, fail: 0, failures: [], notes: [] };
function check(label, cond, detail = '') {
  if (cond) { checks.pass++; console.log(`CHECK PASS ${label}`); }
  else { checks.fail++; checks.failures.push(detail ? `${label}: ${detail}` : label); console.log(`CHECK FAIL ${label} :: ${detail}`); }
  return !!cond;
}
function note(label, detail) { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); checks.notes.push(`${label}: ${d}`); console.log(`NOTE ${label} :: ${d.slice(0, 700)}`); }

const noise = { admin: [], tv: [], player: [] };
const indexErrors = [];
function watch(page, tag) {
  page.on('console', m => { if (m.type() === 'error') noise[tag].push(`[console] ${m.text().slice(0, 200)}`); if (/requires an index/i.test(m.text())) indexErrors.push(`${tag}: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', e => noise[tag].push(`[pageerror] ${String(e.message).slice(0, 200)}`));
  page.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url()) && !/googleapis\.com\/.*commit/.test(r.url())) noise[tag].push(`[http ${r.status()}] ${r.url().slice(0, 120)}`); });
  page.on('dialog', async d => { console.log(`  [dialog ${tag}] ${d.message().slice(0, 100)}`); try { await d.accept(); } catch { /* done */ } });
}
const permissionNoise = () => Object.entries(noise).flatMap(([k, v]) => v.filter(l => /permission|PERMISSION_DENIED|insufficient/i.test(l)).map(l => `${k}: ${l}`));

// ---- page helpers ----
const gs = (page, fn, ...args) => page.evaluate(fn, ...args);
const gotoTournamentPage = async (page, p, tid) => {
  console.log(`  [goto] ${p}`);
  await page.bringToFront();
  await page.goto(`${BASE_URL}/${p}?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.firebase && firebase.apps && firebase.apps.length > 0, { timeout: 30000, polling: 300 });
  if (EMU) { const patched = await page.evaluate(() => window.__E2E_EMULATOR__ === true); if (!patched) throw new Error('SAFETY: page loaded without the emulator patch marker'); }
  await sleep(1500);
};
const adminReady = (page) => page.waitForFunction(() => document.querySelector('button[onclick="initializePhaseSystem()"]') || (document.getElementById('flowPrimaryBtn') && document.getElementById('flowPhaseName')?.textContent.trim() !== '---'), { timeout: 60000, polling: 300 });
const statusTxt = (page) => gs(page, () => document.getElementById('statusMessage')?.textContent.trim() || '');
const queueView = (page) => gs(page, () => (gameState.gameQueue || []).map(m => ({ id: m.id, num: m.matchNumber, game: m.game, status: m.status, slot: m.slot ?? null, challenge: !!m.isChallenge, hex: m.challengeHexCoord || null, sim: !!m.isSimultaneous, sides: (m.teams || []).map(s => (s.playerIds || s.players || []).length) })));
const phaseKey = (page) => gs(page, () => gameState.currentPhase?.phase || gameState.currentPhase?.id || null);
const logs = (page, n) => gs(page, async (id, n) => { const s = await firebase.firestore().collection('tournaments/' + id + '/actionLog').orderBy('sequenceNumber', 'desc').limit(n).get(); return s.docs.map(d => { const x = d.data(); const p = x.payload || x.details || {}; return `${x.sequenceNumber}:${x.action || x.actionType || x.eventType}${p.spellName || p.cardName ? ' ' + (p.spellName || p.cardName) : ''}${p.hexLabel ? ' @' + p.hexLabel : ''}${p.isChallenge ? ' challenge' : ''}`; }); }, TID, n);

let admin, tv;
async function walkTo(label) {
  for (let i = 0; i < 3; i++) {
    try { return await flow.walkToPhase(admin, label); } catch (e) {
      console.log(`  [walk retry ${i + 1}] at "${await flow.phaseName(admin)}" heading for "${label}": ${e.message.slice(0, 160)}`);
      await sleep(2500); await flow.resolveFlowConfirm(admin).catch(() => {});
    }
  }
  throw new Error('walkToPhase failed 3x: ' + label);
}
// Press primary once (through any confirm modal) and report the new label.
async function pressPrimary() { const l = await flow.clickPrimary(admin); await sleep(800); return { pressed: l, now: await flow.phaseName(admin) }; }

async function teams() { return gs(admin, () => (gameState.teams || []).map(t => ({ id: t.id, name: t.name, color: t.color, points: t.points || 0, players: (t.players || []).map(p => ({ id: p.id, name: p.name })) }))); }

// Creates a challenge: header shortcut (KI-21) -> step 1 sides + game -> step 2 teams + hex -> queued.
async function createChallenge({ teamA, teamB, gameId, hexCoord, viaShortcut }) {
  const out = {};
  if (viaShortcut) {
    out.shortcut = await gs(admin, () => { const b = document.querySelector('#phaseExtraControls button.challenge'); if (!b) return { found: false }; b.click(); return { found: true, onclick: b.getAttribute('onclick') }; });
  } else {
    await gs(admin, () => window.openMatchDialog('challenge'));
  }
  await sleep(900);
  out.dialog = await gs(admin, () => ({ open: document.getElementById('matchDialog')?.classList.contains('active'), title: document.getElementById('matchDialogTitle')?.textContent.trim(), addLabel: document.getElementById('matchDialogAddBtn')?.textContent.trim() }));
  if (!out.dialog.open) return out;
  await gs(admin, (a, b, g) => {
    const mk = t => (t.players || []).map(p => ({ id: p.id, name: p.name, originalTeamId: t.id, originalTeamName: t.name, originalTeamColor: t.color }));
    const ta = gameState.teams.find(t => String(t.id) === String(a)); const tb = gameState.teams.find(t => String(t.id) === String(b));
    manualGameSetup.sides = [mk(ta), mk(tb)];
    const sel = document.getElementById('gameType'); if (sel) { if ([...sel.options].some(o => o.value === g)) sel.value = g; else if (sel.options.length) sel.value = sel.options[sel.options.length - 1].value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    window.renderMatchCreationZones();
  }, teamA, teamB, gameId);
  await sleep(500);
  out.step1Status = await gs(admin, () => document.getElementById('matchDialogStatus')?.textContent.trim());
  await gs(admin, () => document.getElementById('matchDialogAddBtn').click()); await sleep(1000);
  out.step2Open = await flow.isModalOpen(admin, 'challengeSetupModal');
  if (!out.step2Open) { out.status = await statusTxt(admin); return out; }
  out.hexOptions = await gs(admin, (a, b) => {
    document.getElementById('challengeSideA1').value = String(a); document.getElementById('challengeSideA1').dispatchEvent(new Event('change'));
    document.getElementById('challengeSideB1').value = String(b); document.getElementById('challengeSideB1').dispatchEvent(new Event('change'));
    return [...document.querySelectorAll('#challengeHexSelect option')].map(o => ({ v: o.value, t: o.textContent.trim() }));
  }, teamA, teamB);
  out.hexChosen = await gs(admin, (want) => { const s = document.getElementById('challengeHexSelect'); if (!s) return null; const opt = [...s.options].find(o => o.value && (!want || o.value === want)); if (opt) { s.value = opt.value; return opt.value; } return ''; }, hexCoord || null);
  const qBefore = (await queueView(admin)).length;
  await gs(admin, () => document.querySelector('#challengeSetupModal button[onclick^="confirmChallengeSetup"]').click()); await sleep(3000);
  await flow.resolveFlowConfirm(admin).catch(() => {});
  const q = await queueView(admin);
  out.queued = q.filter(m => m.challenge && m.status !== 'completed');
  out.added = q.length - qBefore;
  out.status = await statusTxt(admin);
  return out;
}

// Drives the Challenge Game phase: challenge1 slot card Open Lobby -> Force Ready -> Start -> result -> Mark done.
async function playChallengeSlot(slotId, winnerIdx, tag) {
  const out = { labels: [] };
  const sel = `button[onclick="runChallengeSlotPrimaryAction('${slotId}')"]`;
  for (let guard = 0; guard < 14; guard++) {
    const sub = await gs(admin, (s) => gameState.currentPhase?.slots?.[s] ?? null, slotId);
    if (sub === 'done') { out.done = true; break; }
    const live = await gs(admin, () => (gameState.gameQueue || []).filter(m => m.status === 'ongoing' && m.isChallenge).length);
    if (live > 0) {
      if (!out.tvLive) {
        await tv.bringToFront().catch(() => {});
        try { await tv.waitForFunction(() => !!document.querySelector('.dm-live-match-large--challenge'), { timeout: 15000, polling: 300 }); } catch { /* checked below */ }
        out.tvLive = await tv.evaluate(() => ({ card: !!document.querySelector('.dm-live-match-large--challenge'), phase: document.getElementById('hfPhase')?.textContent.trim(), names: [...document.querySelectorAll('.dm-live-match-large--challenge .dm-player-name')].length, stakes: document.querySelector('.dm-live-match-large--challenge .dm-challenge-stakes')?.textContent.trim() || null }));
        await shot(tv, `tv-${tag}-live`); await shot(admin, `admin-${tag}-live`);
        await admin.bringToFront();
      }
      out.pointsBefore = await flow.teamPoints(admin);
      await flow.confirmAnyOngoingMatch(admin, winnerIdx); await sleep(1500);
      out.pointsAfter = await flow.teamPoints(admin);
      continue;
    }
    const btn = await admin.$(sel);
    if (!btn) { await sleep(900); continue; }
    const label = await admin.$eval(sel, el => el.textContent.trim());
    const disabled = await admin.$eval(sel, el => el.disabled);
    if (disabled) { await sleep(900); continue; }
    out.labels.push(`${sub}:${label}`);
    await gs(admin, (s) => document.querySelector(s).click(), sel); await sleep(1000);
    await flow.resolveFlowConfirm(admin).catch(() => {}); await sleep(800);
  }
  return out;
}

// Places the first owed hex credit on a free side-heart hex (so a team holds a heart hex for a challenge).
async function placeOneOnHeart() {
  const owed = await gs(admin, () => (window.pendingHexWins || []).filter(w => (w.teamIds || []).length > 0).map(w => ({ slot: w.slot ?? null, teamIds: w.teamIds.map(String) })));
  if (!owed.length) return { skipped: 'nothing owed' };
  const teamId = owed[0].teamIds[0];
  const coord = await gs(admin, () => { const h = [...document.querySelectorAll('#hexBoard [data-coord]')].find(h => !h.classList.contains('occupied') && h.classList.contains('side-heart')); return h ? h.dataset.coord : null; });
  if (!coord) return { skipped: 'no free side-heart hex' };
  await gs(admin, (c) => window.handleHexClick(c), coord); await sleep(900);
  const clicked = await gs(admin, (tid) => { const btns = [...document.querySelectorAll('#teamPickerOptions .team-picker-btn')]; const t = btns.find(b => (b.getAttribute('onclick') || '').includes(`, ${tid})`)) || btns.find(b => b.querySelector('.pending-badge')); if (!t) return false; t.click(); return true; }, teamId);
  await sleep(800);
  const title = await gs(admin, () => document.getElementById('flowConfirmModal')?.classList.contains('active') ? document.getElementById('flowConfirmTitle')?.textContent.trim() : null);
  if (title) { await admin.click('#flowConfirmBtn'); await sleep(1800); }
  await gs(admin, () => window.closeTeamPicker && window.closeTeamPicker()); await sleep(600);
  const control = await gs(admin, () => ({ ...(gameState.heartHexControl || {}) }));
  return { teamId, coord, clicked, confirmTitle: title, heartHexControl: control, owner: control[coord] ?? null };
}

// TV: does every roster column of the dual matches layout fit inside its panel? (KI-22)
async function tvRosterFit() {
  return tv.evaluate(() => [...document.querySelectorAll('.dm-matches-dual .dm-dual-ready-side')].map(s => {
    const panel = s.closest('.dm-dual-slot-panel'); const rows = [...s.querySelectorAll('.dm-dual-ready-row')]; const last = rows[rows.length - 1];
    const pb = panel ? panel.getBoundingClientRect().bottom : 0; const lb = last ? last.getBoundingClientRect().bottom : 0;
    return { rows: rows.length, lastBottom: Math.round(lb), panelBottom: Math.round(pb), fits: !!last && lb <= pb };
  }));
}

// Round-2 slot 2: Auto-Generate must offer the 3v3+2v2 pair ("Add both"); if the rotation gives a 5v5, force the pair.
async function queuePairInSlot(slot) {
  const out = {};
  const sel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
  const label = await admin.$eval(sel, el => el.textContent.trim()).catch(() => null);
  out.slotLabel = label;
  if (!/auto-generate/i.test(label || '')) return { ...out, skipped: 'slot primary is not Auto-Generate' };
  const before = (await queueView(admin)).length;
  await gs(admin, (s) => document.querySelector(s).click(), sel); await sleep(1500);
  out.pairMode = await gs(admin, () => document.getElementById('matchDialog')?.classList.contains('active') && document.getElementById('autoMatchContent')?.hidden === false);
  out.addLabel = await gs(admin, () => document.getElementById('matchDialogAddBtn')?.textContent.trim());
  if (out.pairMode) {
    await gs(admin, () => document.getElementById('matchDialogAddBtn').click()); await sleep(2000);
  } else {
    out.forced = true;
    await gs(admin, () => window.closeMatchDialog()); await sleep(500);
    await gs(admin, async () => {
      if (!smartMatchGenerator) smartMatchGenerator = new SmartMatchGenerator(gameState);
      smartMatchGenerator.gameState = gameState; smartMatchGenerator.rebuildFromQueue();
      const idx = smartMatchGenerator.gameRotation.games.findIndex(g => g.format === '3v3+2v2');
      if (idx < 0) throw new Error('no 3v3+2v2 game in the rotation');
      smartMatchGenerator.gameRotation.currentIndex = idx; smartMatchGenerator.gameRotation.currentRepeat = 0;
      const result = smartMatchGenerator._generateFromCurrentState();
      pendingAutoMatch = { result, gameName: getGameDisplayName(result.gameId) };
      await window.confirmAutoMatch();
    }); await sleep(2000);
  }
  await flow.resolveFlowConfirm(admin).catch(() => {});
  const q = await queueView(admin);
  out.added = q.slice(before);
  return out;
}

// Plays the pair in a slot: Open Lobby -> Force Ready -> "Start both" -> two live on the TV -> confirm both -> done.
async function playPairSlot(slot) {
  const out = { labels: [] };
  const sel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
  for (let guard = 0; guard < 16; guard++) {
    const sub = await gs(admin, (s) => gameState.currentPhase?.slots?.[s] ?? null, slot);
    if (sub === 'done') { out.done = true; break; }
    const live = await gs(admin, () => (gameState.gameQueue || []).filter(m => m.status === 'ongoing' && !m.isBreak).map(m => ({ num: m.matchNumber, sides: (m.teams || []).map(s => (s.playerIds || s.players || []).length) })));
    if (live.length) {
      if (!out.liveSeen) {
        out.liveSeen = live;
        await tv.bringToFront().catch(() => {});
        try { await tv.waitForFunction(() => document.querySelectorAll('.dm-matches-dual .dm-dual-live-match').length >= 2, { timeout: 15000, polling: 300 }); } catch { /* checked below */ }
        out.tv = await tv.evaluate(() => ({ liveCards: document.querySelectorAll('.dm-matches-dual .dm-dual-live-match').length, phase: document.getElementById('hfPhase')?.textContent.trim(), formats: [...document.querySelectorAll('.dm-matches-dual .dm-dual-game-name')].map(e => e.textContent.trim()), liveMarked: document.querySelectorAll('.dm-matches-dual .dm-dual-live-tag--live').length }));
        out.tvFit = await tvRosterFit();
        await shot(tv, 'tv-pair-live'); await shot(admin, 'admin-pair-live');
        await admin.bringToFront();
      }
      await flow.confirmAnyOngoingMatch(admin, live[0].num % 2); await sleep(1500);
      continue;
    }
    const btn = await admin.$(sel);
    if (!btn) { await sleep(900); continue; }
    const label = await admin.$eval(sel, el => el.textContent.trim());
    if (await admin.$eval(sel, el => el.disabled)) { await sleep(900); continue; }
    out.labels.push(`${sub}:${label}`);
    if (/start both/i.test(label)) out.startBothOffered = true;
    await gs(admin, (s) => document.querySelector(s).click(), sel); await sleep(1200);
    await flow.resolveFlowConfirm(admin).catch(() => {}); await sleep(800);
    if (/start both/i.test(label)) { await sleep(1500); out.liveAfterStart = await gs(admin, () => (gameState.gameQueue || []).filter(m => m.status === 'ongoing' && !m.isBreak).length); }
  }
  return out;
}

// ---- report bookkeeping (production only) ----
function bumpRunCounter() { const runs = readRuns(); runs[DATE] = Number(runs[DATE] || 0) + 1; fs.mkdirSync(REPORTS, { recursive: true }); fs.writeFileSync(RUNS_FILE, JSON.stringify(runs, null, 2) + '\n'); }
function appendReport({ status, players }) {
  const t = `tournaments/${TID}`;
  const lines = ['', `## ${DATE} - ${TID} - rehearsal ${status}`, '',
    `- Run: ${runNumber} of ${MAX_RUNS_PER_DAY} on ${DATE} (dev/tests/prod-rehearsal.js${RESUME ? ', resumed' : ''}); finished ${new Date().toISOString()}`,
    `- Checks: ${checks.pass} passed, ${checks.fail} failed${checks.failures.length ? '; failures: ' + checks.failures.map(f => f.slice(0, 160)).join(' | ') : ''}`,
    '- Paths touched (all additions, nothing deleted):', ...['', '/eventLog', '/actionLog', '/matches', '/meta', '/onboarding'].map(s => `  - \`${t}${s}\``),
    `- Player docs whose \`assignedTournamentId\` was changed by the god.html link (set to \`${TID}\`):`,
    ...(players.length ? players.map(p => `  - \`users/${p.uid}\` (PLAYER${p.envIndex})`) : [RESUME ? '  - (resumed run: see the earlier section for this tournament)' : '  - (none linked before the run ended)']),
    '- Reminder: nothing here may be deleted without the owner\'s say-so.', ''];
  fs.appendFileSync(DATA_FILE, lines.join('\n'));
}

// ---- main ----
(async () => {
  const launchArgs = [`--window-size=${VIEWPORT.width},${VIEWPORT.height}`];
  if (EMU) { const { emulatorChromeArgs } = require('./emulator/browser'); launchArgs.push(...emulatorChromeArgs()); }
  const browser = await launchBrowser({ args: launchArgs, protocolTimeout: 300000 });
  admin = await browser.newPage(); await admin.setViewport(VIEWPORT); watch(admin, 'admin');
  let linked = []; let created = false; let status = 'FAILED';
  const T = {};
  try {
    // 0. login, existence check, players
    const t0 = Date.now();
    await login(admin, BASE_URL, TD_EMAIL, TD_PASSWORD);
    await admin.goto(`${BASE_URL}/full/home.html`, { waitUntil: 'domcontentloaded' });
    await admin.waitForFunction(() => window.firebase && window.firebaseDB && firebase.auth().currentUser, { timeout: 20000, polling: 300 });
    T.loginMs = Date.now() - t0;
    const exists = await gs(admin, async id => (await firebase.firestore().collection('tournaments').doc(id).get()).exists, TID);
    if (RESUME ? !exists : exists) throw new Error(`${TID} ${exists ? 'already exists' : 'does not exist'}`);
    const resolved = await gs(admin, async (emails) => { const db = firebase.firestore(); const out = {}; for (const email of emails) { const s = await db.collection('users').where('email', '==', email).limit(1).get(); if (!s.empty) { const d = s.docs[0].data(); out[email] = { uid: s.docs[0].id, name: d.displayName || d.firstName || null }; } } return out; }, PLAYERS_ENV.map(p => p.email));
    const players = PLAYERS_ENV.map((p, i) => ({ ...p, uid: resolved[p.email]?.uid, name: resolved[p.email]?.name || `E2ePlayer${i + 1}` }));
    check('0 standing players resolved', players.every(p => p.uid), `${players.filter(p => p.uid).length}/10`);
    if (!players.every(p => p.uid)) throw new Error('players missing');

    if (!RESUME) {
      if (!EMU) bumpRunCounter();
      // 1. wizard
      await admin.goto(`${BASE_URL}/full/setup.html`, { waitUntil: 'domcontentloaded' });
      await admin.waitForFunction(() => window.firebase && window.firebaseDB && document.querySelectorAll('#gamesGrid .game-card').length > 0, { timeout: 20000, polling: 300 });
      const picked = await gs(admin, () => {
        const want = ['Predecessor', 'Age of Empires IV', 'Counter-Strike 2'];
        for (const c of document.querySelectorAll('#gamesGrid .game-card.selected')) c.click();
        const got = [];
        for (const name of want) { const c = [...document.querySelectorAll('#gamesGrid .game-card')].find(x => x.querySelector('.game-name')?.textContent.trim() === name); if (c) { c.click(); got.push(name); } }
        return got;
      });
      await sleep(300); await admin.click('#nextBtn'); await sleep(400);
      await gs(admin, () => { for (let i = 0; i < 5; i++) window.addTeam(); }); await sleep(400);
      await gs(admin, (names) => names.forEach((p, i) => { window.updateTeam(i, 'name', p.t); window.updateTeam(i, 'player1', p.a); window.updateTeam(i, 'player2', p.b); }),
        Array.from({ length: 5 }, (_, i) => ({ t: `Reh Team ${i + 1}`, a: players[i * 2].name, b: players[i * 2 + 1].name })));
      await sleep(400); await admin.click('#nextBtn'); await sleep(600);
      await admin.waitForSelector('#roomSetupBoard [data-coord]', { timeout: 15000 });
      await gs(admin, () => window.loadLocalDefaultRoomsSetup()); await sleep(600);
      await admin.click('#nextBtn'); await sleep(400); await admin.click('#nextBtn'); await sleep(400);
      await admin.type('#tournamentId', TID);
      await gs(admin, () => { document.getElementById('winCondition').value = '200'; });
      await shot(admin, 'wizard-summary');
      created = true;
      const tUp = Date.now();
      await gs(admin, () => window.uploadTournament());
      await admin.waitForFunction((tid) => location.pathname.endsWith('/admin.html') && location.search.includes(tid), { timeout: 30000, polling: 300 }, TID);
      T.wizardRedirectMs = Date.now() - tUp;
      await adminReady(admin);
      T.adminReadyMs = Date.now() - tUp;
      check('1 wizard: three games picked', picked.length === 3, picked.join(','));
      check('1 wizard -> admin.html ready under 10 s', T.adminReadyMs < 10000, `${T.adminReadyMs} ms`);
      await shot(admin, 'admin-after-wizard');

      // 2. god.html right after the wizard (same tab in production; fresh context in the emulator, KI-11)
      const tGod = Date.now();
      let godPage = admin;
      if (EMU) { const ctx = await browser.createBrowserContext(); godPage = await ctx.newPage(); await godPage.setViewport(VIEWPORT); await login(godPage, BASE_URL, TD_EMAIL, TD_PASSWORD); }
      await gotoTournamentPage(godPage, 'full/god.html', TID);
      await godPage.waitForFunction(() => window.godApp && window.godApp.gameState && (window.godApp.gameState.teams || []).length > 0, { timeout: 90000, polling: 300 });
      T.godLoadMs = Date.now() - tGod;
      await gs(godPage, () => window.switchGodTab('teams')); await sleep(800);
      await gs(godPage, () => window.loadUnassignedUsers && window.loadUnassignedUsers()); await sleep(2500);
      const slots = await gs(godPage, () => (window.godApp.gameState.teams || []).map(t => ({ teamId: t.id, playerIds: (t.players || []).map(p => p.id || p.playerId).filter(Boolean) })));
      for (let ti = 0; ti < slots.length; ti++) for (let si = 0; si < slots[ti].playerIds.length; si++) {
        const p = players[ti * 2 + si]; if (!p) continue;
        await gs(godPage, (uid) => window.selectUserForAssignment(uid), p.uid); await sleep(250);
        await gs(godPage, async (teamId, pid) => { await window.replacePlayerWithUser(teamId, pid); }, slots[ti].teamId, slots[ti].playerIds[si]); await sleep(900);
        linked.push(p);
      }
      check('2 god.html loaded after the wizard', true, `${T.godLoadMs} ms${EMU ? ' (fresh context)' : ' (same tab)'}`);
      check('2 ten players linked', linked.length === 10, `${linked.length}/10`);
      await shot(godPage, 'god-linked');
      if (godPage !== admin) await godPage.browserContext().close().catch(() => {});
    } else note('1-2 resumed', { tid: TID });

    // 3. team.html as PLAYER1 (KI-23)
    try {
      const ctx = await browser.createBrowserContext(); const pl = await ctx.newPage(); await pl.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); watch(pl, 'player');
      await login(pl, BASE_URL, players[0].email, players[0].password);
      await gotoTournamentPage(pl, 'full/team.html', TID); await sleep(4000);
      const team = await gs(pl, () => ({ mates: [...document.querySelectorAll('.teammate-item')].map(e => e.textContent.replace(/\s+/g, ' ').trim()), emailLines: document.querySelectorAll('.teammate-id').length, anyAt: [...document.querySelectorAll('.teammate-item')].some(e => /@/.test(e.textContent)), title: document.title }));
      check('3 team.html lists the roster for PLAYER1', team.mates.length >= 2, JSON.stringify(team.mates).slice(0, 200));
      check('3 team.html shows no teammate e-mail (KI-23)', team.emailLines === 0 && !team.anyAt, JSON.stringify(team).slice(0, 300));
      await shot(pl, 'team-page-player1');
      await ctx.close().catch(() => {});
    } catch (e) { check('3 team.html as PLAYER1', false, e.message.slice(0, 200)); }

    // 4. TV + first admin click
    tv = await browser.newPage(); await tv.setViewport(VIEWPORT); watch(tv, 'tv');
    await gotoTournamentPage(tv, 'full/view.html', TID); await sleep(5000);
    const tvPhase = () => tv.$eval('#hfPhase', el => el.textContent.trim()).catch(() => null);
    const tvBefore = await tvPhase();
    await gotoTournamentPage(admin, 'full/admin.html', TID);
    await adminReady(admin); await sleep(2500);
    if (await admin.$('button[onclick="initializePhaseSystem()"]')) { await gs(admin, () => window.initializePhaseSystem()); await sleep(3000); }
    await admin.waitForSelector('#flowPrimaryBtn', { timeout: 20000 });
    if ((await flow.phaseName(admin)) === PHASE.SETUP) {
      const tClick = Date.now();
      const label = await flow.clickPrimary(admin);
      let tvMs = null;
      try { await tv.waitForFunction((b) => (document.getElementById('hfPhase')?.textContent.trim() || '') !== b, { timeout: 30000, polling: 100 }, tvBefore); tvMs = Date.now() - tClick; } catch { /* timeout */ }
      T.firstClickToTvMs = tvMs;
      check('4 first admin click reaches the TV under 5 s', tvMs !== null && tvMs < 5000, `${label}: ${tvMs === null ? 'TIMEOUT 30 s' : tvMs + ' ms'} (${tvBefore} -> ${await tvPhase()})`);
    } else note('4 first click skipped', `phase is ${await flow.phaseName(admin)}`);
    await shot(tv, 'tv-after-first-click');

    // 5. spell log in Spells 1/4
    if ([PHASE.SETUP, PHASE.VP, PHASE.HEX_SCORING, PHASE.HEX1].includes(await flow.phaseName(admin))) await walkTo(PHASE.SPELL1);
    const tms = await teams();
    if ((await flow.phaseName(admin)) === PHASE.SPELL1) {
      try {
        const barOpen = () => gs(admin, () => getComputedStyle(document.getElementById('spellLogBar')).display !== 'none');
        const autoOpened = await barOpen();
        if (!autoOpened) { await gs(admin, () => toggleSpellLogBar()); await sleep(800); }
        const logSpell = async (name, withHex) => {
          await gs(admin, id => selectSpellLogTeam(id), tms[0].id); await sleep(400);
          await gs(admin, (n, t) => { document.getElementById('spellLogSpellInput').value = n; document.getElementById('spellLogTargetSelect').value = String(t); document.getElementById('spellLogPointsInput').value = '1'; }, name, tms[1].id);
          let hex = null;
          if (withHex) {
            await gs(admin, () => spellLogPickHex()); await sleep(800);
            const coord = await gs(admin, () => { const e = [...document.querySelectorAll('#hexBoard [data-coord]')].find(h => !h.classList.contains('occupied')); return e ? e.dataset.coord : null; });
            if (coord) { await gs(admin, c => handleHexClick(c), coord); await sleep(1500); const title = await gs(admin, () => document.getElementById('flowConfirmTitle')?.textContent.trim()); await gs(admin, () => { const b = document.getElementById('flowConfirmBtn'); if (b) b.click(); }); await sleep(1200); hex = { coord, confirmTitle: title, chip: await gs(admin, () => document.getElementById('spellLogHexChipText')?.textContent.trim() || null) }; }
          }
          await gs(admin, () => { const b = document.querySelector('#spellLogBar .spell-log-add'); if (b) b.click(); }); await sleep(3500);
          return { hex, status: await statusTxt(admin), barOpenAfter: await barOpen(), entries: await gs(admin, () => ({ rendered: document.querySelectorAll('#spellLogEntries .remove-btn').length, stored: (gameState.spellWindowLog || []).length })) };
        };
        const s1 = await logSpell('Rehearsal card A', true);
        const s2 = await logSpell('Rehearsal card B', false);
        const before = s2.entries;
        await gs(admin, () => { const b = document.querySelector('#spellLogEntries .remove-btn'); if (b) b.click(); }); await sleep(1500); await flow.resolveFlowConfirm(admin).catch(() => {}); await sleep(2500);
        const after = await gs(admin, () => ({ rendered: document.querySelectorAll('#spellLogEntries .remove-btn').length, stored: (gameState.spellWindowLog || []).length }));
        await shot(admin, 'spell-log');
        await gs(admin, () => toggleSpellLogBar()).catch(() => {});
        check('5 spell log: card with a hex picked on the board', !!s1.hex && /right hex/i.test(s1.hex.confirmTitle || '') && !!s1.hex.chip, JSON.stringify(s1).slice(0, 250));
        check('5 spell log opens by itself in the spell window and stays open after a card', autoOpened && s1.barOpenAfter && s2.barOpenAfter, `auto ${autoOpened}, after A ${s1.barOpenAfter}, after B ${s2.barOpenAfter}`);
        check('5 spell log: two cards logged and listed, one removed', before.rendered === 2 && before.stored === 2 && after.rendered === 1 && after.stored === 1, `before ${JSON.stringify(before)}, after ${JSON.stringify(after)}; ${s2.status}`);
        note('5 action log', await logs(admin, 4));
      } catch (e) { check('5 spell log', false, e.message.slice(0, 200)); }
    } else note('5 spell log skipped', `phase is ${await flow.phaseName(admin)}`);

    // 6. challenge round 1: header shortcut -> dialog -> queued -> Challenge Game played
    await walkTo(PHASE.CHALLENGES);
    try {
      const c = await createChallenge({ teamA: tms[0].id, teamB: tms[1].id, gameId: 'cs2', viaShortcut: true });
      check('6 Challenges header shortcut opens the challenge dialog (KI-21)', c.shortcut?.found && c.dialog?.open && /challenge/i.test(c.dialog.title || ''), JSON.stringify({ shortcut: c.shortcut, dialog: c.dialog }).slice(0, 250));
      check('6 challenge queued in slot challenge1', c.added === 1 && c.queued.length === 1 && c.queued[0].slot === 'challenge1', JSON.stringify({ added: c.added, queued: c.queued, status: c.status, step1: c.step1Status, step2: c.step2Open }).slice(0, 300));
      await shot(admin, 'challenge1-queued');
      const p1 = await pressPrimary();
      const p2 = (p1.now === PHASE.CHALLENGE_GAME) ? p1 : await pressPrimary();
      check('6 flow goes Challenges -> Spells 2/4 -> Challenge Game', p2.now === PHASE.CHALLENGE_GAME, JSON.stringify([p1, p2]));
      if (p2.now === PHASE.CHALLENGE_GAME) {
        const play = await playChallengeSlot('challenge1', 0, 'challenge1');
        const winner = String(tms[0].id);
        const gained = play.pointsBefore && play.pointsAfter ? (play.pointsAfter[winner].points - play.pointsBefore[winner].points) : null;
        const hist = await gs(admin, () => { const h = (gameState.gameHistory || []); const e = h[h.length - 1]; return e ? { isChallenge: !!e.isChallenge, slot: e.slot ?? null, winningSide: e.winningSide ?? null } : null; });
        check('6 TV shows the challenge card while it is live', !!play.tvLive?.card && play.tvLive.names >= 4, JSON.stringify(play.tvLive));
        check('6 challenge played to a result, slot done', play.done === true, JSON.stringify(play.labels));
        check('6 challenge result recorded as a challenge, no points awarded (rulebook 7)', hist?.isChallenge === true && gained === 0, `history ${JSON.stringify(hist)}; team ${winner} ${gained === null ? '?' : (gained >= 0 ? '+' : '') + gained} points`);
        const after = await walkTo(PHASE.MATCHES);
        check('6 flow continues to Matches after the challenge', after === PHASE.MATCHES, after);
        note('6 action log', await logs(admin, 5));
      }
    } catch (e) { check('6 challenge round 1', false, e.message.slice(0, 220)); }
    if ((await flow.phaseName(admin)) !== PHASE.MATCHES) await walkTo(PHASE.MATCHES);

    // 7. slot 1 result -> Undo -> result again
    try {
      await flow.startFirstMatch(admin);
      const pBefore = await flow.teamPoints(admin);
      await flow.confirmAnyOngoingMatch(admin, 0); await sleep(1500);
      const toastActions = await gs(admin, () => [...document.querySelectorAll('#statusMessage .status-action')].map(b => b.textContent.trim()));
      const pAfterConfirm = await flow.teamPoints(admin);
      const undoClicked = await gs(admin, () => { const b = [...document.querySelectorAll('#statusMessage .status-action')].find(x => /Undo/i.test(x.textContent)); if (b) { b.click(); return true; } return false; });
      await sleep(1500);
      await gs(admin, () => { const m = document.getElementById('undoPreviewModal'); if (typeof confirmUndoAction === 'function' && m && getComputedStyle(m).display !== 'none') confirmUndoAction(); });
      if (await flow.isModalOpen(admin, 'undoConfirmModal')) await admin.click('#undoConfirmModal .btn.danger');
      await sleep(3500);
      const pAfterUndo = await flow.teamPoints(admin);
      const liveAgain = await gs(admin, () => (gameState.gameQueue || []).filter(m => m.status === 'ongoing' && !m.isBreak).length);
      await shot(admin, 'after-result-undo');
      await flow.confirmAnyOngoingMatch(admin, 0); await sleep(1500);
      const pAfterReconfirm = await flow.teamPoints(admin);
      const tot = tp => Object.values(tp).reduce((n, t) => n + t.points, 0);
      check('7 result toast offers Undo', toastActions.some(a => /undo/i.test(a)) && undoClicked, JSON.stringify(toastActions));
      check('7 Undo restores points and puts the match back live', liveAgain === 1 && tot(pAfterUndo) === tot(pBefore), `before ${tot(pBefore)}, after confirm ${tot(pAfterConfirm)}, after undo ${tot(pAfterUndo)}, live ${liveAgain}`);
      check('7 result confirmed again', tot(pAfterReconfirm) === tot(pAfterConfirm) && tot(pAfterReconfirm) > tot(pBefore), `reconfirm ${tot(pAfterReconfirm)}`);
    } catch (e) { check('7 result -> Undo -> result', false, e.message.slice(0, 220)); }

    // 8. correct points + toolbar undo
    try {
      const tA = tms[0].id;
      const p0 = (await flow.teamPoints(admin))[String(tA)].points;
      await gs(admin, id => openTeamDetails(id), tA); await sleep(1200);
      await gs(admin, () => { const d = document.querySelector('#teamDetailsModal details'); if (d) d.open = true; });
      const adj = await gs(admin, id => { const b = document.querySelector(`#teamDetailsModal button[onclick^="adjustTeamPoints(${id}, 1"]`); if (b) { b.click(); return true; } return false; }, tA);
      await sleep(3000); await gs(admin, () => closeTeamDetails()).catch(() => {});
      const p1 = (await flow.teamPoints(admin))[String(tA)].points;
      await admin.click('#undoLastActionBtn').catch(() => {}); await sleep(2000);
      await gs(admin, () => confirmUndoAction()).catch(() => {});
      if (await flow.isModalOpen(admin, 'undoConfirmModal')) await admin.click('#undoConfirmModal .btn.danger');
      await sleep(3000);
      const p2 = (await flow.teamPoints(admin))[String(tA)].points;
      check('8 Correct points +1 then toolbar Undo', adj && p1 === p0 + 1 && p2 === p0, `${p0} -> ${p1} -> ${p2}`);
    } catch (e) { check('8 correct points', false, e.message.slice(0, 200)); }

    // 9. stale save refused
    try {
      const serverVer = () => gs(admin, async id => (await firebase.firestore().doc('tournaments/' + id).get()).data().stateVersion, TID);
      const v0 = await serverVer();
      await gs(admin, () => { gameState.stateVersion = (gameState.stateVersion || 1) - 1; });
      const staleRet = await gs(admin, () => saveGameState()); await sleep(1500);
      const staleStatus = await statusTxt(admin); const v1 = await serverVer();
      await gs(admin, v => { gameState.stateVersion = v; }, v1);
      const okRet = await gs(admin, () => saveGameState()); await sleep(1500);
      const v2 = await serverVer();
      check('9 stale save refused with a notice, right version saves', staleRet === false && v1 === v0 && /not saved|another device/i.test(staleStatus) && okRet === true && v2 === v1 + 1, `stale ${staleRet} "${staleStatus}" v ${v0}->${v1}; ok ${okRet} v ${v2}`);
    } catch (e) { check('9 stale save', false, e.message.slice(0, 200)); }

    // 10. round 1 end -> round 2: heart-hex placement, challenge on it, 5v5 card fit, 3v3+2v2 pair
    try {
      await flow.resolveAllMatchSlots(admin, 1);
      const reached = await walkTo(PHASE.ROUND_END);
      const round = await gs(admin, () => gameState.currentPhase?.roundNumber);
      check('10 round 1 ended, round 2 reached', round === 2, `reached "${reached}", round ${round}`);
      await shot(tv, 'tv-round2');
      await walkTo(PHASE.HEX1);
      const heart = await placeOneOnHeart();
      note('10 heart hex placement', heart);
      await walkTo(PHASE.CHALLENGES);
      const owner = heart.owner != null ? String(heart.owner) : null;
      const other = tms.find(t => String(t.id) !== owner) || tms[1];
      const c2 = await createChallenge({ teamA: owner ? tms.find(t => String(t.id) === owner).id : tms[2].id, teamB: owner ? other.id : tms[3].id, gameId: 'predecessor', hexCoord: heart.coord, viaShortcut: false });
      check('10 round-2 challenge created on a heart hex', c2.added === 1 && (!owner || c2.hexChosen === heart.coord), JSON.stringify({ owner, hexOptions: c2.hexOptions, chosen: c2.hexChosen, queued: c2.queued }).slice(0, 300));
      await shot(admin, 'challenge2-queued');
      let p = await pressPrimary(); if (p.now !== PHASE.CHALLENGE_GAME) p = await pressPrimary();
      if (p.now === PHASE.CHALLENGE_GAME) {
        const play = await playChallengeSlot('challenge1', 1, 'challenge2');
        check('10 round-2 challenge played to a result', play.done === true && !!play.tvLive?.card, JSON.stringify({ labels: play.labels, tv: play.tvLive }).slice(0, 300));
      } else check('10 round-2 Challenge Game phase reached', false, JSON.stringify(p));
      await walkTo(PHASE.MATCHES);
      // slot 1: the 5v5, then measure its done card on the TV (KI-22)
      await flow.runMatchSlot(admin, 1, 0);
      await tv.bringToFront().catch(() => {}); await sleep(2500);
      const fit1 = await tvRosterFit();
      await shot(tv, 'tv-5v5-done-card');
      await admin.bringToFront();
      check('10 TV: every roster row of the done 5v5 card fits its panel (KI-22)', fit1.length > 0 && fit1.every(f => f.fits) && fit1.some(f => f.rows === 5), JSON.stringify(fit1));
      // slot 2: the 3v3+2v2 pair
      const q = await queuePairInSlot(2);
      check('10 Auto-Generate offers the 3v3+2v2 pair ("Add both")', q.pairMode === true && /add both/i.test(q.addLabel || '') && q.added.length === 2 && q.added.every(m => m.sim), JSON.stringify(q).slice(0, 300));
      const pair = await playPairSlot(2);
      check('10 slot card offers "Start both" and both halves go live', pair.startBothOffered === true && pair.liveAfterStart === 2, JSON.stringify({ labels: pair.labels, live: pair.liveAfterStart }).slice(0, 300));
      check('10 TV shows both halves of the pair live', pair.tv?.liveMarked === 2, JSON.stringify(pair.tv));
      check('10 TV: pair rosters fit their panel', !!pair.tvFit && pair.tvFit.every(f => f.fits), JSON.stringify(pair.tvFit));
      check('10 both halves confirmed, slot 2 done', pair.done === true, JSON.stringify(pair.labels));
      await sleep(2500); const fit2 = await tvRosterFit(); await shot(tv, 'tv-round2-matches-done');
      check('10 TV: all done cards fit (5v5 + pair)', fit2.length > 0 && fit2.every(f => f.fits), JSON.stringify(fit2));
    } catch (e) { check('10 round 2', false, e.message.slice(0, 220)); await shot(admin, 'FAIL-round2'); }

    // 11. round 3, finish
    try {
      if ((await flow.phaseName(admin)) === PHASE.MATCHES) await flow.resolveAllMatchSlots(admin, 0);
      const reached = await walkTo(PHASE.ROUND_END);
      const round = await gs(admin, () => gameState.currentPhase?.roundNumber);
      check('11 round 3 reached', round === 3, `reached "${reached}", round ${round}`);
      const adminPts = await flow.teamPoints(admin);
      await gs(admin, () => window.endTournamentViaPhase()); await sleep(4000);
      await flow.resolveFlowConfirm(admin); await sleep(4000);
      const tvEnd = await tv.evaluate(() => ({ phase: document.getElementById('hfPhase')?.textContent.trim(), winnerText: /winner|voittaja|champion|tournament end/i.test(document.body.innerText) }));
      await shot(admin, 'admin-finished'); await shot(tv, 'tv-finished');
      check('11 tournament finished', (await flow.phaseName(admin)) === PHASE.FINISHED, await flow.phaseName(admin));
      check('11 TV shows the end', tvEnd.winnerText || /finish|end/i.test(tvEnd.phase || ''), JSON.stringify(tvEnd));
      note('11 final points', adminPts);
    } catch (e) { check('11 finish', false, e.message.slice(0, 200)); }

    status = checks.fail ? 'FAILED' : 'PASSED';
  } catch (e) {
    check('CRASH', false, `${e.message.slice(0, 300)} | ${(e.stack || '').split('\n').slice(1, 3).join(' | ')}`);
    await shot(admin, 'FAIL');
  } finally {
    const perm = permissionNoise();
    check('no permission errors on any page', perm.length === 0, perm.slice(0, 3).join('; '));
    check('no Firestore query hit a missing composite index (KI-25)', indexErrors.length === 0, indexErrors.slice(0, 2).join('; '));
    note('timings', T);
    note('noise', { admin: noise.admin.slice(0, 10), tv: noise.tv.slice(0, 10), player: noise.player.slice(0, 5) });
    console.log(`SUMMARY rehearsal pass=${checks.pass} fail=${checks.fail}`);
    for (const f of checks.failures) console.log(`FAILURE ${f}`);
    try { fs.writeFileSync(path.join(harness.screenshotDir(SHOT_DIR), 'rehearsal-result.json'), JSON.stringify({ tid: TID, date: new Date().toISOString(), timings: T, ...checks }, null, 1)); } catch { /* optional */ }
    if (!EMU && (created || RESUME)) appendReport({ status: checks.fail ? 'FAILED' : 'PASSED', players: linked });
    process.exitCode = checks.fail ? 1 : 0;
    await browser.close().catch(() => {});
  }
})();
