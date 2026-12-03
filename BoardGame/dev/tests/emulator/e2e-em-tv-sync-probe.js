// BoardGame/dev/tests/emulator/e2e-em-tv-sync-probe.js
// Timeline probe (optional scenario): how long does an admin phase click take to reach
// (a) the stored tournament document and (b) the TV's frame header? Prints one line per
// change for 70 s. Observation only; changes nothing in the app.
const { requireEmulatorGuard, TD } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, sleep, BASE_URL, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { openAdmin, clickPrimary, currentPhaseKey } = require('./flow');
const { getAdmin } = require('./admin-sdk');
requireEmulatorGuard();

(async () => {
  const c = new Checker('tv-sync-probe');
  const browser = await launchEmulatorBrowser();
  const { db } = getAdmin();
  try {
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5 });
    const tCreated = Date.now();
    await openAdmin(td, tid);
    c.note('openAdmin done', `${Date.now() - tCreated} ms after creation`);

    const tv = await newContextPage(browser, VIEWPORTS.tv, 'tv');
    tv.on('console', m => { if (m.type() !== 'log') console.log(`  [tv console ${m.type()}] ${m.text().slice(0, 160)}`); });
    await tv.goto(`${BASE_URL}/full/view.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(tv);
    const t0 = Date.now();
    const el = () => String(Date.now() - t0).padStart(6, ' ');
    let last = '';
    const sample = async () => {
      const adminPhase = await currentPhaseKey(td).catch(() => 'ERR');
      const doc = await db.collection('tournaments').doc(tid).get().then(d => d.data() || {}).catch(() => ({}));
      const docPhase = doc.currentPhase && doc.currentPhase.name;
      const tvState = await tv.evaluate(() => ({
        hf: (document.getElementById('hfPhase') || {}).textContent || '',
        conn: (() => { try { return connectionState; } catch (e) { return '?'; } })(),
        lastSnap: (() => { try { return Date.now() - lastSnapshotAt; } catch (e) { return -1; } })()
      })).catch(() => ({ hf: 'ERR', conn: 'ERR', lastSnap: -1 }));
      const line = `admin=${adminPhase} doc=${docPhase} tv="${tvState.hf.trim()}" conn=${tvState.conn}`;
      if (line !== last) { console.log(`  [${el()} ms] ${line} (tv last snapshot ${tvState.lastSnap} ms ago)`); last = line; }
    };
    const clicks = [2000, 14000, 26000];
    let ci = 0;
    const end = t0 + 70000;
    while (Date.now() < end) {
      await sample();
      if (ci < clicks.length && Date.now() - t0 >= clicks[ci]) {
        ci++;
        const before = await currentPhaseKey(td);
        clickPrimary(td).then(async () => console.log(`  [${el()} ms] click ${ci} done: admin ${before} -> ${await currentPhaseKey(td)}`)).catch(e => console.log(`  [${el()} ms] click ${ci} failed: ${e.message}`));
      }
      await sleep(400);
    }
    c.check('probe ran', true);
  } catch (e) {
    c.check('probe ran', false, e.message);
  } finally {
    c.finish(browser);
    await browser.close().catch(() => {});
  }
})();
