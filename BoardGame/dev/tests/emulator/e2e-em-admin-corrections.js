// BoardGame/dev/tests/emulator/e2e-em-admin-corrections.js
// Two admins at once: simultaneous phase advance, simultaneous results, wrong result + undo,
// manual points correction. Findings (double advance / double result) stay as failing checks.
const { requireEmulatorGuard, TD, ADMIN2, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const F = require('./flow');
requireEmulatorGuard();
const shot = shots('admin-corrections');

async function pollUntil(fn, timeout = 5000, step = 250) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await fn()) return true; await sleep(step); }
  return !!(await fn());
}
const total = (tp) => Object.values(tp).reduce((n, t) => n + t.points, 0);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Ongoing match sides: which teams hold a full roster (2 players) on each side.
async function ongoingInfo(page) {
  return page.evaluate(() => {
    const gs = (typeof gameState !== 'undefined' ? gameState : window.gameState);
    const m = (gs.gameQueue || []).find(x => x.status === 'ongoing' && !x.isBreak);
    if (!m) return null;
    const sides = (m.teams || []).map(side => {
      const ids = side.playerIds || (side.players || []).map(p => p.id || p.playerId);
      const counts = {};
      ids.forEach(pid => { const tid = (gs.players?.[pid] || {}).teamId; if (tid != null) counts[tid] = (counts[tid] || 0) + 1; });
      const full = Object.entries(counts).filter(([, n]) => n >= 2).map(([tid]) => (gs.teams.find(t => String(t.id) === String(tid)) || {}).name);
      return { full, size: ids.length };
    });
    return { id: m.id, matchNumber: m.matchNumber, slot: m.slot ?? null, sides };
  });
}

// startFirstMatch only drives slot 1; this does the same for any slot (short guard).
async function startInSlot(page, slot) {
  const hasLive = () => page.evaluate(() => ((typeof gameState !== 'undefined' ? gameState : window.gameState).gameQueue || []).some(m => m.status === 'ongoing' && !m.isBreak));
  for (let g = 0; g < 6; g++) {
    if (await hasLive()) return true;
    const sel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
    if (!(await page.$(sel))) return false;
    if (await page.$eval(sel, el => el.disabled)) return false;
    await page.click(sel); await sleep(900);
    if (await F.isModalOpen(page, 'matchDialog')) { await page.click('#matchDialogAddBtn'); await sleep(1600); }
    await F.resolveFlowConfirm(page); await sleep(900);
  }
  return hasLive();
}

async function startNextMatch(page) {
  try { await F.startFirstMatch(page); return true; } catch (_) { /* slot 1 offers nothing: try slot 2 */ }
  return startInSlot(page, 2);
}

async function pendingFor(page, teamId) {
  return page.evaluate((id) => (window.pendingHexWins || []).reduce((n, w) => n + (w.teamIds || []).filter(t => String(t) === String(id)).length, 0), teamId);
}

(async () => {
  const c = new Checker('admin-corrections');
  const browser = await launchEmulatorBrowser();
  const { db } = require('./admin-sdk').getAdmin();
  try {
    // 1. Setup
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5 });
    await F.openAdmin(td, tid);
    const admin2 = await newContextPage(browser, VIEWPORTS.tv, 'admin2');
    await loginAs(admin2, ADMIN2);
    await F.openAdmin(admin2, tid);
    const tref = db.collection('tournaments').doc(tid);
    const docPhase = async () => (await tref.get()).data()?.currentPhase?.name;
    const first = (await tref.get()).data();
    c.note('tournament doc shape', `currentPhase=${JSON.stringify(first.currentPhase)} keys(queue/history)=${'gameQueue' in first}/${'gameHistory' in first}`);

    // 2. Admins see each other
    await F.walkToPhase(td, F.PHASE.VP);
    c.check('admin2 sees TD phase (VP Scoring)', await pollUntil(async () => (await F.phaseName(admin2)) === F.PHASE.VP), `td=${await F.phaseName(td)} admin2=${await F.phaseName(admin2)}`);
    await F.clickPrimary(admin2);
    c.check('TD sees phase advanced by admin2', await pollUntil(async () => (await F.phaseName(td)) === (await F.phaseName(admin2)) && (await F.phaseName(td)) !== F.PHASE.VP), `td=${await F.phaseName(td)} admin2=${await F.phaseName(admin2)}`);
    await shot(td, '01-td-after-admin2-advance'); await shot(admin2, '01-admin2-after-advance');

    // 3. Both advance at once
    const before = await F.currentPhaseKey(td);
    c.note('phase before simultaneous advance', `${before} (td label ${await F.phaseName(td)}, admin2 label ${await F.phaseName(admin2)})`);
    const results = await Promise.all([F.clickPrimary(td).catch(e => 'ERR ' + e.message), F.clickPrimary(admin2).catch(e => 'ERR ' + e.message)]);
    c.note('simultaneous primary clicks', JSON.stringify(results));
    await sleep(1500);
    const after = await docPhase();
    c.check('simultaneous advance moves exactly one phase', F.PHASE_ORDER.indexOf(after) === F.PHASE_ORDER.indexOf(before) + 1, `${before} -> ${after}`);
    await sleep(2500);
    c.check('both admins show the same phase after the race', (await F.phaseName(td)) === (await F.phaseName(admin2)), `td=${await F.phaseName(td)} admin2=${await F.phaseName(admin2)}`);
    await shot(td, '02-td-after-race'); await shot(admin2, '02-admin2-after-race');

    // 4. Two results at once
    await F.walkToPhase(td, F.PHASE.MATCHES);
    await F.startFirstMatch(td);
    const info = await ongoingInfo(td);
    c.note('match 1 sides', JSON.stringify(info));
    const tp0 = await F.teamPoints(td);
    const seen = await pollUntil(async () => !!(await ongoingInfo(admin2)), 12000);
    c.check('admin2 sees the live match', seen);
    await Promise.all([td, admin2].map(p => p.evaluate((id) => window.openQuickConfirm(id), info.id)));
    await Promise.all([td, admin2].map(p => p.waitForSelector('#resultConfirmContent .confirm-win-btn', { timeout: 8000 })));
    const labels = await td.$$eval('#resultConfirmContent .confirm-win-btn', bs => bs.map(b => b.textContent.trim().replace(/\s+/g, ' ')));
    c.note('picker options', JSON.stringify(labels));
    await shot(td, '03-td-picker'); await shot(admin2, '03-admin2-picker');
    await Promise.all([
      td.evaluate(() => document.querySelectorAll('#resultConfirmContent .confirm-win-btn')[0].click()),
      admin2.evaluate(() => { const b = document.querySelectorAll('#resultConfirmContent .confirm-win-btn'); (b[1] || b[0]).click(); })
    ]);
    await sleep(2000);
    await F.resolveFlowConfirm(td); await F.resolveFlowConfirm(admin2);
    await sleep(2500);
    const d1 = (await tref.get()).data();
    const completed = (d1.gameQueue || []).filter(m => m.id === info.id && m.status === 'completed').length;
    const hist = (d1.gameHistory || []).filter(h => h.queuedGameId === info.id);
    const winIdx = hist.length ? hist[hist.length - 1].winnerIndex : null;
    const docTotal = (d1.teams || []).reduce((n, t) => n + (t.points || 0), 0);
    const expected = winIdx != null && info.sides[winIdx] ? info.sides[winIdx].full.length : null;
    c.note('race winner', `winnerIndex=${winIdx} history entries=${hist.length} (indices ${hist.map(h => h.winnerIndex)}) docPointsDelta=${docTotal - total(tp0)} expectedForSide=${expected}`);
    c.check('two simultaneous results record one history entry', hist.length === 1, `history entries for the match: ${hist.length}`);
    c.check('two simultaneous results: match completed once in queue', completed === 1, `completed=${completed}`);
    c.check('two simultaneous results record one result (points delta = winning side credit)', expected != null && docTotal - total(tp0) === expected, `delta=${docTotal - total(tp0)} expected=${expected}`);
    const tpTd = await F.teamPoints(td);
    await pollUntil(async () => sameJson(await F.teamPoints(admin2), await F.teamPoints(td)), 6000);
    c.check('both admins agree on points after the result race', sameJson(await F.teamPoints(admin2), await F.teamPoints(td)), `td=${JSON.stringify(tpTd)} admin2=${JSON.stringify(await F.teamPoints(admin2))}`);
    c.check('admin points match the document after the race', (await F.teamPoints(td)) && Object.entries(await F.teamPoints(td)).every(([id, t]) => ((d1.teams.find(x => String(x.id) === id) || {}).points || 0) === t.points), 'td local state differs from doc');

    // 5. Wrong result + undo
    const started = await startNextMatch(td);
    c.check('second match started', started);
    const info2 = started ? await ongoingInfo(td) : null;
    c.note('match 2 sides', JSON.stringify(info2));
    if (info2) {
      const sideW = info2.sides.findIndex(s => s.full.length > 0 && info2.sides.some((o, j) => j !== info2.sides.indexOf(s) && o.full.length > 0));
      const idxW = sideW === -1 ? info2.sides.findIndex(s => s.full.length > 0) : sideW;
      const idxR = info2.sides.findIndex((s, i) => i !== idxW && s.full.length > 0);
      const W = idxW >= 0 ? info2.sides[idxW].full[0] : null;
      const R = idxR >= 0 ? info2.sides[idxR].full[0] : null;
      c.note('wrong / right team', `W=${W} R=${R}`);
      if (W) {
        const pre = await F.teamPoints(td);
        const wId = Object.keys(pre).find(k => pre[k].name === W);
        const pendPre = await pendingFor(td, wId);
        await F.confirmSlotWinner(td, 2, W);
        const mid = await F.teamPoints(td);
        c.check('wrong result: W gets +1 point', mid[wId].points === pre[wId].points + 1, `${pre[wId].points} -> ${mid[wId].points}`);
        c.check('wrong result: W gamesWon +1', mid[wId].gamesWon === pre[wId].gamesWon + 1, `${pre[wId].gamesWon} -> ${mid[wId].gamesWon}`);
        c.note('pendingHexWins for W', `before=${pendPre} after wrong result=${await pendingFor(td, wId)}`);
        await shot(td, '04-wrong-result');
        await F.undoLast(td);
        await sleep(1000);
        const un = await F.teamPoints(td);
        c.check('undo: W points restored', un[wId].points === pre[wId].points, `${un[wId].points} vs ${pre[wId].points}`);
        c.check('undo: W gamesWon restored', un[wId].gamesWon === pre[wId].gamesWon, `${un[wId].gamesWon} vs ${pre[wId].gamesWon}`);
        c.check('undo: pendingHexWins for W restored', (await pendingFor(td, wId)) === pendPre, `${await pendingFor(td, wId)} vs ${pendPre}`);
        const stillLive = await ongoingInfo(td);
        c.note('match status after undo', stillLive ? 'ongoing again' : 'not ongoing (reopened as queued or other)');
        await shot(td, '05-after-undo');
        if (R) {
          if (!stillLive) await startNextMatch(td);
          const preR = await F.teamPoints(td);
          const rId = Object.keys(preR).find(k => preR[k].name === R);
          await F.confirmSlotWinner(td, 2, R);
          const postR = await F.teamPoints(td);
          c.check('right result: R gets +1 point', postR[rId].points === preR[rId].points + 1, `${preR[rId].points} -> ${postR[rId].points}`);
        } else c.note('right result', 'no second full team on the other side, skipped');
      } else c.note('wrong result', 'match 2 has no full team on any side, skipped');
    }

    // 6. Manual points correction on team 1
    const t1 = await td.evaluate(() => String((typeof gameState !== 'undefined' ? gameState : window.gameState).teams[0].id));
    const p0 = (await F.teamPoints(td))[t1].points;
    // Round 2 (2026-12-05): every points change is a points_changed ledger line; a manual
    // correction carries source 'correction' (reason "Manual adjustment").
    const logCount = async () => (await tref.collection('actionLog').where('actionType', '==', 'points_changed').get()).docs.filter(d => d.data().payload?.source === 'correction').length;
    const log0 = await logCount();
    await td.evaluate((id) => window.openTeamDetails(Number(id)), t1);
    await sleep(600);
    await td.evaluate(() => { const d = document.querySelector('#teamDetailsBody details.points-correction'); if (d) d.open = true; });
    const clickPm = async (sel) => { await td.evaluate((s) => document.querySelector(`#teamDetailsBody ${s}`).click(), sel); await sleep(900); };
    const btnPlus = '.points-btn:last-of-type', btnMinus = '.points-btn:first-of-type';
    await clickPm(btnPlus); await clickPm(btnPlus);
    const pPlus = (await F.teamPoints(td))[t1].points;
    c.check('manual +2 raises team 1 by 2', pPlus === p0 + 2, `${p0} -> ${pPlus}`);
    await shot(td, '06-team-details-plus2');
    await clickPm(btnMinus); await clickPm(btnMinus);
    const pNet = (await F.teamPoints(td))[t1].points;
    c.check('manual +2 then -2 nets zero', pNet === p0, `${p0} -> ${pNet}`);
    await sleep(1500);
    const log1 = await logCount();
    c.check('action log gained entries for the corrections', log1 - log0 === 4, `manual adjustment entries ${log0} -> ${log1} (expected +4)`);
    const docP = ((await tref.get()).data().teams.find(t => String(t.id) === t1) || {}).points;
    c.check('document holds the corrected points', docP === p0, `doc=${docP} expected=${p0}`);

    // 7. Second admin sees the correction
    await td.evaluate(() => window.closeTeamDetails && window.closeTeamDetails());
    const agree = await pollUntil(async () => sameJson(await F.teamPoints(admin2), await F.teamPoints(td)), 5000);
    c.check('second admin sees the correction within 5 s', agree, `td=${JSON.stringify(await F.teamPoints(td))} admin2=${JSON.stringify(await F.teamPoints(admin2))}`);
    await shot(admin2, '07-admin2-final');
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
