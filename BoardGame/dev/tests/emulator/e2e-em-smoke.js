// BoardGame/dev/tests/emulator/e2e-em-smoke.js
// Proves the emulator pipe: patched loader, auth emulator login, Firestore
// emulator read, no production traffic. Fast (< 30 s). Run first in every round.
const { requireEmulatorGuard, TD, PLAYERS, PROJECT_ID } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, BASE_URL } = require('./browser');
requireEmulatorGuard();
const shot = shots('smoke');

(async () => {
  const c = new Checker('smoke');
  const browser = await launchEmulatorBrowser();
  try {
    const page = await newContextPage(browser, undefined, 'td');
    await page.goto(`${BASE_URL}/login.html`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(page);
    const projectId = await page.evaluate(() => firebase.app().options.projectId);
    c.check('project id is the demo project', projectId === PROJECT_ID, `got ${projectId}`);

    await loginAs(page, TD);
    await page.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    await waitForFirebase(page);
    await page.waitForFunction(() => !!firebase.auth().currentUser, { timeout: 20000 });
    const me = await page.evaluate(async () => (await firebase.firestore().collection('users').doc(firebase.auth().currentUser.uid).get()).data());
    c.check('god user doc readable from emulator', me && me.isGod === true, JSON.stringify(me));
    const spells = await page.evaluate(async () => (await firebase.firestore().collection('spellCards').get()).size);
    c.check('43 spell cards seeded', spells === 43, `got ${spells}`);
    await shot(page, 'home-as-god');

    const p = await newContextPage(browser, undefined, 'player01');
    await loginAs(p, PLAYERS[0]);
    await p.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    c.check('player login reaches home', true);
    c.check('no page errors', page.__errors.length + p.__errors.length === 0, [...page.__errors, ...p.__errors].join(' | '));
  } catch (err) {
    c.check('scenario completed without exception', false, err.message);
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
