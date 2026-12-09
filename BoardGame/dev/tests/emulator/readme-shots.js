// BoardGame/dev/tests/emulator/readme-shots.js
// README screenshots of every stage of an event, played on the LOCAL emulator through the real
// pages (setup wizard, god.html linking, admin flow with the real match generator, TV, phones).
// Emulator only: refuses to run without E2E_EMULATOR=1, never touches production.
//
//   npm run test:emulator -- --only=readme-shots        (from BoardGame/)
//
// Every name on screen is invented: the seeded accounts are renamed before the run (no real
// player, no "Pelaaja01"/"E2E" test look). Matches come from the app's own generator, so sides
// look like a real event: a 2v2 is one full team against another, a challenge is team vs team.
// The run prints every queued match with its sides' teams and checks that no 2v2 half mixes teams.
//
// Output: dev/tests/screenshots/emulator/readme-shots/NN-<slug>.jpg (1920x1080 desktop/TV,
// 390x844 @2x phones), JPEG q82 so the README images stay small. Copy the chosen ones into
// docs/images/ by hand.

const fs = require('fs');
const path = require('path');

if (process.env.E2E_EMULATOR !== '1') { console.error('REFUSED: readme-shots runs on the emulator only (E2E_EMULATOR=1).'); process.exit(1); }
const BASE_URL = (process.env.BASE_URL || '').replace(/\/+$/, '');
if (!BASE_URL || /niitlahti\.fi/.test(BASE_URL)) { console.error('REFUSED: BASE_URL must be the local emulator server.'); process.exit(1); }

const harness = require('../e2e-harness');
const { login, launchBrowser, sleep } = harness;
const flow = require('./flow.js');
const { PHASE } = flow;
const { getAdmin } = require('./admin-sdk');
const { emulatorChromeArgs } = require('./browser');

const TD_EMAIL = process.env.TD_EMAIL;
const TD_PASSWORD = process.env.TD_PASSWORD;
const PLAYERS_ENV = Array.from({ length: 10 }, (_, i) => ({ email: process.env[`PLAYER${i + 1}_EMAIL`], password: process.env[`PLAYER${i + 1}_PASSWORD`] }));
const ROUNDS = Number(process.env.README_ROUNDS || 3);

// Invented roster: five teams of two (the real event shape), gamer tags, no real people.
const ROSTER = [
  { team: 'Ironclad', players: ['Brisk', 'Kettu'] },
  { team: 'Northwind', players: ['Tundra', 'Pixel'] },
  { team: 'Emberfall', players: ['Voltti', 'Sirkka'] },
  { team: 'Nightjar', players: ['Raven', 'Haze'] },
  { team: 'Stoneborn', players: ['Lumo', 'Frostbyte'] }
];
const TD_NAME = { firstName: 'Host', lastName: 'Admin' };
// The tournament id is also the name the pages show (the wizard has no separate title).
// The suite wipes the emulator first, so a fixed id never collides.
const TID = 'winter-lan-2026';

const VIEWPORT = { width: 1920, height: 1080 };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const OUT = harness.screenshotDir(path.join('emulator', 'readme-shots'));
for (const f of fs.readdirSync(OUT)) if (/\.(jpg|png)$/.test(f)) fs.unlinkSync(path.join(OUT, f));
let seq = 0;
const shots = [];
async function shot(page, slug) {
  seq += 1;
  const file = path.join(OUT, `${String(seq).padStart(2, '0')}-${slug}.jpg`);
  try {
    await page.bringToFront().catch(() => {});
    await sleep(300);
    await page.screenshot({ path: file, type: 'jpeg', quality: 82 });
    shots.push(path.basename(file));
    console.log(`  [shot] ${path.basename(file)}`);
  } catch (e) { console.log(`  [shot failed] ${slug}: ${e.message}`); }
}

const checks = { pass: 0, fail: 0, failures: [] };
function check(label, cond, detail = '') {
  if (cond) { checks.pass++; console.log(`CHECK PASS ${label}`); }
  else { checks.fail++; checks.failures.push(`${label}: ${detail}`); console.log(`CHECK FAIL ${label} :: ${detail}`); }
  return !!cond;
}
const note = (l, d) => console.log(`NOTE ${l} :: ${typeof d === 'string' ? d : JSON.stringify(d)}`.slice(0, 900));

const gs = (page, fn, ...args) => page.evaluate(fn, ...args);
function quiet(page, tag) {
  page.on('pageerror', e => console.log(`  [${tag} pageerror] ${String(e.message).slice(0, 160)}`));
  page.on('dialog', async d => { try { await d.accept(); } catch { /* gone */ } });
}
async function goto(page, p, extra = '') {
  await page.goto(`${BASE_URL}/${p}?tournamentId=${TID}${extra}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.firebase && firebase.apps && firebase.apps.length > 0, { timeout: 30000, polling: 300 });
  if (!(await page.evaluate(() => window.__E2E_EMULATOR__ === true))) throw new Error('SAFETY: page loaded without the emulator patch marker');
  await sleep(1500);
}

let admin, tv, phone, players;

// ---- 0. invented names on the seeded accounts ----
async function renameAccounts() {
  const { db } = getAdmin();
  const byEmail = async (email) => { const s = await db.collection('users').where('email', '==', email).limit(1).get(); return s.empty ? null : s.docs[0]; };
  // The users doc e-mail is display only (sign-in goes through the Auth account), so every
  // seeded account also gets an example.com address: no @e2e.test on any screen.
  const mail = (tag) => `${tag.toLowerCase()}@example.com`;
  const td = await byEmail(TD_EMAIL);
  if (td) await td.ref.update({ ...TD_NAME, displayName: TD_NAME.firstName, fullName: `${TD_NAME.firstName} ${TD_NAME.lastName}`, email: 'host@example.com' });
  const out = [];
  for (let i = 0; i < 10; i++) {
    const tag = ROSTER[Math.floor(i / 2)].players[i % 2];
    const doc = await byEmail(PLAYERS_ENV[i].email);
    if (!doc) throw new Error(`seeded player ${i + 1} missing`);
    out.push({ ...PLAYERS_ENV[i], uid: doc.id, name: tag });
    await doc.ref.update({ firstName: tag, lastName: '', displayName: tag, fullName: tag, email: mail(tag) });
  }
  // Accounts not in the tournament (they show in god.html's "Available users").
  const spare = ['Kipina', 'Orbit', 'Saga', 'Nova', 'Ember'];
  const rest = (await db.collection('users').get()).docs.filter(d => !out.some(p => p.uid === d.id) && (!td || d.id !== td.id));
  for (let i = 0; i < rest.length; i++) {
    const tag = spare[i % spare.length] + (i >= spare.length ? String(i) : '');
    await rest[i].ref.update({ firstName: tag, lastName: '', displayName: tag, fullName: tag, email: mail(tag) });
  }
  return out;
}

// ---- onboarding mid-way: friends added and games installed, varied per player ----
async function seedOnboardingProgress() {
  const { db } = getAdmin();
  const t = (await db.doc(`tournaments/${TID}`).get()).data();
  const ids = Object.values(t.players || {}).sort((a, b) => (a.teamId - b.teamId) || String(a.name).localeCompare(String(b.name))).map(p => p.id);
  const games = t.selectedGames || [];
  const share = [0.7, 1, 0.8, 0.6, 1, 0.4, 0.9, 0.7, 0.3, 1];
  const players = {};
  ids.forEach((id, i) => {
    const f = share[i % share.length];
    const others = ids.filter(x => x !== id);
    const friendsAdded = Object.fromEntries(others.slice(0, Math.round(others.length * f)).map(x => [x, true]));
    const gamesTested = Object.fromEntries(games.slice(0, Math.round(games.length * f)).map(g => [g, true]));
    players[id] = { friendsAdded, gamesTested, lastUpdated: new Date().toISOString(), completedAt: f === 1 ? new Date().toISOString() : null };
  });
  await db.doc(`tournaments/${TID}/onboarding/state`).set({ players }, { merge: true });
}

// ---- realism log: every queued match, sides as team names ----
const seenMatches = new Set();
async function logQueue(label) {
  const q = await gs(admin, () => {
    const teamOf = (pid) => { const p = (gameState.players || {})[pid]; const t = (gameState.teams || []).find(x => String(x.id) === String(p?.teamId)); return t ? t.name : '?'; };
    return (gameState.gameQueue || []).filter(m => !m.isBreak).map(m => ({ id: m.id, num: m.matchNumber, game: m.gameName || m.game, challenge: !!m.isChallenge,
      sides: (m.teams || []).map(s => (s.playerIds || (s.players || []).map(p => p.id || p.playerId)).map(pid => ({ name: (gameState.players || {})[pid]?.name || pid, team: teamOf(pid) }))) }));
  });
  for (const m of q) {
    if (seenMatches.has(m.id)) continue;
    seenMatches.add(m.id);
    const fmt = m.sides.map(s => s.length).join('v');
    note(`match ${label} #${m.num} ${m.challenge ? 'CHALLENGE ' : ''}${m.game} ${fmt}`, m.sides.map(s => s.map(p => `${p.name}(${p.team})`).join(' + ')).join('  vs  '));
    if (fmt === '2v2') {
      const teamsA = new Set(m.sides[0].map(p => p.team)); const teamsB = new Set(m.sides[1].map(p => p.team));
      check(`2v2 #${m.num} is one full team against another`, teamsA.size === 1 && teamsB.size === 1 && [...teamsA][0] !== [...teamsB][0], JSON.stringify(m.sides));
    }
  }
}

// ---- hex placement that grows each team's own territory ----
const axial = (c) => { const m = /^q(-?\d+)r(-?\d+)$/.exec(c); return m ? [Number(m[1]), Number(m[2])] : null; };
const dist = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[0] + a[1] - b[0] - b[1])) / 2;
async function pickHexFor(teamId, { heart = false } = {}) {
  const board = await gs(admin, () => [...document.querySelectorAll('#hexBoard [data-coord]')].map(h => ({ c: h.dataset.coord, team: h.dataset.team || null, occ: h.classList.contains('occupied'),
    side: h.classList.contains('side-heart'), mountain: h.classList.contains('mountain-heart'), start: h.classList.contains('starting-location') })));
  const free = board.filter(h => !h.occ && !h.mountain && !h.start && (heart ? h.side : !h.side) && axial(h.c));
  if (!free.length) return null;
  const own = board.filter(h => h.team === String(teamId) && axial(h.c)).map(h => axial(h.c));
  const others = board.filter(h => h.team && h.team !== String(teamId) && axial(h.c)).map(h => axial(h.c));
  // No territory yet: start on the outer ring, spread round the board by team number.
  const ring = Math.max(...board.map(h => axial(h.c)).filter(Boolean).map(a => dist(a, [0, 0])));
  const angle = (Number(teamId) - 1) * (2 * Math.PI / 5);
  const anchor = [Math.round(ring * 0.8 * Math.cos(angle)), Math.round(ring * 0.8 * Math.sin(angle))];
  const score = (h) => {
    const a = axial(h.c);
    const near = own.length ? Math.min(...own.map(o => dist(a, o))) : dist(a, anchor);
    const crowd = others.length ? Math.min(...others.map(o => dist(a, o))) : 9;
    return near * 10 - Math.min(crowd, 3);
  };
  free.sort((x, y) => score(x) - score(y));
  return free[0].c;
}
async function placeOwedHexes({ heartFirst = false, shotSlug = null } = {}) {
  // Only credits this hex phase can settle (same filter as flow.js pendingHexWins): Hex 1 takes
  // slot-1 wins, Hex 2 slot-2 wins. A challenge credit is not an earned placement.
  const label = await flow.phaseName(admin);
  const wantSlot = label === PHASE.HEX1 ? 1 : label === PHASE.HEX2 ? 2 : null;
  const owedNow = () => gs(admin, (ws) => (window.pendingHexWins || []).filter(w => (w.teamIds || []).length > 0)
    .filter(w => ws === null || w.slot === undefined || w.slot === ws).flatMap(w => w.teamIds.map(String)), wantSlot);
  let placed = 0;
  for (let guard = 0; guard < 12; guard++) {
    const owed = await owedNow();
    const teamId = owed[0];
    if (!teamId) break;
    const coord = (heartFirst && placed === 0 && await pickHexFor(teamId, { heart: true })) || await pickHexFor(teamId);
    if (!coord) break;
    await gs(admin, (c) => window.handleHexClick(c), coord); await sleep(900);
    if (shotSlug && placed === 0) await shot(admin, shotSlug);
    const ok = await gs(admin, (tid) => { const b = [...document.querySelectorAll('#teamPickerOptions .team-picker-btn')].find(x => (x.getAttribute('onclick') || '').includes(`, ${tid})`)); if (!b) return false; b.click(); return true; }, teamId);
    await sleep(800);
    const title = await gs(admin, () => document.getElementById('flowConfirmModal')?.classList.contains('active') ? document.getElementById('flowConfirmTitle')?.textContent.trim() : null);
    if (!ok || !/earned placement/i.test(title || '')) {
      note('hex placement stopped', `team ${teamId} at ${coord}: picker ${ok}, prompt "${title}"`);
      await gs(admin, () => { window.closeFlowConfirm && window.closeFlowConfirm(); window.closeTeamPicker && window.closeTeamPicker(); }); await sleep(500);
      break;
    }
    await admin.click('#flowConfirmBtn'); await sleep(1800);
    await gs(admin, () => window.closeTeamPicker && window.closeTeamPicker()); await sleep(500);
    placed++;
    if ((await owedNow()).length >= owed.length) { note('hex placement stopped', `credit for team ${teamId} not cleared`); break; }
  }
  return placed;
}

// Walk forward; place owed hexes ourselves (spread territory) instead of flow's first-free-hex.
async function walkTo(target) {
  await admin.bringToFront();
  for (let i = 0; i < 40; i++) {
    const now = await flow.phaseName(admin);
    if (now === target) return now;
    if ((now === PHASE.HEX1 || now === PHASE.HEX2) && await admin.$eval('#flowPrimaryBtn', b => b.disabled).catch(() => true)) await placeOwedHexes();
    // A phase with nothing to do (no hex owed, no challenge) can be passed straight to Matches:
    // stop there and let the caller play the slots.
    if (now === PHASE.MATCHES) return now;
    await flow.clickPrimary(admin).catch(async () => { await sleep(1500); await flow.resolveFlowConfirm(admin).catch(() => {}); });
    await sleep(600);
  }
  throw new Error(`walkTo: never reached ${target}`);
}

// ---- one match slot, with screenshot hooks per stage ----
let winnerToggle = 0;
async function playSlot(slot, hooks = {}) {
  await admin.bringToFront();
  const seen = new Set(); let liveShot = false;
  const sel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
  for (let guard = 0; guard < 24; guard++) {
    const sub = await gs(admin, (s) => gameState.currentPhase?.slots?.[s] ?? null, slot);
    if (sub === 'done') return true;
    if (sub && !seen.has(sub)) { seen.add(sub); if (hooks.onSub) await hooks.onSub(sub); await admin.bringToFront(); }
    const live = await gs(admin, () => (gameState.gameQueue || []).filter(m => m.status === 'ongoing' && !m.isBreak && !m.isChallenge).map(m => m.id));
    if (live.length && sub === 'playing') {
      if (!liveShot) { liveShot = true; await sleep(2500); if (hooks.onLive) await hooks.onLive(); await admin.bringToFront(); }
      await flow.confirmAnyOngoingMatch(admin, winnerToggle++); await sleep(1200);
      if (hooks.afterResult && !seen.has('result')) { seen.add('result'); await hooks.afterResult(); await admin.bringToFront(); }
      continue;
    }
    const btn = await admin.$(sel);
    if (!btn) { await sleep(900); continue; }
    const label = await admin.$eval(sel, el => el.textContent.trim());
    if (await admin.$eval(sel, el => el.disabled)) { await sleep(900); continue; }
    await gs(admin, (s) => document.querySelector(s).click(), sel); await sleep(1200);
    if (await flow.isModalOpen(admin, 'matchDialog')) {
      if (hooks.onDialog && !seen.has('dialog')) { seen.add('dialog'); await sleep(600); await hooks.onDialog(); }
      await admin.click('#matchDialogAddBtn'); await sleep(1800);
      await logQueue(`slot${slot}`);
    }
    await flow.resolveFlowConfirm(admin).catch(() => {}); await sleep(700);
    if (/auto-generate/i.test(label)) await logQueue(`slot${slot}`);
  }
  throw new Error(`slot ${slot} never finished`);
}

// Same as the rehearsal: Auto-Generate in a slot; if the rotation gives a 5v5, force the 3v3+2v2 pair.
async function queuePair(slot) {
  const sel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
  const label = await admin.$eval(sel, el => el.textContent.trim()).catch(() => '');
  if (!/auto-generate/i.test(label)) return false;
  await gs(admin, (s) => document.querySelector(s).click(), sel); await sleep(1500);
  const pairMode = await gs(admin, () => document.getElementById('matchDialog')?.classList.contains('active') && document.getElementById('autoMatchContent')?.hidden === false);
  if (pairMode) { await shot(admin, 'admin-autogenerate-pair'); await gs(admin, () => document.getElementById('matchDialogAddBtn').click()); await sleep(2000); }
  else {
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
  await logQueue(`slot${slot}-pair`);
  return true;
}

async function createChallenge(teamA, teamB, gameId, { heartCoord = null, shotSlug = null } = {}) {
  await gs(admin, () => window.openMatchDialog('challenge')); await sleep(900);
  await gs(admin, (a, b, g) => {
    const mk = t => (t.players || []).map(p => ({ id: p.id, name: p.name, originalTeamId: t.id, originalTeamName: t.name, originalTeamColor: t.color }));
    const ta = gameState.teams.find(t => String(t.id) === String(a)); const tb = gameState.teams.find(t => String(t.id) === String(b));
    manualGameSetup.sides = [mk(ta), mk(tb)];
    const sel = document.getElementById('gameType'); if (sel && [...sel.options].some(o => o.value === g)) { sel.value = g; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    window.renderMatchCreationZones();
  }, teamA, teamB, gameId);
  await sleep(600);
  await gs(admin, () => document.getElementById('matchDialogAddBtn').click()); await sleep(1100);
  if (!(await flow.isModalOpen(admin, 'challengeSetupModal'))) return false;
  await gs(admin, (a, b) => {
    const A = document.getElementById('challengeSideA1'); A.value = String(a); A.dispatchEvent(new Event('change'));
    const B = document.getElementById('challengeSideB1'); B.value = String(b); B.dispatchEvent(new Event('change'));
  }, teamA, teamB);
  await sleep(500);
  await gs(admin, (want) => { const s = document.getElementById('challengeHexSelect'); if (!s) return; const o = [...s.options].find(x => x.value && (!want || x.value === want)) || [...s.options].find(x => x.value); if (o) s.value = o.value; }, heartCoord);
  if (shotSlug) await shot(admin, shotSlug);
  await gs(admin, () => document.querySelector('#challengeSetupModal button[onclick^="confirmChallengeSetup"]').click()); await sleep(3000);
  await flow.resolveFlowConfirm(admin).catch(() => {});
  await logQueue('challenge');
  return true;
}

async function playChallenge(winnerIdx, { tvSlug, adminSlug }) {
  const sel = `button[onclick="runChallengeSlotPrimaryAction('challenge1')"]`;
  let shotDone = false;
  for (let guard = 0; guard < 16; guard++) {
    const sub = await gs(admin, () => gameState.currentPhase?.slots?.challenge1 ?? null);
    if (sub === 'done') return true;
    const live = await gs(admin, () => (gameState.gameQueue || []).filter(m => m.status === 'ongoing' && m.isChallenge).length);
    if (live) {
      if (!shotDone) { shotDone = true; await sleep(2500); if (tvSlug) await shot(tv, tvSlug); if (adminSlug) await shot(admin, adminSlug); await admin.bringToFront(); }
      await flow.confirmAnyOngoingMatch(admin, winnerIdx); await sleep(1500); continue;
    }
    if (!(await admin.$(sel)) || await admin.$eval(sel, el => el.disabled)) { await sleep(900); continue; }
    await gs(admin, (s) => document.querySelector(s).click(), sel); await sleep(1100);
    await flow.resolveFlowConfirm(admin).catch(() => {}); await sleep(700);
  }
  return false;
}

async function phoneTeam(slug) {
  await goto(phone, 'full/team.html'); await sleep(3500);
  await shot(phone, slug);
}

// ---- main ----
(async () => {
  const browser = await launchBrowser({ args: [`--window-size=${VIEWPORT.width},${VIEWPORT.height}`, '--autoplay-policy=no-user-gesture-required',
    // admin, TV and phone pages run side by side: keep background tabs from being throttled or frozen
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...emulatorChromeArgs()], protocolTimeout: 300000 });
  try {
    players = await renameAccounts();
    check('0 ten seeded accounts renamed to invented tags', players.length === 10, players.map(p => p.name).join(','));

    // 1. Login page (signed out), desktop and phone
    { const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport(VIEWPORT); quiet(p, 'login');
      await p.goto(`${BASE_URL}/login.html`, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#loginBtn:not([disabled])', { timeout: 20000 }); await sleep(1200);
      await shot(p, 'login');
      await p.setViewport(PHONE); await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('#loginBtn:not([disabled])', { timeout: 20000 }); await sleep(1200);
      await shot(p, 'login-phone');
      await ctx.close(); }

    // 2. Setup wizard as the host
    admin = await browser.newPage(); await admin.setViewport(VIEWPORT); quiet(admin, 'admin');
    await login(admin, BASE_URL, TD_EMAIL, TD_PASSWORD);
    await admin.goto(`${BASE_URL}/full/setup.html`, { waitUntil: 'domcontentloaded' });
    await admin.waitForFunction(() => window.firebase && window.firebaseDB && document.querySelectorAll('#gamesGrid .game-card').length > 0, { timeout: 20000, polling: 300 });
    await gs(admin, () => {
      const want = ['Predecessor', 'Age of Empires IV', 'Counter-Strike 2'];
      for (const c of document.querySelectorAll('#gamesGrid .game-card.selected')) c.click();
      for (const name of want) { const c = [...document.querySelectorAll('#gamesGrid .game-card')].find(x => x.querySelector('.game-name')?.textContent.trim() === name); if (c) c.click(); }
    });
    await sleep(600); await shot(admin, 'setup-games');
    await admin.click('#nextBtn'); await sleep(500);
    await gs(admin, () => { for (let i = 0; i < 5; i++) window.addTeam(); }); await sleep(400);
    await gs(admin, (r) => r.forEach((t, i) => { window.updateTeam(i, 'name', t.team); window.updateTeam(i, 'player1', t.players[0]); window.updateTeam(i, 'player2', t.players[1]); }), ROSTER);
    await gs(admin, () => window.renderTeams && window.renderTeams());   // updateTeam stores, it does not redraw the inputs
    await sleep(600); await shot(admin, 'setup-teams');
    await admin.click('#nextBtn'); await sleep(700);
    await admin.waitForSelector('#roomSetupBoard [data-coord]', { timeout: 15000 });
    await gs(admin, () => window.loadLocalDefaultRoomsSetup()); await sleep(900);
    await shot(admin, 'setup-rooms');
    await admin.click('#nextBtn'); await sleep(400); await admin.click('#nextBtn'); await sleep(500);
    await admin.type('#tournamentId', TID);
    await gs(admin, () => { document.getElementById('winCondition').value = '200'; });
    await sleep(400); await shot(admin, 'setup-summary');
    await gs(admin, () => window.uploadTournament());
    await admin.waitForFunction((tid) => location.pathname.endsWith('/admin.html') && location.search.includes(tid), { timeout: 30000, polling: 300 }, TID);

    // 3. god.html: link the ten accounts to the roster slots (fresh context: emulator KI-11)
    { const ctx = await browser.createBrowserContext(); const g = await ctx.newPage(); await g.setViewport(VIEWPORT); quiet(g, 'god');
      await login(g, BASE_URL, TD_EMAIL, TD_PASSWORD);
      await goto(g, 'full/god.html');
      await g.waitForFunction(() => window.godApp && window.godApp.gameState && (window.godApp.gameState.teams || []).length > 0, { timeout: 90000, polling: 300 });
      await gs(g, () => window.switchGodTab('teams')); await sleep(800);
      await gs(g, () => window.loadUnassignedUsers && window.loadUnassignedUsers()); await sleep(2500);
      const slots = await gs(g, () => (window.godApp.gameState.teams || []).map(t => ({ teamId: t.id, playerIds: (t.players || []).map(p => p.id || p.playerId).filter(Boolean) })));
      let linked = 0;
      for (let ti = 0; ti < slots.length; ti++) for (let si = 0; si < slots[ti].playerIds.length; si++) {
        const p = players[ti * 2 + si]; if (!p) continue;
        await gs(g, (uid) => window.selectUserForAssignment(uid), p.uid); await sleep(250);
        await gs(g, async (teamId, pid) => { await window.replacePlayerWithUser(teamId, pid); }, slots[ti].teamId, slots[ti].playerIds[si]); await sleep(900);
        linked++;
      }
      check('3 ten players linked', linked === 10, String(linked));
      await sleep(7000); await shot(g, 'god-teams');   // after the link toasts fade
      await ctx.close(); }

    // 4. A player's phone: home with the "added to your team" banner, onboarding, team page
    { const ctx = await browser.createBrowserContext(); phone = await ctx.newPage(); await phone.setViewport(PHONE); quiet(phone, 'phone');
      await login(phone, BASE_URL, players[0].email, players[0].password);
      await phone.goto(`${BASE_URL}/full/home.html`, { waitUntil: 'domcontentloaded' }); await sleep(4000);
      await shot(phone, 'phone-home-assigned');
      const pid = await gs(phone, async (tid, uid) => { const d = await firebase.firestore().collection('tournaments').doc(tid).get(); const hit = Object.values((d.data() || {}).players || {}).find(p => p.uid === uid); return hit ? hit.id : null; }, TID, players[0].uid);
      await seedOnboardingProgress().catch(e => note('onboarding seed', e.message));
      if (pid) { await phone.goto(`${BASE_URL}/full/onboarding.html?tournamentId=${TID}&player=${pid}`, { waitUntil: 'domcontentloaded' }); await sleep(3500); await shot(phone, 'phone-onboarding'); }
      else note('onboarding', 'player registry id not found');
      await phoneTeam('phone-team-before-start'); }

    // 5. Admin in Setup, onboarding TV and room layout
    await flow.openAdmin(admin, TID);
    await shot(admin, 'admin-setup');
    tv = await browser.newPage(); await tv.setViewport(VIEWPORT); quiet(tv, 'tv');
    await seedOnboardingProgress();
    try { await goto(tv, 'full/view-onboarding.html'); await sleep(3000); await shot(tv, 'tv-onboarding'); } catch (e) { note('tv-onboarding', e.message); }
    try {
      await goto(tv, 'full/view-onboarding-layout.html');
      await tv.waitForFunction(() => document.getElementById('loadingOverlay')?.classList.contains('hidden'), { timeout: 30000, polling: 300 }).catch(() => note('room layout', 'loading overlay still up after 30 s'));
      await sleep(2500); await shot(tv, 'tv-room-layout');
    } catch (e) { note('room layout', e.message); }

    // 6. Cinematic (pre-rendered video, names overlaid live from this tournament)
    try {
      await goto(tv, 'full/view.html', '&cinematic=1&cineCache=0');
      await tv.waitForFunction(() => { const v = document.querySelector('video'); return v && v.readyState >= 2; }, { timeout: 120000, polling: 500 });
      for (const [sec, slug] of [[40, 'cinematic-board'], [95, 'cinematic-names'], [215, 'cinematic-names-2']]) {
        await gs(tv, (t) => { const v = document.querySelector('video'); v.currentTime = t; }, sec);
        await tv.waitForFunction(() => { const v = document.querySelector('video'); return v && !v.seeking && v.readyState >= 2; }, { timeout: 30000, polling: 200 }).catch(() => {});
        await sleep(1800); await shot(tv, slug);
      }
    } catch (e) { note('cinematic', e.message.slice(0, 200)); }
    // Fresh TV page: drop the cinematic's video blob before the long event part.
    await tv.close().catch(() => {});
    tv = await browser.newPage(); await tv.setViewport(VIEWPORT); quiet(tv, 'tv');
    await goto(tv, 'full/view.html', '&cineCache=0'); await sleep(4000);
    await admin.bringToFront();

    // 7. Rounds
    const tms = await gs(admin, () => (gameState.teams || []).map(t => ({ id: t.id, name: t.name })));
    for (let round = 1; round <= ROUNDS; round++) {
      console.log(`\n=== round ${round} ===`);
      await admin.bringToFront();
      if (round === 1) {
        await flow.clickPrimary(admin); await sleep(1500);   // Setup -> first phase
        await sleep(2500); await shot(tv, 'tv-start');
      }
      // Hex placement (round 2+): owed credits from last round's wins, one on a heart hex in round 2.
      if (round > 1) {
        await walkTo(PHASE.HEX1);
        await placeOwedHexes({ heartFirst: round === 2, shotSlug: round === 2 ? 'admin-hex-placement' : null });
        if (round === 2) { await sleep(2000); await shot(tv, 'tv-hex-placement'); }
      }
      // Spells 1/4 in round 1: two cards from the real deck, one with its hex picked on the board.
      await walkTo(PHASE.SPELL1);
      if (round === 1) {
        try {
          const open = await gs(admin, () => getComputedStyle(document.getElementById('spellLogBar')).display !== 'none');
          if (!open) { await gs(admin, () => toggleSpellLogBar()); await sleep(800); }
          for (const [name, by, target, hex] of [['All According to My Plan', 0, 1, true], ['Elf Protection', 2, 3, false]]) {
            await gs(admin, id => selectSpellLogTeam(id), tms[by].id); await sleep(400);
            await gs(admin, (n, t) => { document.getElementById('spellLogSpellInput').value = n; document.getElementById('spellLogTargetSelect').value = String(t); document.getElementById('spellLogPointsInput').value = '1'; }, name, tms[target].id);
            if (hex) {
              await gs(admin, () => spellLogPickHex()); await sleep(800);
              const c = await pickHexFor(tms[target].id); if (c) { await gs(admin, x => handleHexClick(x), c); await sleep(1400); await gs(admin, () => { const b = document.getElementById('flowConfirmBtn'); if (b) b.click(); }); await sleep(1000); }
            }
            await gs(admin, () => { const b = document.querySelector('#spellLogBar .spell-log-add'); if (b) b.click(); }); await sleep(3000);
          }
          await shot(admin, 'admin-spell-log'); await shot(tv, 'tv-spell-window');
          await gs(admin, () => toggleSpellLogBar()).catch(() => {});
        } catch (e) { note('spell log', e.message.slice(0, 200)); }
      }
      // Challenges in rounds 1 and 2 (team vs team), played in Challenge Game.
      await walkTo(PHASE.CHALLENGES);
      if (round <= 2) {
        // Round 2: the challenge is on the heart hex placed above, against the team holding it.
        const held = round === 2 ? await gs(admin, () => Object.entries(gameState.heartHexControl || {}).map(([c, t]) => ({ c, t: String(t) }))[0] || null) : null;
        let [a, b, game] = round === 1 ? [tms[0].id, tms[1].id, 'cs2'] : [tms[2].id, tms[3].id, 'predecessor'];
        if (held) { b = held.t; a = (tms.find(t => String(t.id) !== held.t && String(t.id) !== String(tms[0].id)) || tms[2]).id; }
        const heart = held ? held.c : null;
        const ok = await createChallenge(a, b, game, { heartCoord: heart, shotSlug: round === 1 ? 'admin-challenge-setup' : null });
        check(`challenge round ${round} queued`, ok);
        await walkTo(PHASE.CHALLENGE_GAME);
        await playChallenge(round % 2, round === 1 ? { tvSlug: 'tv-challenge-live', adminSlug: 'admin-challenge-live' } : {});
      }
      await walkTo(PHASE.MATCHES);
      // Slot 1: whatever the rotation gives (round 1 = Predecessor 5v5).
      await playSlot(1, round === 1 ? {
        onDialog: () => shot(admin, 'admin-autogenerate'),
        onSub: async (sub) => { if (sub === 'lobby') { await sleep(2500); await shot(tv, 'tv-lobby'); await shot(admin, 'admin-lobby'); } },
        onLive: async () => { await shot(tv, 'tv-match-live'); await shot(admin, 'admin-match-live'); await phoneTeam('phone-team-match-live'); },
        afterResult: () => shot(admin, 'admin-result-toast')
      } : {});
      // Slot 2: the 3v3+2v2 pair in round 2, otherwise the rotation's own pick.
      if (round === 2) {
        await queuePair(2);
        await playSlot(2, { onLive: async () => { await tv.bringToFront(); await sleep(6000); /* the TV fades the new layout in */ await shot(tv, 'tv-pair-live'); await shot(admin, 'admin-pair-live'); } });
      } else await playSlot(2);
      if (round === ROUNDS - 1) { await sleep(2000); await shot(tv, 'tv-matches-done'); }
      // Leave Matches: round advance
      const after = await flow.walkToPhase(admin, PHASE.ROUND_END).catch(e => { note('round end', e.message); return null; });
      note(`round ${round} ended`, after || '?');
      await sleep(2500);
      if (round === ROUNDS - 1) { await shot(admin, 'admin-board-late'); await shot(tv, 'tv-board-late'); }
    }

    // 8. Finish
    await gs(admin, () => window.endTournamentViaPhase()); await sleep(4000);
    await flow.resolveFlowConfirm(admin); await sleep(5000);
    await shot(tv, 'tv-finished'); await shot(admin, 'admin-finished');
    await phoneTeam('phone-team-finished');

    // 9. After the event: statistics, replay, rulebook, home
    for (const [p, slug, wait] of [['full/statistics.html', 'statistics', 6000], ['full/replay.html', 'replay', 6000], ['full/home.html', 'home-host', 4000]]) {
      try { await goto(admin, p); await sleep(wait); await shot(admin, slug); } catch (e) { note(slug, e.message.slice(0, 160)); }
    }
    try { await admin.goto(`${BASE_URL}/rulebook.html`, { waitUntil: 'domcontentloaded' }); await sleep(2500); await shot(admin, 'rulebook'); } catch (e) { note('rulebook', e.message); }

    check('screenshots taken', shots.length >= 25, `${shots.length}`);
  } catch (e) {
    check('CRASH', false, `${e.message.slice(0, 300)} | ${(e.stack || '').split('\n').slice(1, 3).join(' | ')}`);
    if (admin) await shot(admin, 'FAIL-admin');
  } finally {
    console.log(`\nshots in ${OUT}:\n  ${shots.join('\n  ')}`);
    console.log(`SUMMARY readme-shots pass=${checks.pass} fail=${checks.fail}`);
    for (const f of checks.failures) console.log(`FAILURE ${f}`);
    process.exitCode = checks.fail ? 1 : 0;
    await browser.close().catch(() => {});
  }
})();
