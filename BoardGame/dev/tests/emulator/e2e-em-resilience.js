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

    // 6. Lost connection: admin. The click happens while the page is offline; the doc is then watched for
    // 90 s (re-read every 5 s). Console output, saveGameState() outcomes, a repair click and a reload are
    // recorded so the failure mode is stated precisely. Run twice, at two different phases.
    const consoleLog = [];
    const tConsole0 = Date.now();
    td.on('console', (m) => consoleLog.push({ ms: Date.now() - tConsole0, type: m.type(), text: m.text().replace(/\s+/g, ' ').slice(0, 220) }));
    const installSaveSpy = () => td.evaluate(() => {
      if (window.__sgSpyInstalled || typeof window.saveGameState !== 'function') return !!window.__sgSpyInstalled;
      window.__sgLog = [];
      const orig = window.saveGameState;
      window.saveGameState = async function (...args) {
        const e = { t: Date.now(), isOffline: !!window._isOffline };
        window.__sgLog.push(e);
        try { const r = await orig.apply(this, args); e.done = Date.now(); e.result = 'resolved'; return r; }
        catch (err) { e.done = Date.now(); e.result = 'rejected: ' + err.message; throw err; }
      };
      window.__sgSpyInstalled = true;
      return true;
    }).catch(() => false);
    const sgLog = () => td.evaluate(() => (window.__sgLog || []).map(e => `${e.isOffline ? 'offlineFlag' : 'onlineFlag'}:${e.result || 'PENDING'}`).join(',') || 'no calls').catch(() => 'n/a');
    const uiState = async () => `${await phaseName(td)} / local ${await currentPhaseKey(td)} / primary: ${await td.$eval('#flowPrimaryBtn', e => e.textContent.trim() + (e.disabled ? ' (disabled)' : '')).catch(() => 'n/a')}`;
    // One click, no retries (flow.clickPrimary clicks twice and polls, which would blur an offline test).
    const clickOnce = async () => {
      await td.waitForSelector('#flowPrimaryBtn:not([disabled])', { timeout: 15000 });
      const label = await td.$eval('#flowPrimaryBtn', el => el.textContent.trim());
      await td.click('#flowPrimaryBtn');
      await sleep(600);
      await resolveFlowConfirm(td);
      return label;
    };
    const pollDoc = async (from, seconds, stepMs) => {
      const t0 = Date.now();
      let v = await docPhase();
      while (v === from && Date.now() - t0 < seconds * 1000) { await sleep(stepMs); v = await docPhase(); }
      return { value: v, sec: ((Date.now() - t0) / 1000).toFixed(1) };
    };
    const offlineProbe = async (tag) => {
      await installSaveSpy();
      const a0 = await docPhase();
      const local0 = await currentPhaseKey(td);
      const logStart = consoleLog.length, errStart = td.__errors.length;
      c.note(`${tag} start`, `doc ${a0} | ${await uiState()}`);
      await td.setOfflineMode(true);
      let primaryErr = '', clicked = '';
      try { clicked = await clickOnce(); } catch (e) { primaryErr = e.message; }
      const refusal = await td.evaluate(() => `status: "${(document.getElementById('statusMessage')?.textContent || '').trim()}" | toasts: "${[...document.querySelectorAll('.toast')].map(t => t.textContent.trim()).join(' / ')}"`).catch(() => 'n/a');
      c.note(`${tag} message visible after the offline click`, refusal);
      await sleep(2000);
      const localOff = await currentPhaseKey(td);
      const flagOff = await td.evaluate(() => window._isOffline).catch(() => 'n/a');
      c.note(`${tag} while offline`, `clicked "${clicked}"${primaryErr ? ' (error: ' + primaryErr + ')' : ''}; local phase ${local0} -> ${localOff}; window._isOffline=${flagOff}; saveGameState calls: ${await sgLog()}; panel: ${await uiState()}`);
      await td.setOfflineMode(false);
      const tBack = Date.now();
      const landed = await pollDoc(a0, 10, 1000);
      const lat = landed.value !== a0 ? `landed ${((Date.now() - tBack) / 1000).toFixed(1)} s after reconnect (${landed.value})` : 'unchanged 10 s after reconnect';
      c.note(`${tag} time-to-land`, lat);
      c.note(`${tag} saveGameState calls after reconnect`, await sgLog());
      const win = consoleLog.slice(logStart);
      const bad = win.filter(m => m.type === 'error' || m.type === 'warning' || m.type === 'warn' || /error|fail|offline|cannot save|unavailable/i.test(m.text));
      c.note(`${tag} console during offline + 90 s`, `${win.length} messages, ${bad.length} error/warning/matching: ${bad.slice(0, 8).map(m => `[${m.type}@${m.ms}ms] ${m.text}`).join(' || ') || 'none'}`);
      c.note(`${tag} page errors`, td.__errors.slice(errStart).join(' | ') || 'none');
      c.note(`${tag} admin UI 90 s after reconnect`, `${await uiState()}; flowConfirmModal open: ${await isModalOpen(td, 'flowConfirmModal')}; doc ${landed.value}`);
      const title = await td.evaluate(() => { const e = document.getElementById('connectionStatus'); return e ? (e.getAttribute('title') || e.textContent.trim()) : null; });
      c.note(`${tag} connectionStatus title`, title === null ? 'element not present' : title);
      let repaired = null;
      if (landed.value === a0) {
        // Repair attempt: one more click after reconnect.
        let rep = '', repErr = '';
        try { rep = await clickOnce(); } catch (e) { repErr = e.message; }
        const fixed = await pollDoc(a0, 20, 1000);
        c.note(`${tag} repair click`, `clicked "${rep}"${repErr ? ' (error: ' + repErr + ')' : ''}; doc ${a0} -> ${fixed.value} after ${fixed.sec} s; saveGameState calls: ${await sgLog()}; panel: ${await uiState()}`);
        repaired = fixed.value;
      } else c.note(`${tag} repair click`, 'not needed, the write landed');
      // Reload: does the page show the stored or the local state?
      const localBefore = await currentPhaseKey(td);
      await td.reload({ waitUntil: 'domcontentloaded' });
      await waitForFirebase(td);
      await td.waitForFunction(`(${GS}.teams || []).length > 0`, { timeout: 60000 });
      await td.waitForFunction(() => { const n = document.getElementById('flowPhaseName'); return !!(n && n.textContent.trim() && n.textContent.trim() !== '---'); }, { timeout: 30000 }).catch(() => {});
      await sleep(2500);
      const docNow = await docPhase();
      c.note(`${tag} after reload`, `local before reload ${localBefore}; stored doc ${docNow}; page now shows ${await uiState()} (${(await currentPhaseKey(td)) === docNow ? 'matches the stored doc' : 'differs from the stored doc'})`);
      // a1 is the doc value BEFORE any repair click: only the original offline write counts as landed.
      return { a0, a1: landed.value, repaired, local0, localOff };
    };

    try { await resolveAllMatchSlots(td); } catch (e) { c.note('resolveAllMatchSlots before admin offline', e.message); }
    const p1 = await offlineProbe('offline probe 1 (End Round)');
    const a0 = p1.a0, a1 = p1.a1;
    c.note('admin offline primary', `${a0} -> ${a1}`);
    c.check('offline click is refused: page phase unchanged', p1.localOff === p1.local0, `${p1.local0} -> ${p1.localOff}`);
    c.check('offline click is refused: stored phase unchanged after reconnect', a1 === a0, `${a0} -> ${a1}`);
    c.check('after reconnect one click advances exactly one phase', a0 === 'matches_in_progress' && p1.repaired === 'scoring_vp', `${a0} -> ${p1.repaired}`);

    // Second repetition at another phase (target VP Scoring; whatever phase the walk ends at is recorded).
    try { await walkToPhase(td, PHASE.VP); } catch (e) { c.note('walk to VP Scoring for second offline probe', `${e.message} (now at ${await phaseName(td)})`); }
    const p2 = await offlineProbe(`offline probe 2 (${await phaseName(td)})`);
    c.check('second offline click is refused: stored phase unchanged after reconnect', p2.a1 === p2.a0, `${p2.a0} -> ${p2.a1}`);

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
