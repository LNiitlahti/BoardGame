// BoardGame/dev/tests/emulator/e2e-em-player-journey.js
// Phone player journey (team.html) plus the admin-also-player case.
const { requireEmulatorGuard, TD, PLAYERS, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament, linkUidToSlot } = require('./create-tournament');
const { PHASE, openAdmin, phaseName, walkToPhase, startFirstMatch, confirmSlotWinner } = require('./flow');
requireEmulatorGuard();
const shot = shots('player-journey');

const visible = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); return !!e && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden'; }, sel);
const text = (page, sel) => page.evaluate(s => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim(), sel);
async function waitFor(page, fn, arg, timeout) {
  try { await page.waitForFunction(fn, { timeout }, arg); return true; } catch (_) { return false; }
}

(async () => {
  const c = new Checker('player-journey');
  const browser = await launchEmulatorBrowser();
  const { db } = require('./admin-sdk').getAdmin();
  try {
    // 1. TD creates tournament and becomes a player in team 1.
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200 });
    await linkUidToSlot(td, tid, TD.uid, 0, 0);
    const tdoc = (await db.collection('tournaments').doc(tid).get()).data() || {};
    const reg = Object.values(tdoc.players || {});
    c.check('tournament player registry contains the TD uid', reg.some(p => p && p.uid === TD.uid), `registry uids: ${reg.map(p => p && p.uid).filter(Boolean).join(',')}`);

    // 2. Player02 on a phone.
    const ph = await newContextPage(browser, VIEWPORTS.phone, 'phone');
    await loginAs(ph, PLAYERS[1]);
    await ph.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    await waitForFirebase(ph);
    await sleep(1500);
    const href = await ph.evaluate(() => { const a = [...document.querySelectorAll('a')].find(x => (x.getAttribute('href') || '').includes('team.html')); if (a) a.setAttribute('data-e2e-team', '1'); return a ? a.getAttribute('href') : null; });
    if (href && await visible(ph, 'a[data-e2e-team="1"]')) { c.note('team link on home', href); await Promise.all([ph.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}), ph.tap('a[data-e2e-team="1"]').catch(() => {})]); }
    else if (href) c.note('team link on home exists but is not visible/tappable', href);
    if (!ph.url().includes('team.html')) { c.note('no team link on home.html, using direct goto', ph.url()); await ph.goto(`${BASE_URL}/full/team.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' }); }
    c.check('phone reached team.html', ph.url().includes('team.html'), ph.url());
    c.check('#scoreStrip present within 15 s', await waitFor(ph, () => !!document.getElementById('scoreStrip'), null, 15000));
    c.check('#teammatesList contains the TD first name', await waitFor(ph, n => (document.getElementById('teammatesList')?.textContent || '').includes(n), TD.firstName, 20000), await text(ph, '#teammatesList'));
    await shot(ph, '01-phone-team-home');

    // 3. Layout + status dial.
    const lay = await ph.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    c.check('phone layout has no horizontal overflow', lay.sw <= lay.iw + 1, `scrollWidth ${lay.sw} vs innerWidth ${lay.iw}`);
    if (await ph.$('#navStatusBtn')) {
      await ph.tap('#navStatusBtn'); await sleep(500);
      c.check('#navStatusDial visible after tap', await visible(ph, '#navStatusDial'));
      await ph.tap('#navStatusBtn'); await sleep(500);
    } else c.note('navStatusBtn', 'not present on this page');

    // 4. Match starts.
    await openAdmin(td, tid);
    // walkToPhase resumes from the current phase; it intermittently stalls at Challenges, so retry.
    for (let attempt = 1; attempt <= 3; attempt++) {
      try { await walkToPhase(td, PHASE.MATCHES); break; }
      catch (e) { c.note(`walkToPhase attempt ${attempt} failed`, e.message); if (attempt === 3) throw e; await sleep(3000); }
    }
    const statusBefore = await text(ph, '#statusMessage');
    await startFirstMatch(td);
    const matchSeen = await waitFor(ph, b => { const m = document.getElementById('matchPanelSection'); const s = (document.getElementById('statusMessage')?.textContent || '').trim(); const v = document.getElementById('votingSection'); return (m && m.offsetParent !== null) || (v && v.offsetParent !== null) || (s && s !== b); }, statusBefore, 15000);
    c.check('match panel, voting section or status change visible on the phone (panel is lobby-only; startFirstMatch goes straight to ongoing)', matchSeen);
    c.note('status text', await text(ph, '#statusMessage'));
    await shot(ph, '02-phone-match-visible');

    // 5. Vote.
    const voteVisible = await visible(ph, '#voteOptions .vote-option');
    if (voteVisible) {
      const errsBefore = ph.__errors.length;
      await ph.tap('#voteOptions .vote-option');
      await ph.tap('#submitVoteBtn');
      const ok = await waitFor(ph, () => /vote|ääni|recorded|submitted/i.test((document.getElementById('statusMessage')?.textContent || '') + ' ' + (document.getElementById('voteProgress')?.textContent || '') + ' ' + [...document.querySelectorAll('.toast,[class*="toast"]')].map(e => e.textContent).join(' ')), null, 5000);
      c.check('vote shows a confirmation', ok, await text(ph, '#statusMessage'));
      c.check('no page error while voting', ph.__errors.length === errsBefore, ph.__errors.slice(errsBefore).join(' | '));
    } else c.note('vote', 'voting section not visible (player team likely not in the match, or voting not open)');

    // 6. Drink counter.
    if (await visible(ph, '#drinkCounterSection .drink-btn')) {
      const read = () => ph.evaluate(() => Number(document.querySelector('#drinkCounterBody .drink-total strong')?.textContent) || 0);
      const before = await read();
      await ph.tap('#drinkCounterSection .drink-btn');
      c.check('drink counter +1 within 5 s', await waitFor(ph, b => Number(document.querySelector('#drinkCounterBody .drink-total strong')?.textContent) === b + 1, before, 5000), `before ${before}, after ${await read()}`);
    } else c.note('drink counter', 'not visible');

    // 7. Challenge.
    if (await visible(ph, '#challengeSection')) {
      const btn = await ph.$('#challengeSection button');
      if (btn) await ph.tap('#challengeSection button'); else await ph.evaluate(() => window.openChallengeModal());
      await sleep(600);
      c.check('#challengeModal opens', await visible(ph, '#challengeModal'));
      await ph.evaluate(() => window.closeChallengeModal && window.closeChallengeModal());
    } else c.note('challenge', 'challengeSection hidden outside the challenges phase');

    // 8. Result reflected on the phone score strip.
    const strip0 = await text(ph, '#scoreStrip');
    await confirmSlotWinner(td, 1, 'Tiimi 1');
    const changed = await waitFor(ph, b => (document.getElementById('scoreStrip')?.textContent || '').replace(/\s+/g, ' ').trim() !== b, strip0, 10000);
    c.check('phone #scoreStrip changes after the winner is confirmed', changed, `before: ${strip0} | after: ${await text(ph, '#scoreStrip')}`);
    const strip1 = await text(ph, '#scoreStrip');
    c.check('score strip shows Tiimi 1', /Tiimi 1/.test(strip1), strip1);
    c.note('score strip before/after', `${strip0} -> ${strip1}`);

    // 9. Admin also a player: second tab in the TD context.
    const tab = await td.__context.newPage();
    await tab.setViewport(VIEWPORTS.tv);
    tab.__errors = [];
    tab.on('pageerror', e => tab.__errors.push(`tdtab: ${e.message}`));
    tab.on('dialog', d => d.accept());
    await tab.goto(`${BASE_URL}/full/team.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
    await waitFor(tab, n => (document.getElementById('teammatesList')?.textContent || '').includes(n), PLAYERS[1].firstName, 20000);
    c.check('admin-as-player tab has no page error', tab.__errors.length === 0, tab.__errors.join(' | '));
    c.check('admin-as-player #teammatesList includes teammate', (await text(tab, '#teammatesList')).includes(PLAYERS[1].firstName), await text(tab, '#teammatesList'));
    await sleep(2000);
    c.check('admin page still responds', (await phaseName(td)).length > 0, await phaseName(td));
    await shot(tab, '04-admin-as-player-tab');
    await tab.close();

    // 10. Chat sender name.
    await ph.bringToFront();
    if (await ph.$('.chat-fab')) {
      await ph.tap('.chat-fab'); await sleep(500);
    }
    const inputSel = await ph.evaluate(() => { const e = document.querySelector('#chatInput') || document.querySelector('.chat-input') || document.querySelector('[id*="chat" i] input, [id*="chat" i] textarea'); if (!e) return null; e.setAttribute('data-e2e-chat', '1'); return '[data-e2e-chat="1"]'; });
    if (inputSel) {
      await ph.tap(inputSel); await ph.type(inputSel, 'moi'); await ph.keyboard.press('Enter');
      await sleep(3000);
      const sender = await ph.evaluate(() => { const m = [...document.querySelectorAll('.chat-msg.mine .chat-msg-sender, .chat-msg-sender')]; return m.length ? m[m.length - 1].textContent.trim() : ''; });
      c.check('chat message appeared with a sender label', sender.length > 0, `sender "${sender}"`);
      c.check('chat sender shows a name, not an email', !/@e2e\.test/.test(sender), sender);
    } else c.note('chat', 'no chat input found on team.html');
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
