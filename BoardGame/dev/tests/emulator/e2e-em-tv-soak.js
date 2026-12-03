// BoardGame/dev/tests/emulator/e2e-em-tv-soak.js
// Long-running TV soak: view.html open on a live MATCHES tournament while the
// TD makes a small write every other 30 s tick. --minutes=N (default 60).
const { requireEmulatorGuard, TD, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { PHASE, openAdmin, walkToPhase, startFirstMatch, teamPoints } = require('./flow');
requireEmulatorGuard();
const shot = shots('tv-soak');

const arg = process.argv.slice(2).find(a => a.startsWith('--minutes='));
const MINUTES = Math.max(1, Number(arg ? arg.slice(10) : 60) || 60);
const SAMPLE_MS = 10000;
const WRITE_MS = 30000;

(async () => {
  const c = new Checker('tv-soak');
  const browser = await launchEmulatorBrowser();
  try {
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5 });
    await openAdmin(td, tid);
    await walkToPhase(td, PHASE.MATCHES);
    await startFirstMatch(td);
    c.note('setup', `tournament ${tid} in Matches with a live match; soak for ${MINUTES} min`);

    const tv = await newContextPage(browser, VIEWPORTS.tv, 'tv');
    let reloads = 0;
    tv.on('load', () => { reloads++; });
    await tv.goto(`${BASE_URL}/full/view.html?tournamentId=${encodeURIComponent(tid)}`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(tv);
    await tv.waitForFunction(() => { const e = document.getElementById('hfPhase'); return e && e.textContent.trim(); }, { timeout: 60000 });
    await sleep(2000);
    reloads = 0; // count only reloads after the initial load
    await shot(tv, '01-start');

    const phaseText = () => tv.evaluate(() => (document.getElementById('hfPhase')?.textContent || '').trim()).catch(() => '?');
    const heap = async () => (await tv.metrics()).JSHeapUsedSize;
    const mb = b => (b / 1048576).toFixed(1);

    const first = await heap();
    let last = first, peak = first, writes = 0, writeErrors = 0;
    let curPhase = await phaseText();
    const phases = new Set([curPhase]);
    const startAt = Date.now(), endAt = startAt + MINUTES * 60000;
    let nextWrite = startAt + WRITE_MS, nextMinute = startAt + 60000, tick = 0;

    while (Date.now() < endAt) {
      await sleep(SAMPLE_MS);
      const now = Date.now();
      last = await heap(); peak = Math.max(peak, last);
      curPhase = await phaseText();
      phases.add(curPhase);
      if (now >= nextWrite) {
        nextWrite += WRITE_MS; tick++;
        if (tick % 2 === 1) { // odd ticks write (+1 then -1); even ticks stay silent
          try {
            const before = (await teamPoints(td))['1']?.points ?? 0;
            await td.evaluate(async () => { await adjustTeamPoints(1, 1); await adjustTeamPoints(1, -1); });
            writes++;
            const after = (await teamPoints(td))['1']?.points ?? 0;
            if (after !== before) { writeErrors++; c.note('write drift', `team 1 points ${before} -> ${after}`); }
          } catch (e) { writeErrors++; c.note('write error', e.message.slice(0, 150)); }
        }
      }
      if (now >= nextMinute) {
        nextMinute += 60000;
        const min = Math.round((now - startAt) / 60000);
        c.note(`minute ${min}`, `reloads=${reloads} heapMB=${mb(last)} errors=${tv.__errors.length} phase="${curPhase}"`);
      }
    }
    await shot(tv, '02-end');
    c.note('summary', `writes=${writes} peakHeapMB=${mb(peak)} phases=${JSON.stringify([...phases])}`);
    c.check('no reloads', reloads === 0, `${reloads} reload(s)`);
    c.check('heap growth under 3x', last < 3 * first, `${mb(first)}MB -> ${mb(last)}MB`);
    c.check('no page errors', tv.__errors.length === 0, tv.__errors.slice(0, 3).join(' | '));
    c.check('TD writes all succeeded', writeErrors === 0, `${writeErrors} failure(s) of ${writes}`);
    c.check('TV phase text never blank', ![...phases].some(p => !p || p === '?'), JSON.stringify([...phases]));
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
