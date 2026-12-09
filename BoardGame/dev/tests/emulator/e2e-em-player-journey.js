// BoardGame/dev/tests/emulator/e2e-em-player-journey.js
// Phone player journey (team.html) plus the admin-also-player case.
const { requireEmulatorGuard, TD, PLAYERS, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament, linkUidToSlot } = require('./create-tournament');
const { PHASE, openAdmin, phaseName, walkToPhase, startFirstMatch, confirmSlotWinner, resolveFlowConfirm, isModalOpen } = require('./flow');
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
    // Round 1 (f7b60a9) renamed the card's button: "Go to my team", id goToMyTeamBtn.
    const btnSel = '#goToMyTeamBtn';
    const btnVisible = await visible(ph, btnSel);
    c.check('home.html My Team card has a visible "Go to my team" button on a phone', btnVisible, `selector ${btnSel}`);
    if (btnVisible) {
      await Promise.all([
        ph.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
        ph.tap(btnSel).catch(() => {})
      ]);
      c.check('"Go to my team" button opens team.html', ph.url().includes('team.html'), ph.url());
    }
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
      // Spam guard: the second tap inside the 10 s cooldown is refused (buttons disabled, countdown shown).
      const disabledNow = await ph.evaluate(() => [...document.querySelectorAll('#drinkCounterBody .drink-btn')].every(b => b.disabled));
      c.check('drink buttons disabled right after a tap', disabledNow, await text(ph, '#drinkCounterBody .drink-cooldown'));
      await ph.evaluate(() => window.logDrink('beer'));
      await sleep(1500);
      c.check('second tap inside the cooldown adds nothing', await read() === before + 1, `total ${await read()}, expected ${before + 1}`);
      // Misclick: "-1" takes one back straight away (own cooldown), then is disabled for 10 s.
      await ph.tap('#drinkCounterSection .drink-remove-btn:not([disabled])');
      c.check('drink -1 takes the misclick back within 5 s', await waitFor(ph, b => Number(document.querySelector('#drinkCounterBody .drink-total strong')?.textContent) === b, before, 5000), `before ${before}, after ${await read()}`);
      const removeDisabled = await ph.evaluate(() => [...document.querySelectorAll('#drinkCounterBody .drink-remove-btn')].every(b => b.disabled));
      c.check('-1 buttons disabled right after a removal', removeDisabled, await text(ph, '#drinkCounterBody .drink-cooldown'));
      await ph.evaluate(() => document.querySelector('#drinkCounterSection')?.scrollIntoView({ block: 'center' }));
      await sleep(400);
      await shot(ph, '03-phone-drink-counter');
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

    // 8b. Team-scoped upcoming / past match lists on team.html.
    {
      // Make sure a match is queued but NOT started (upcoming) by generating slot 2 only.
      try {
        const slotInfo = await td.evaluate(() => { const gs = (typeof gameState !== 'undefined' ? gameState : window.gameState); return { slots: gs.currentPhase?.slots || null, labels: [...document.querySelectorAll('button[onclick^="runSlotPrimaryAction"]')].map(b => `${b.getAttribute('onclick')}="${b.textContent.trim()}"${b.disabled ? ' (disabled)' : ''}`) }; });
        c.note('phase slots before queueing an upcoming match', JSON.stringify(slotInfo));
        const sel2 = 'button[onclick="runSlotPrimaryAction(2)"]';
        if (await td.$(sel2)) {
          const before = await td.evaluate(() => (gameState.gameQueue || []).length);
          await td.click(sel2); await sleep(900);
          if (await isModalOpen(td, 'matchDialog')) { await td.click('#matchDialogAddBtn'); await sleep(1600); }
          await resolveFlowConfirm(td); await sleep(900);
          const after = await td.evaluate(() => (gameState.gameQueue || []).map(m => m.status));
          c.note('slot 2 queueing', `queue ${before} -> ${after.length}: ${JSON.stringify(after)}`);
        } else c.note('slot 2 queueing', 'no slot 2 primary button on the admin page');
      } catch (e) { c.note('slot 2 queueing failed', e.message); }
      const snap = await td.evaluate(() => {
        const gs = (typeof gameState !== 'undefined' ? gameState : window.gameState);
        const teamOfPid = pid => String((gs.players?.[pid] || {}).teamId ?? '');
        const sideIds = side => (side.playerIds || (side.players || []).map(p => (typeof p === 'string' ? p : (p.id || p.playerId || p.uid)))).filter(Boolean);
        const queue = (gs.gameQueue || []).map(m => ({ id: m.id, game: m.game || m.gameType || m.gameId, status: m.status, isBreak: !!m.isBreak, isChallenge: !!m.isChallenge, teamIds: [...new Set((m.teams || m.sides || []).flatMap(sideIds).map(teamOfPid).filter(Boolean))] }));
        const history = (gs.gameHistory || []).map(h => ({ game: h.gameId || h.gameType || h.game, teamIds: [...new Set([...(h.winningPlayerIds || []), ...(h.losingPlayerIds || [])].map(teamOfPid).filter(Boolean))], hasIds: !!((h.winningPlayerIds || []).length || (h.losingPlayerIds || []).length) }));
        const uidTeam = {}; const teamPlayerNames = {};
        Object.entries(gs.players || {}).forEach(([pid, p]) => {
          if (p.uid) uidTeam[p.uid] = String(p.teamId);
          const tid = String(p.teamId);
          (teamPlayerNames[tid] = teamPlayerNames[tid] || []).push(...['name', 'nickname', 'displayName', 'gameNick', 'firstName'].map(k => p[k]).filter(v => typeof v === 'string' && v.trim()));
        });
        return { first: JSON.stringify((gs.gameQueue || [])[0] || null).slice(0, 1500), queue, history, uidTeam, teamPlayerNames, teams: (gs.teams || []).map(t => ({ id: String(t.id), name: t.name })) };
      });
      c.note('gameQueue[0] shape (from TD page)', snap.first);
      c.note('queue summary', JSON.stringify(snap.queue.map(q => `${q.status}${q.isBreak ? '/break' : ''}:[${q.teamIds.join(',')}]`)));
      c.note('history summary', JSON.stringify(snap.history));
      const realQ = snap.queue.filter(q => !q.isBreak);
      const doneQ = realQ.filter(q => q.status === 'completed');
      const upcomingFor = tidTeam => realQ.filter(q => q.status !== 'completed' && q.teamIds.includes(tidTeam));
      const historyFor = tidTeam => snap.history.filter(h => h.teamIds.includes(tidTeam));
      const accTeam = acc => snap.uidTeam[acc.uid];
      const doneTeams = new Set(doneQ.flatMap(q => q.teamIds));
      const candidates = PLAYERS.slice(1, 10).filter(a => accTeam(a));
      const inAcc = candidates.find(a => doneTeams.has(accTeam(a))) || PLAYERS[1];
      const outAcc = candidates.find(a => !doneTeams.has(accTeam(a)) && upcomingFor(accTeam(a)).length) || candidates.find(a => !doneTeams.has(accTeam(a)));
      c.note('team-scope players', `in-match ${inAcc && inAcc.uid} team ${inAcc && accTeam(inAcc)}; out-of-match ${outAcc && outAcc.uid} team ${outAcc && accTeam(outAcc)}; teams in completed matches: ${[...doneTeams].join(',')}`);

      const phones = { [PLAYERS[1].uid]: ph };
      const openPhoneFor = async acc => {
        if (phones[acc.uid]) return phones[acc.uid];
        const p = await newContextPage(browser, VIEWPORTS.phone, `phone-${acc.uid}`);
        await loginAs(p, acc);
        await p.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
        await p.goto(`${BASE_URL}/full/team.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
        await waitFor(p, () => (document.getElementById('teammatesList')?.textContent || '').trim().length > 0, null, 20000);
        phones[acc.uid] = p;
        return p;
      };
      const readLists = p => p.evaluate(() => {
        const norm = s => (s || '').replace(/\s+/g, ' ').trim();
        const cards = [...document.querySelectorAll('#upcomingMatchesList .mc')].map(e => ({ text: norm(e.textContent), players: [...e.querySelectorAll('.mc-player')].map(x => norm(x.textContent)), hasOurSide: !!e.querySelector('.mc-you') }));
        const hist = [...document.querySelectorAll('#recentEventsList .rc')].map(e => ({ text: norm(e.textContent), isResult: !!e.querySelector('.rc-matchup'), win: [...e.querySelectorAll('.rc-win')].map(x => norm(x.textContent)).filter(t => t && t !== 'WIN'), loss: [...e.querySelectorAll('.rc-loss')].map(x => norm(x.textContent)) }));
        const mp = document.getElementById('matchPanelSection');
        return { upcomingText: norm(document.getElementById('upcomingMatchesList')?.textContent), cards, hist, histText: norm(document.getElementById('recentEventsList')?.textContent), panelVisible: !!mp && mp.offsetParent !== null, panelText: norm(mp?.textContent), panelSubtitle: norm(document.getElementById('matchPanelSubtitle')?.textContent), statusText: norm(document.getElementById('statusMessage')?.textContent) };
      });
      const shotSection = async (p, sel, name) => { await p.evaluate(s => document.querySelector(s)?.scrollIntoView({ block: 'center' }), sel); await sleep(400); await shot(p, name); };
      const settle = async p => { await sleep(3500); return readLists(p); };

      const results = {};
      for (const [label, acc] of [['in-match', inAcc], ['out-of-match', outAcc]]) {
        if (!acc) { c.note(`team-scope ${label}`, 'no suitable linked player found'); continue; }
        const p = await openPhoneFor(acc);
        const tm = accTeam(acc);
        const r = await settle(p);
        results[label] = { acc, tm, r };
        c.note(`${label} ${acc.uid} (team ${tm}) upcoming text`, r.upcomingText);
        c.note(`${label} ${acc.uid} history text`, r.histText);
        c.note(`${label} ${acc.uid} next-match panel`, `visible=${r.panelVisible} subtitle="${r.panelSubtitle}" status="${r.statusText}"`);
        const expectedUp = upcomingFor(tm);
        const names = snap.teamPlayerNames[tm] || [];
        const foreign = r.cards.filter(cd => !cd.hasOurSide && !names.some(n => cd.text.includes(n)));
        if (r.cards.length === 0) {
          const emptyOk = /No upcoming matches scheduled/.test(r.upcomingText);
          // team.html shows the team's next match in "Your Next Match" and leaves it out of
          // "Upcoming Matches" (renderUpcomingMatches skips currentDisplayedMatchId), so a
          // team with exactly one scheduled match legitimately has an empty list.
          const shownInPanel = r.panelVisible && names.some(n => r.panelText.includes(n));
          const listOk = emptyOk && (expectedUp.length === 0 || (expectedUp.length === 1 && shownInPanel));
          c.check(`upcoming list shows only own team matches (${label}, team ${tm})`, listOk, `rendered 0 cards, text "${r.upcomingText}"; queue has ${expectedUp.length} not-done matches for team ${tm}; next-match panel visible=${r.panelVisible} shows own player=${shownInPanel}`);
          if (expectedUp.length === 0) c.note(`${label} upcoming list legitimately empty`, r.upcomingText);
          else if (shownInPanel) c.note(`${label} single upcoming match shown in the next-match panel, list empty by design`, r.panelSubtitle);
        } else {
          c.check(`upcoming list shows only own team matches (${label}, team ${tm})`, foreign.length === 0 && r.cards.length <= expectedUp.length, `rendered ${r.cards.length} cards, ${foreign.length} without own team: ${JSON.stringify(foreign.map(f => f.text))}; queue not-done for team ${tm}: ${expectedUp.length}; cards: ${JSON.stringify(r.cards.map(x => x.text))}`);
        }
        await shotSection(p, '#upcomingMatchesSection', `05-${label}-upcoming-list`);
        await shotSection(p, '#recentEventsSection', `06-${label}-recent-events`);
        await shotSection(p, '#matchPanelSection', `07-${label}-next-match-panel`);
      }

      // Check 2: past results.
      const rin = results['in-match'], rout = results['out-of-match'];
      const resCards = x => (x ? x.r.hist.filter(h => h.isResult) : []);
      if (!rin && !rout) c.check('past results list shows own team match', false, 'no phones to inspect');
      else {
        const inCards = resCards(rin), outCards = resCards(rout);
        const bothEmpty = (!rin || rin.r.hist.length === 0 || /No recent events/.test(rin.r.histText)) && (!rout || rout.r.hist.length === 0 || /No recent events/.test(rout.r.histText));
        const expIn = rin ? historyFor(rin.tm).length : 0;
        const expOut = rout ? historyFor(rout.tm).length : 0;
        const inOk = !!rin && inCards.length >= 1 && inCards.some(h => h.win.length || h.loss.length) && inCards.length <= Math.max(expIn, 1);
        const outOk = !rout || outCards.length === expOut;
        c.check('past results list shows own team match', !bothEmpty && inOk && outOk,
          bothEmpty ? 'history section empty for both' : `in-match cards ${inCards.length} (expected ${expIn}): ${JSON.stringify(inCards.map(h => h.text))}; out-of-match cards ${outCards.length} (expected ${expOut}): ${JSON.stringify(outCards.map(h => h.text))}; out-of-match all history text "${rout ? rout.r.histText : 'n/a'}"`);
      }

      // Check 3: scheduled team must not see two empty sections.
      let c3done = false;
      for (const [label, x] of Object.entries(results)) {
        const scheduled = upcomingFor(x.tm);
        if (!scheduled.length) { c.note(`check3 ${label}`, `team ${x.tm} has no scheduled match in the queue, skipped`); continue; }
        c3done = true;
        const panelFilled = x.r.panelVisible && x.r.panelText.length > 0 && !/No matches assigned/.test(x.r.panelText);
        c.check('next-match panel and upcoming list are not both empty for a scheduled team', panelFilled || x.r.cards.length > 0, `${label} team ${x.tm} has ${scheduled.length} scheduled in queue; panelVisible=${x.r.panelVisible} panel="${x.r.panelText.slice(0, 200)}"; upcoming="${x.r.upcomingText.slice(0, 200)}"`);
      }
      if (!c3done) c.note('check3', 'no checked player had a scheduled match, so the check was not evaluated');
      for (const [uid, p] of Object.entries(phones)) if (p !== ph) await p.__context.close().catch(() => {});
    }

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
