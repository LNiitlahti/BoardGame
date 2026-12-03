// BoardGame/dev/tests/emulator/e2e-em-tv-watchdog.js
// Does the TV reload itself during a quiet 4-minute match? (view.html watchdog:
// 45 s without snapshot -> stale, +180 s -> location.reload().)
const { requireEmulatorGuard, TD, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { PHASE, openAdmin, walkToPhase, startFirstMatch, confirmSlotWinner } = require('./flow');
requireEmulatorGuard();
const shot = shots('tv-watchdog');

const QUIET_S = 240;
const POLL_S = 10;

(async () => {
  const c = new Checker('tv-watchdog');
  const browser = await launchEmulatorBrowser();
  try {
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5 });
    await openAdmin(td, tid);
    await walkToPhase(td, PHASE.MATCHES);
    await startFirstMatch(td);

    const tv = await newContextPage(browser, VIEWPORTS.tv, 'tv');
    let reloads = 0;
    tv.on('load', () => reloads++);
    await tv.goto(`${BASE_URL}/full/view.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(tv);
    await tv.waitForFunction(() => (document.getElementById('hfPhase')?.textContent || '').trim().length > 0, { timeout: 15000 });
    await sleep(3000);
    reloads = 0; // ignore the initial load
    await tv.evaluate(() => { window.__e2eMarker = 1; });
    const strip0 = await tv.$eval('#scoreStrip', e => e.innerText).catch(() => '');
    await shot(tv, '01-before-quiet');

    // Quiet period: the TD page stays open but changes nothing.
    const t0 = Date.now();
    let firstReloadAt = null;
    let markerSurvived = true;
    let sawStale = false;
    for (let s = POLL_S; s <= QUIET_S; s += POLL_S) {
      const wait = t0 + s * 1000 - Date.now();
      if (wait > 0) await sleep(wait);
      const el = Math.round((Date.now() - t0) / 1000);
      let st;
      try {
        st = await tv.evaluate(() => {
          const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
          const flagged = Array.from(document.querySelectorAll('[class*="stale"], [class*="disconnect"], [class*="offline"]')).filter(vis).map(e => e.className);
          const dot = document.querySelector('.h-dot');
          return { marker: window.__e2eMarker, phase: (document.getElementById('hfPhase')?.textContent || '').trim(), flagged, dot: dot ? dot.style.background : null };
        });
      } catch (e) { st = { marker: undefined, phase: '(evaluate failed: ' + e.message.slice(0, 60) + ')', flagged: [], dot: null }; }
      if (st.flagged.length || st.dot === 'rgb(245, 158, 11)') sawStale = true;
      if (st.marker === undefined && markerSurvived) { markerSurvived = false; firstReloadAt = el; }
      c.note(`poll t=${el}s`, `marker=${st.marker} phase="${st.phase}" loads=${reloads} dot=${st.dot} flagged=${JSON.stringify(st.flagged)}`);
      if (el === 120) await shot(tv, '02-mid-quiet');
    }
    await shot(tv, '03-after-quiet');
    c.note('stale indicator seen during quiet period', String(sawStale));
    c.check('TV does not reload during a quiet 4-minute match', reloads === 0 && markerSurvived,
      `reloads=${reloads} marker survived=${markerSurvived} first reload at ${firstReloadAt === null ? 'never' : firstReloadAt + 's'}`);

    // The TV must still follow changes afterwards.
    const stripBefore = await tv.$eval('#scoreStrip', e => e.innerText).catch(() => '');
    await confirmSlotWinner(td, 1, 'Tiimi 1');
    const changed = await tv.waitForFunction((b) => (document.getElementById('scoreStrip')?.innerText || '') !== b, { timeout: 10000 }, stripBefore).then(() => true).catch(() => false);
    c.check('TV still receives changes after the quiet period', changed, changed ? '' : `strip unchanged (started as "${strip0.replace(/\s+/g, ' ').slice(0, 80)}")`);
    await shot(tv, '04-after-change');
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
