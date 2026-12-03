// BoardGame/dev/tests/emulator/e2e-em-viewer.js
// TV (full/view.html) assertions per admin phase, wrong id, bare view.html, ties, winner.
const fs = require('fs');
const path = require('path');
const { requireEmulatorGuard, TD, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { PHASE, openAdmin, walkToPhase, teamPoints } = require('./flow');
requireEmulatorGuard();
const shot = shots('viewer');

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Real TV titles, read from the app source (no copy that could drift).
function readFrameTitles() {
  const src = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'full', 'scripts', 'display-manager.js'), 'utf8');
  const body = src.match(/const FRAME_PHASE_TITLES = \{([\s\S]*?)\};/)[1];
  const out = {};
  for (const m of body.matchAll(/(\w+):\s*'([^']*)'/g)) out[m[1]] = m[2];
  return out;
}
// admin label -> engine phase key (same order as PHASE_ORDER in flow.js)
const LABEL_KEY = {
  [PHASE.SETUP]: 'pre_game_setup', [PHASE.VP]: 'scoring_vp', [PHASE.HEX_SCORING]: 'scoring_hex',
  [PHASE.HEX1]: 'hex_placement_1', [PHASE.SPELL1]: 'spell_window_1', [PHASE.HEX2]: 'hex_placement_2',
  [PHASE.CHALLENGES]: 'challenges', [PHASE.SPELL2]: 'spell_window_2', [PHASE.CHALLENGE_GAME]: 'challenge_game',
  [PHASE.SPELL3]: 'spell_window_3', [PHASE.BOARD]: 'board_resolved', [PHASE.SPELL4]: 'spell_window_4',
  [PHASE.MATCHES]: 'matches_in_progress', [PHASE.ROUND_END]: 'round_advance', [PHASE.BREAK]: 'break', [PHASE.FINISHED]: 'tournament_end'
};

const tvPhase = (tv) => tv.$eval('#hfPhase', el => el.textContent.trim()).catch(() => '');
async function waitTvPhase(tv, expected, timeout = 8000) {
  const start = Date.now();
  let actual = '';
  while (Date.now() - start < timeout) {
    actual = await tvPhase(tv);
    if (actual === expected) return { ok: true, actual };
    await sleep(300);
  }
  return { ok: false, actual };
}
// {name: total} from the frame score strip (.fsc-name / .fsc-total).
const stripTotals = (tv) => tv.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('#scoreStrip .fsc')).map(e =>
  [e.querySelector('.fsc-name')?.textContent.trim(), e.querySelector('.fsc-total')?.textContent.trim()])));
const stripLeaders = (tv) => tv.evaluate(() => Array.from(document.querySelectorAll('#scoreStrip .fsc-lead .fsc-name')).map(e => e.textContent.trim()));
async function waitStripMatches(tv, pts, timeout = 10000) {
  const start = Date.now();
  let totals = {};
  while (Date.now() - start < timeout) {
    totals = await stripTotals(tv);
    if (Object.values(pts).every(t => totals[t.name] === String(t.points))) return { ok: true, totals };
    await sleep(400);
  }
  return { ok: false, totals };
}
const visibleText = (page) => page.evaluate(() => {
  const parts = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) parts.push(n.textContent.trim());
  }
  return parts.join(' | ');
});

(async () => {
  const c = new Checker('viewer');
  const browser = await launchEmulatorBrowser();
  try {
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5 });
    await openAdmin(td, tid);

    // 1. TV opens, phase title + all five team names.
    const tv = await newContextPage(browser, VIEWPORTS.tv, 'tv');
    await tv.goto(`${BASE_URL}/full/view.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(tv);
    const nonEmpty = await tv.waitForFunction(() => (document.getElementById('hfPhase')?.textContent || '').trim().length > 0, { timeout: 10000 }).then(() => true).catch(() => false);
    c.check('TV #hfPhase non-empty within 10 s', nonEmpty, `"${await tvPhase(tv)}"`);
    const names = ['Tiimi 1', 'Tiimi 2', 'Tiimi 3', 'Tiimi 4', 'Tiimi 5'];
    const stripOk = await tv.waitForFunction((ns) => { const t = (document.getElementById('scoreStrip')?.textContent || '').toLowerCase(); return ns.every(n => t.includes(n.toLowerCase())); }, { timeout: 10000 }, names).then(() => true).catch(() => false);
    c.check('TV #scoreStrip lists all 5 team names', stripOk, JSON.stringify(await stripTotals(tv)));
    await shot(tv, '01-tv-setup');

    // 2. Per-phase titles while the TD walks the flow.
    const TITLES = readFrameTitles();
    const EXPECTED = {};
    for (const [label, key] of Object.entries(LABEL_KEY)) EXPECTED[label] = TITLES[key];
    c.note('FRAME_PHASE_TITLES', JSON.stringify(TITLES));
    let nn = 1;
    const reached = await walkToPhase(td, PHASE.ROUND_END, {
      onPhase: async (label) => {
        nn++;
        const exp = EXPECTED[label];
        if (!exp) { c.note('phase without expected TV title', label); return; }
        const r = await waitTvPhase(tv, exp, 8000);
        c.check('TV title for ' + label, r.ok, `expected "${exp}", tv shows "${r.actual}"`);
        await shot(tv, `${String(nn).padStart(2, '0')}-tv-${slug(label)}`);
      }
    });
    c.note('walk ended at admin label', reached);
    // The label reached after Matches (round 2 VP Scoring) was never passed to onPhase.
    if (EXPECTED[reached]) {
      const r = await waitTvPhase(tv, EXPECTED[reached], 8000);
      c.check('TV title for ' + reached + ' (after round end)', r.ok, `expected "${EXPECTED[reached]}", tv shows "${r.actual}"`);
    }

    // 3. Score strip reflects teamPoints after the matches.
    const pts = await teamPoints(td);
    c.note('teamPoints after round 1', JSON.stringify(pts));
    const sc = await waitStripMatches(tv, pts, 10000);
    c.check('TV score strip shows every team total after matches', sc.ok, `admin ${JSON.stringify(Object.values(pts).map(t => [t.name, t.points]))} tv ${JSON.stringify(sc.totals)}`);
    await shot(tv, '50-tv-after-matches');

    // 4. Wrong tournament id.
    const tvBad = await newContextPage(browser, VIEWPORTS.tv, 'tv-bad');
    await tvBad.goto(`${BASE_URL}/full/view.html?tournamentId=does-not-exist`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(tvBad).catch(() => {});
    await sleep(8000);
    const vis = await visibleText(tvBad);
    c.note('wrong-id visible text (first 120 chars, board coordinates only)', vis.slice(0, 120));
    c.check('wrong id shows a visible not-found message', /not found|ei löydy/i.test(vis), `no not-found text among visible text (first 60: "${vis.slice(0, 60)}")`);
    await shot(tvBad, '60-tv-wrong-id');
    await tvBad.__context.close();

    // 5. Bare view.html falls back to the cached id (same context/tab as the first TV).
    await tv.goto(`${BASE_URL}/full/view.html`, { waitUntil: 'domcontentloaded' });
    await waitForFirebase(tv).catch(() => {});
    const bare = await tv.waitForFunction(() => (document.getElementById('hfPhase')?.textContent || '').trim().length > 0, { timeout: 10000 }).then(() => true).catch(() => false);
    c.note('bare view.html', 'view.html itself never writes currentTournamentId (only home/admin/god do); this TV context only ever opened view.html');
    c.check('bare view.html falls back to the cached tournament', bare, `#hfPhase "${await tvPhase(tv)}"`);
    await shot(tv, '70-tv-bare');
    if (!bare) { // keep the rest meaningful
      await tv.goto(`${BASE_URL}/full/view.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
      await waitForFirebase(tv);
    }

    // 6. Ties: raise Tiimi 4 and Tiimi 5 to the same unique top total via the admin's own
    // adjustTeamPoints (same function the team-details +/- buttons call).
    const cur = await teamPoints(td);
    const byName = Object.fromEntries(Object.entries(cur).map(([id, t]) => [t.name, { id: Number(id), ...t }]));
    const top = Math.max(...Object.values(cur).map(t => t.points)) + 3;
    for (const n of ['Tiimi 4', 'Tiimi 5']) {
      const delta = top - byName[n].points;
      await td.evaluate(async (id, d) => { for (let i = 0; i < Math.abs(d); i++) await window.adjustTeamPoints(id, d > 0 ? 1 : -1); }, byName[n].id, delta);
    }
    const tieExp = await teamPoints(td);
    const tied = await waitStripMatches(tv, tieExp, 15000);
    c.check('TV shows the tied totals', tied.ok, JSON.stringify(tied.totals));
    const leaders = await stripLeaders(tv);
    c.note('tie leader shown', `strip order ${JSON.stringify(Object.keys(tied.totals))}; .fsc-lead on [${leaders.join(', ')}] (tied top = ${top})`);
    await shot(tv, '80-tv-tie');

    // Break the tie so Tiimi 1 is the unique winner.
    const t1 = byName['Tiimi 1'];
    const need = top + 2 - (tieExp[String(t1.id)].points);
    await td.evaluate(async (id, d) => { for (let i = 0; i < d; i++) await window.adjustTeamPoints(id, 1); }, t1.id, need);
    const finalPts = await teamPoints(td);
    const best = Object.values(finalPts).reduce((a, b) => (b.points > a.points ? b : a));
    await waitStripMatches(tv, finalPts, 15000);

    // 7. Finish.
    await td.evaluate(async () => { await window.endTournamentViaPhase(); });
    const winEl = await tv.waitForSelector('.dm-winner-name', { visible: true, timeout: 15000 }).catch(() => null);
    c.check('TV shows .dm-winner-name within 15 s of ending', !!winEl);
    const winText = winEl ? await tv.$eval('.dm-winner-name', e => e.textContent.trim()) : '';
    c.check('winner name equals the leading team', winText === best.name, `tv "${winText}", leader "${best.name}" ${JSON.stringify(Object.values(finalPts).map(t => [t.name, t.points]))}`);
    await shot(tv, '99-tv-winner');
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
