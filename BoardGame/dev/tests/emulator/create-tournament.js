// BoardGame/dev/tests/emulator/create-tournament.js
// Creates a 5-team × 2-player tournament through the real setup.html wizard
// and links the seeded player accounts through god.html, exactly as the TD
// does at the event. Copied from e2e-full-flow.js ch2/ch3 (same selectors).
//   const { tid } = await createLinkedTournament(browser, tdPage, { winCondition: 200, games: 5 });
const { PLAYERS, TD, BASE_URL } = require('./config');
const { waitForFirebase, sleep } = require('./browser');
const harness = require('../e2e-harness');

async function createTournament(page, { tid = `e2e-em-${Date.now()}`, games = 5, teams = 5, winCondition = 200, teamNames = null } = {}) {
  await page.goto(`${BASE_URL}/full/setup.html`, { waitUntil: 'domcontentloaded' });
  await waitForFirebase(page);
  await page.waitForFunction(() => document.querySelectorAll('#gamesGrid .game-card').length > 0, { timeout: 15000 });
  await page.evaluate(n => { const cards = document.querySelectorAll('#gamesGrid .game-card'); for (let i = 0; i < Math.min(n, cards.length); i++) cards[i].click(); }, games);
  await sleep(300);
  await page.click('#nextBtn'); await sleep(400);
  await page.evaluate(count => { for (let i = 0; i < count; i++) window.addTeam(); }, teams);
  await sleep(400);
  const names = Array.from({ length: teams }, (_, i) => ({
    teamName: (teamNames && teamNames[i]) || `Tiimi ${i + 1}`,
    p1: PLAYERS[i * 2].firstName, p2: PLAYERS[i * 2 + 1].firstName
  }));
  await page.evaluate(ns => { ns.forEach((pair, idx) => { window.updateTeam(idx, 'name', pair.teamName); window.updateTeam(idx, 'player1', pair.p1); window.updateTeam(idx, 'player2', pair.p2); }); }, names);
  await sleep(400);
  await page.click('#nextBtn'); await sleep(600);
  await page.waitForSelector('#roomSetupBoard [data-coord]', { timeout: 15000 });
  await page.evaluate(() => window.loadLocalDefaultRoomsSetup());
  await sleep(600);
  await page.click('#nextBtn'); await sleep(400);   // spells review
  await page.click('#nextBtn'); await sleep(400);   // summary
  await page.evaluate(() => { document.getElementById('tournamentId').value = ''; });
  await page.type('#tournamentId', tid);
  await page.evaluate(v => { document.getElementById('winCondition').value = String(v); }, winCondition);
  await page.evaluate(() => window.uploadTournament());
  await page.waitForFunction(t => location.pathname.endsWith('/admin.html') && location.search.includes(t), { timeout: 30000 }, tid);
  await waitForFirebase(page);
  await sleep(1500);
  return tid;
}

// KI-11: god.html stalls ~50 s on the page that just ran setup.html (same page, new page in the same
// context and an about:blank hop all stall too). A fresh browser context loads in ~1 s, so run fn on one.
async function withFreshTdPage(page, fn) {
  const ctx = await page.browser().createBrowserContext();
  try {
    const fresh = await ctx.newPage();
    await fresh.setViewport({ width: 1920, height: 1080 });
    fresh.on('dialog', d => d.accept());
    await harness.login(fresh, BASE_URL, TD.email, TD.password);
    return await fn(fresh);
  } finally { await ctx.close().catch(() => {}); }
}

async function linkPlayers(tdPage, tid, count = 10) {
  return withFreshTdPage(tdPage, page => linkPlayersOn(page, tid, count));
}

async function linkPlayersOn(page, tid, count) {
  await harness.gotoTournamentPage(page, BASE_URL, 'full/god.html', tid);
  await page.waitForFunction(() => window.godApp && window.godApp.gameState && (window.godApp.gameState.teams || []).length > 0, { timeout: 120000 });
  await page.evaluate(() => window.switchGodTab('teams'));
  await sleep(800);
  await page.evaluate(() => window.loadUnassignedUsers && window.loadUnassignedUsers());
  await sleep(2000);
  const slots = await page.evaluate(() => (window.godApp.gameState.teams || []).map(t => ({ teamId: t.id, teamName: t.name, playerIds: (t.players || []).map(p => p.id || p.playerId).filter(Boolean) })));
  let linked = 0;
  for (let ti = 0; ti < slots.length; ti++) {
    for (let si = 0; si < slots[ti].playerIds.length; si++) {
      const acc = PLAYERS[ti * 2 + si];
      if (!acc || linked >= count) continue;
      await page.evaluate(uid => window.selectUserForAssignment(uid), acc.uid);
      await sleep(200);
      await page.evaluate(async (teamId, pid) => { await window.replacePlayerWithUser(teamId, pid); }, slots[ti].teamId, slots[ti].playerIds[si]);
      await sleep(700);
      linked++;
    }
  }
  const check = await page.evaluate(() => Object.values(window.godApp.gameState.players || {}).filter(p => p.uid).length);
  if (check < linked) throw new Error(`linkPlayers: expected ${linked} linked, registry has ${check}`);
  return slots;
}

// Re-links one slot to an arbitrary account (used for the admin-also-player case).
async function linkUidToSlot(tdPage, tid, uid, teamIndex, slotIndex) {
  return withFreshTdPage(tdPage, page => linkUidToSlotOn(page, tid, uid, teamIndex, slotIndex));
}

async function linkUidToSlotOn(page, tid, uid, teamIndex, slotIndex) {
  await harness.gotoTournamentPage(page, BASE_URL, 'full/god.html', tid);
  await page.waitForFunction(() => window.godApp && window.godApp.gameState && (window.godApp.gameState.teams || []).length > 0, { timeout: 120000 });
  await page.evaluate(() => window.switchGodTab('teams'));
  await sleep(800);
  await page.evaluate(() => window.loadUnassignedUsers && window.loadUnassignedUsers());
  await sleep(1500);
  const slot = await page.evaluate((ti, si) => { const t = window.godApp.gameState.teams[ti]; const p = (t.players || [])[si]; return { teamId: t.id, pid: p.id || p.playerId }; }, teamIndex, slotIndex);
  await page.evaluate(u => window.selectUserForAssignment(u), uid);
  await sleep(200);
  await page.evaluate(async (teamId, pid) => { await window.replacePlayerWithUser(teamId, pid); }, slot.teamId, slot.pid);
  await sleep(900);
}

// tdPage must already be logged in as TD (god).
async function createLinkedTournament(browser, tdPage, opts = {}) {
  const tid = await createTournament(tdPage, opts);
  const slots = await linkPlayers(tdPage, tid, opts.linkCount ?? 10);
  return { tid, slots };
}

module.exports = { createTournament, linkPlayers, linkUidToSlot, createLinkedTournament };
