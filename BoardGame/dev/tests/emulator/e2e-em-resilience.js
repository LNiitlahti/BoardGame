// BoardGame/dev/tests/emulator/e2e-em-resilience.js
// Refresh mid-action, double-click on primary / result confirm, offline/online for
// player, TV and admin, and session expiry (disabled account).
const { requireEmulatorGuard, TD, PLAYERS, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { PHASE, PHASE_ORDER, openAdmin, phaseName, currentPhaseKey, clickPrimary, walkToPhase, resolveFlowConfirm, resolveAllMatchSlots, confirmSlotWinner, placePendingHexes, teamPoints, isModalOpen } = require('./flow');
requireEmulatorGuard();
const shot = shots('resilience');

const GS = `(typeof gameState !== 'undefined' ? gameState : window.gameState)`;
const idx = (k) => PHASE_ORDER.indexOf(k);
const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
const stripText = (page) => page.$eval('#scoreStrip', el => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => '');
const totalPoints = async (page) => Object.values(await teamPoints(page)).reduce((n, t) => n + t.points, 0);
// Largest per-team point gain between two teamPoints snapshots (side size varies, so totals are not comparable).
const maxGain = (a, b) => Math.max(0, ...Object.keys(b).map(k => (b[k].points || 0) - ((a[k] || {}).points || 0)));
const completedCount = (page) => page.evaluate(`(${GS}.gameQueue || []).filter(m => m.status === 'completed' && !m.isBreak).length`);

// Same as flow.startFirstMatch but for an arbitrary slot.
async function startSlotMatch(page, slot) {
  const hasLive = () => page.evaluate(`(${GS}.gameQueue || []).some(m => m.status === 'ongoing' && !m.isBreak)`);
  for (let guard = 0; guard < 12; guard++) {
    if (await hasLive()) return true;
    const sel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
    if (!(await page.$(sel))) { await sleep(900); continue; }
    await page.click(sel);
    await sleep(900);
    if (await isModalOpen(page, 'matchDialog')) { await page.click('#matchDialogAddBtn'); await sleep(1600); }
    if (await isModalOpen(page, 'flowConfirmModal')) { await page.click('#flowConfirmBtn'); await sleep(700); }
    await sleep(900);
  }
  return false;
}

async function waitUntil(page, fn, arg, timeout) {
  try { await page.waitForFunction(fn, { timeout, polling: 250 }, arg); return true; } catch (_) { return false; }
}

(async () => {
  const c = new Checker('resilience');
  const browser = await launchEmulatorBrowser();
  const { db, auth } = require('./admin-sdk').getAdmin();
  let tid = null;
  const docPhase = async () => {
    const d = (await db.collection('tournaments').doc(tid).get()).data() || {};
    return (d.currentPhase && d.currentPhase.name) || (d.gameState && d.gameState.currentPhase && d.gameState.currentPhase.name) || null;
  };
  try {
    // 1. Pre-conditions.
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    ({ tid } = await createLinkedTournament(browser, td, { winCondition: 200 }));
    const d0 = (await db.collection('tournaments').doc(tid).get()).data() || {};
    c.note('tournament doc keys', Object.keys(d0).join(','));
    c.note('phase field', `currentPhase.name=${d0.currentPhase && d0.currentPhase.name} gameState.currentPhase.name=${d0.gameState && d0.gameState.currentPhase && d0.gameState.currentPhase.name}`);
    await openAdmin(td, tid);
    try {
      await walkToPhase(td, PHASE.MATCHES);
      await resolveAllMatchSlots(td);
      await walkToPhase(td, PHASE.HEX1);
    } catch (e) { c.note('precondition walk stopped early', `${e.message} (now at ${await phaseName(td)})`); }
    c.note('phase after walk', `${await phaseName(td)} / ${await currentPhaseKey(td)}`);

    // 2. Refresh mid-action.
    const snap = () => td.evaluate(`({ pending: JSON.stringify(window.pendingHexWins || ${GS}.pendingHexWins || []), phase: ${GS}.currentPhase && ${GS}.currentPhase.name })`);
    const before = await snap();
    c.note('pending hex wins before refresh', before.pending);
    await td.reload({ waitUntil: 'domcontentloaded' });
    await waitForFirebase(td);
    await td.waitForFunction(`(${GS}.teams || []).length > 0`, { timeout: 60000 });
    await td.waitForFunction(() => { const n = document.getElementById('flowPhaseName'); return !!(n && n.textContent.trim() && n.textContent.trim() !== '---'); }, { timeout: 30000 }).catch(() => {});
    await sleep(2500);
    const after = await snap();
    c.check('refresh keeps pending hex wins and phase', before.pending === after.pending && before.phase === after.phase, `${before.phase} ${before.pending} -> ${after.phase} ${after.pending}`);
    await shot(td, '01-after-refresh');

    // 3. Double-click primary.
    if (await td.$eval('#flowPrimaryBtn', el => el.disabled).catch(() => true)) {
      c.note('primary disabled at Hex 1 (hex gate)', 'placing owed hexes first');
      try { await placePendingHexes(td, await phaseName(td)); } catch (e) { c.note('placePendingHexes failed', e.message); }
    }
    await td.waitForSelector('#flowPrimaryBtn:not([disabled])', { timeout: 15000 }).catch(() => {});
    const k0 = await currentPhaseKey(td);
    await td.evaluate(() => { const b = document.getElementById('flowPrimaryBtn'); b.click(); b.click(); });
    await sleep(500);
    if (await isModalOpen(td, 'flowConfirmModal')) await td.click('#flowConfirmBtn');
    await sleep(1500);
    const k1 = await docPhase();
    c.note('double-click primary phases', `${k0} -> ${k1}`);
    c.check('double-click advances exactly one phase', k1 !== null && idx(k1) === idx(k0) + 1, `${k0} -> ${k1}`);
    await sleep(1500);
    c.check('admin UI agrees with the doc after double-click', (await currentPhaseKey(td)) === k1, `${await currentPhaseKey(td)} vs ${k1}`);

    // 4. Double-click confirm result.
    let reachedMatches = true;
    try { await walkToPhase(td, PHASE.MATCHES); } catch (e) { reachedMatches = false; c.note('walk to Matches failed', `${e.message} (now at ${await phaseName(td)})`); }
    if (reachedMatches && await startSlotMatch(td, 1)) {
      const cnt0 = await completedCount(td);
      const pts0 = await totalPoints(td);
      const snap0 = await teamPoints(td);
      const mid = await td.evaluate(`(${GS}.gameQueue || []).find(m => m.status === 'ongoing' && !m.isBreak).id`);
      await td.evaluate((id) => window.openQuickConfirm(id), mid);
      await td.waitForSelector('#resultConfirmContent .confirm-win-btn', { timeout: 8000 });
      await td.evaluate(() => { const b = document.querySelector('#resultConfirmContent .confirm-win-btn'); b.click(); b.click(); });
      await sleep(1500);
      await resolveFlowConfirm(td);
      await sleep(1500);
      const cnt1 = await completedCount(td);
      const pts1 = await totalPoints(td);
      const gainDouble = maxGain(snap0, await teamPoints(td));
      c.note('double-click confirm', `completed ${cnt0} -> ${cnt1}, total points ${pts0} -> ${pts1}`);
      c.check('double-click confirm records exactly one result', cnt1 === cnt0 + 1, `completed ${cnt0} -> ${cnt1}`);
      // Reference award: a second, single-click result in slot 2 must give the same points delta.
      if (await startSlotMatch(td, 2)) {
        const snap2 = await teamPoints(td);
        await confirmSlotWinner(td, 2, 'Tiimi 1');
        const gainSingle = maxGain(snap2, await teamPoints(td));
        c.check('double-click confirm awards each team the same points as a single click', gainDouble === gainSingle && gainDouble > 0, `per-team gain double: ${gainDouble}, single: ${gainSingle}`);
      } else c.note('slot 2 match', 'could not start a second match for the single-click reference');
    } else c.note('step 4 skipped', 'no live match could be started');

    // 5. Lost and restored connection: player and TV.
    const p = await newContextPage(browser, VIEWPORTS.phone, 'phone');
    await loginAs(p, PLAYERS[0]);
    await p.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    await p.goto(`${BASE_URL}/full/team.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(p);
    const tv = await newContextPage(browser, VIEWPORTS.tv, 'tv');
    await tv.goto(`${BASE_URL}/full/view.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(tv);
    await waitUntil(p, () => (document.getElementById('scoreStrip')?.textContent || '').trim().length > 0, null, 20000);
    await waitUntil(tv, () => (document.getElementById('scoreStrip')?.textContent || '').trim().length > 0, null, 30000);
    await sleep(2000);
    const pStrip0 = await stripText(p), tvStrip0 = await stripText(tv);
    c.note('strips before', `player: ${pStrip0} | tv: ${tvStrip0}`);
    await p.setOfflineMode(true); await tv.setOfflineMode(true);
    let confirmed = false;
    if (await startSlotMatch(td, 2)) { await confirmSlotWinner(td, 2, 'Tiimi 1'); confirmed = true; }
    else try { await resolveAllMatchSlots(td); confirmed = true; } catch (e) { c.note('no match to confirm for offline test', e.message); }
    await sleep(5000);
    c.check('offline player #scoreStrip unchanged', (await stripText(p)) === pStrip0, `${pStrip0} -> ${await stripText(p)}`);
    c.check('offline TV #scoreStrip unchanged', (await stripText(tv)) === tvStrip0, `${tvStrip0} -> ${await stripText(tv)}`);
    await p.setOfflineMode(false); await tv.setOfflineMode(false);
    if (confirmed) {
      const caughtP = await waitUntil(p, (b) => (document.getElementById('scoreStrip')?.textContent || '').replace(/\s+/g, ' ').trim() !== b, pStrip0, 15000);
      const caughtT = await waitUntil(tv, (b) => (document.getElementById('scoreStrip')?.textContent || '').replace(/\s+/g, ' ').trim() !== b, tvStrip0, 15000);
      c.check('player catches up within 15 s of reconnect', caughtP, `${pStrip0} -> ${await stripText(p)}`);
      c.check('TV catches up within 15 s of reconnect', caughtT, `${tvStrip0} -> ${await stripText(tv)}`);
    }
    c.check('player page has no page errors across the outage', p.__errors.length === 0, p.__errors.join(' | '));
    c.check('TV page has no page errors across the outage', tv.__errors.length === 0, tv.__errors.join(' | '));

    // 6. Lost connection: admin.
    try { await resolveAllMatchSlots(td); } catch (e) { c.note('resolveAllMatchSlots before admin offline', e.message); }
    const a0 = await docPhase();
    await td.setOfflineMode(true);
    let primaryErr = '';
    try { await clickPrimary(td); } catch (e) { primaryErr = e.message; }
    await sleep(2000);
    await td.setOfflineMode(false);
    let a1 = a0;
    for (let i = 0; i < 20 && a1 === a0; i++) { await sleep(1000); a1 = await docPhase(); }
    c.note('admin UI after reconnect', `${await phaseName(td)} / ${await currentPhaseKey(td)}; flowConfirmModal open: ${await isModalOpen(td, 'flowConfirmModal')}; primary: ${await td.$eval('#flowPrimaryBtn', e => e.textContent.trim() + (e.disabled ? ' (disabled)' : '')).catch(() => 'n/a')}`);
    c.note('admin offline primary', `${a0} -> ${a1}${primaryErr ? ' (clickPrimary: ' + primaryErr + ')' : ''}`);
    c.check('admin write queued offline lands after reconnect (phase advanced)', a1 !== null && a1 !== a0 && idx(a1) > idx(a0) || (a0 === 'matches_in_progress' && a1 !== a0), `${a0} -> ${a1}`);
    const title = await td.evaluate(() => { const e = document.getElementById('connectionStatus'); return e ? (e.getAttribute('title') || e.textContent.trim()) : null; });
    c.note('connectionStatus title', title === null ? 'element not present' : title);

    // 7. Session expiry.
    const uid = PLAYERS[0].uid;
    try {
      await auth.updateUser(uid, { disabled: true });
      await auth.revokeRefreshTokens(uid);
      const code = await p.evaluate(() => firebase.auth().currentUser.getIdToken(true).then(() => 'refreshed').catch(e => e.code || String(e)));
      c.note('token refresh result', code);
      await p.reload({ waitUntil: 'domcontentloaded' }).catch(e => c.note('reload error', e.message));
      const re = /log ?in|kirjaudu|disabled|session|sign/i;
      let found = false;
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && !found) {
        found = await p.evaluate((src) => !!document.getElementById('loginBtn') || new RegExp(src, 'i').test(document.body.innerText || ''), re.source).catch(() => false);
        if (!found) await sleep(500);
      }
      const body = await p.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 200)).catch(() => '');
      c.check('disabled account lands on login or a clear message', found, `url ${p.url()} | ${body}`);
      await shot(p, '02-disabled-account');
    } finally {
      await auth.updateUser(uid, { disabled: false });
    }
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
