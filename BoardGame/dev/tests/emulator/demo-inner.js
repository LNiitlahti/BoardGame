// BoardGame/dev/tests/emulator/demo-inner.js — runs inside `firebase emulators:exec` (see demo.js).
const path = require('path');
const fs = require('fs');
const { PORTS, SLOT, TD, ADMIN2, PLAYERS, requireEmulatorGuard } = require('./config');
requireEmulatorGuard();
const { wipe } = require('./wipe');
const { seed } = require('./seed');
const { startPatchedServer } = require('./patched-server');
const { launchEmulatorBrowser, newContextPage, loginAs, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { openAdmin } = require('./flow');

const BOARDGAME_DIR = path.resolve(__dirname, '..', '..', '..');
const REPORTS_DIR = path.resolve(BOARDGAME_DIR, '..', 'reports');

(async () => {
  await startPatchedServer(BOARDGAME_DIR, PORTS.web);
  await wipe();
  await seed();
  const browser = await launchEmulatorBrowser();
  const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
  td.on('console', m => { if (m.type() !== 'log') console.log(`  [td console ${m.type()}] ${m.text().slice(0, 200)}`); });
  td.on('requestfailed', r => console.log(`  [td requestfailed] ${r.url().slice(0, 140)} ${r.failure() && r.failure().errorText}`));
  try {
    await loginAs(td, TD);
  } catch (e) {
    console.log('[demo] login failed; page url ' + td.url() + '; body starts: ' + (await td.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => '?')));
    throw e;
  }
  await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
  const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5, tid: `demo-${new Date().toISOString().slice(0, 10)}` });
  await openAdmin(td, tid);
  await browser.close();

  const base = `http://localhost:${PORTS.web}`;
  const info = {
    tournamentId: tid,
    admin: `${base}/full/admin.html?tournamentId=${tid}`,
    god: `${base}/full/god.html?tournamentId=${tid}`,
    tv: `${base}/full/view.html?tournamentId=${tid}`,
    tvWrongId: `${base}/full/view.html?tournamentId=does-not-exist`,
    team: `${base}/full/team.html?tournamentId=${tid}`,
    login: `${base}/login.html`,
    emulatorUi: `http://localhost:${PORTS.ui}`,
    accounts: { td: { email: TD.email, password: TD.password }, admin2: { email: ADMIN2.email, password: ADMIN2.password },
      players: PLAYERS.slice(0, 10).map(p => ({ email: p.email, password: p.password, name: p.firstName })) }
  };
  fs.mkdirSync(path.join(REPORTS_DIR, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(REPORTS_DIR, 'logs', `demo-ready-slot${SLOT}.json`), JSON.stringify(info, null, 2));
  console.log('\n[demo] READY. Open in your own browser:\n' + JSON.stringify(info, null, 2) + '\n[demo] Ctrl+C stops everything; all data is in the local emulator only.');
  await new Promise(() => {});
})().catch(e => { console.error('[demo] failed:', e); process.exit(1); });
