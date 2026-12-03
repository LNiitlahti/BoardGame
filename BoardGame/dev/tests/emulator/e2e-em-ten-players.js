// BoardGame/dev/tests/emulator/e2e-em-ten-players.js
// Ten phone players on team.html at once: fan-out latency of a match going live,
// simultaneous voting, and score strip updates after the admin confirms a winner.
const { requireEmulatorGuard, TD, PLAYERS, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, newPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { PHASE, openAdmin, walkToPhase, startFirstMatch, confirmSlotWinner } = require('./flow');
requireEmulatorGuard();
const shot = shots('ten-players');

const GS = `(typeof gameState !== 'undefined' ? gameState : window.gameState)`;

// Installs a watcher inside the TD page that stamps Date.now() the first time `cond` holds.
async function armTdWatcher(td, key, condSrc) {
  await td.evaluate((k, src) => {
    window.__stamps = window.__stamps || {};
    delete window.__stamps[k];
    const f = new Function('gs', `return (${src})(gs);`);
    const iv = setInterval(() => {
      try {
        const gs = (typeof gameState !== 'undefined' ? gameState : window.gameState);
        if (gs && f(gs)) { window.__stamps[k] = Date.now(); clearInterval(iv); }
      } catch (_) {}
    }, 50);
  }, key, condSrc);
}
async function tdStamp(td, key, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await td.evaluate(k => (window.__stamps || {})[k] || null, key);
    if (v) return v;
    await sleep(100);
  }
  return null;
}

async function pageSnapshot(p) {
  return p.evaluate(() => {
    const vis = id => { const e = document.getElementById(id); return !!(e && e.offsetParent !== null && getComputedStyle(e).display !== 'none'); };
    const txt = id => (document.getElementById(id)?.textContent || '').trim();
    return { panel: vis('matchPanelSection'), status: txt('statusMessage'), strip: txt('scoreStrip') };
  }).catch(() => ({ panel: false, status: '', strip: '' }));
}

// Per page: Date.now() when `changed(base, now)` first holds (null on timeout).
async function detectAll(pages, bases, changed, maxMs = 15000) {
  return Promise.all(pages.map(async (p, i) => {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      const now = await pageSnapshot(p);
      if (changed(bases[i], now)) return Date.now();
      await sleep(250);
    }
    return null;
  }));
}

(async () => {
  const c = new Checker('ten-players');
  const browser = await launchEmulatorBrowser();
  const pages = [];
  let td;
  try {
    td = await newPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5 });

    // 1. Ten phones, sequential logins.
    const t0 = Date.now();
    for (let n = 0; n < 10; n++) {
      const p = await newContextPage(browser, VIEWPORTS.phone, 'p' + (n + 1));
      pages.push(p);
      await loginAs(p, PLAYERS[n]);
      await p.goto(`${BASE_URL}/full/team.html?tournamentId=${tid}`, { waitUntil: 'domcontentloaded' });
      await waitForFirebase(p);
    }
    c.note('login of 10 players', `${Date.now() - t0} ms`);
    const stripOk = await Promise.all(pages.map(p => p.waitForFunction(() => (document.getElementById('scoreStrip')?.textContent || '').trim().length > 0, { timeout: 30000 }).then(() => true).catch(() => false)));
    c.check('all 10 show #scoreStrip', stripOk.every(Boolean), `missing: ${stripOk.map((o, i) => o ? null : 'p' + (i + 1)).filter(Boolean).join(',')}`);
    const errs1 = pages.flatMap(p => p.__errors);
    c.check('no page errors after load', errs1.length === 0, errs1.slice(0, 3).join(' | '));
    await shot(pages[0], 'p1-loaded'); await shot(pages[9], 'p10-loaded');

    // 2. Match goes live.
    await openAdmin(td, tid);
    await walkToPhase(td, PHASE.MATCHES);
    const bases2 = [];
    for (const p of pages) bases2.push(await pageSnapshot(p));
    await armTdWatcher(td, 'live', `gs => (gs.gameQueue || []).some(m => m.status === 'ongoing' && !m.isBreak)`);
    const detectP = detectAll(pages, bases2, (b, n) => (n.panel && !b.panel) || n.status !== b.status, 60000);
    await startFirstMatch(td);
    const liveAt = await tdStamp(td, 'live') || Date.now();
    const det2 = await detectP;
    const lat2 = det2.map(d => d ? Math.max(0, d - liveAt) : null);
    const fails2 = lat2.map((l, i) => (l === null || l > 15000) ? 'p' + (i + 1) : null).filter(Boolean);
    const max2 = Math.max(...lat2.filter(l => l !== null), 0);
    c.check('all 10 saw the match within 15 s', fails2.length === 0, `max ${max2} ms, failures: ${fails2.join(',') || 'none'}`);
    c.note('match fan-out latency per player (ms)', lat2.map((l, i) => `p${i + 1}=${l === null ? 'never' : l}`).join(' '));
    await shot(pages[0], 'p1-match');

    // 3. Simultaneous votes.
    const voteErrConsole = [];
    pages.forEach((p, i) => p.on('console', m => { const t = m.text(); if (t.includes('Error submitting vote')) voteErrConsole.push(`p${i + 1}: ${t.slice(0, 200)}`); }));
    const voteRes = await Promise.all(pages.map(async (p) => {
      try {
        if (!(await p.$('#voteOptions .vote-option'))) return 'no-vote-ui';
        await p.tap('#voteOptions .vote-option');
        await p.tap('#submitVoteBtn');
        return 'voted';
      } catch (e) { return 'err:' + e.message.slice(0, 60); }
    }));
    const readVotes = () => td.evaluate(() => {
      const gs = (typeof gameState !== 'undefined' ? gameState : window.gameState);
      const out = [];
      (gs.gameQueue || []).forEach(m => (m.votes || []).forEach(v => out.push({ match: m.id, uid: v.uid })));
      return out;
    });
    const tapped = voteRes.filter(r => r === 'voted').length;
    const voteT0 = Date.now();
    let votes = await readVotes();
    let voteMs = null;
    while (true) {
      if (votes.length >= tapped) { voteMs = Date.now() - voteT0; break; }
      if (Date.now() - voteT0 >= 30000) break;
      await sleep(1000);
      votes = await readVotes();
    }
    c.note('time until all votes recorded (ms)', voteMs === null ? 'never within 30 s' : String(voteMs));
    const errs3 = pages.flatMap(p => p.__errors);
    c.check('no page errors after simultaneous voting', errs3.length === 0, errs3.slice(0, 3).join(' | '));
    c.note('vote UI tapped', voteRes.map((r, i) => `p${i + 1}=${r}`).join(' '));
    c.note('votes recorded', `${votes.length} in gameQueue (UI tapped on ${tapped} pages)`);
    const statuses = await Promise.all(pages.map(p => p.evaluate(() => document.getElementById('statusMessage')?.textContent?.trim() || '').catch(() => '')));
    c.note('vote status per phone', statuses.map((s, i) => `p${i + 1}=${s}`).join(' '));
    const badStatus = statuses.map((s, i) => `p${i + 1}=${s}`).filter(s => s.includes('Error submitting vote'));
    c.check('no phone reported a vote error', badStatus.length === 0 && voteErrConsole.length === 0, `statuses: ${badStatus.join(' | ') || 'none'}; console: ${voteErrConsole.join(' | ') || 'none'}`);
    const seen = {}; let dup = [];
    votes.forEach(v => { const k = v.match + '|' + v.uid; if (seen[k]) dup.push(k); seen[k] = 1; });
    c.check('no duplicate votes per uid', dup.length === 0, dup.join(','));
    if (tapped > 0) c.check('recorded votes match tapped submissions (no lost votes)', votes.length >= tapped, `recorded ${votes.length}, tapped ${tapped}`);

    // 4. Admin confirms; score strips update.
    const bases4 = [];
    for (const p of pages) bases4.push(await pageSnapshot(p));
    await armTdWatcher(td, 'done', `gs => !(gs.gameQueue || []).some(m => m.status === 'ongoing' && !m.isBreak)`);
    const stillLive = await td.evaluate(() => ((typeof gameState !== 'undefined' ? gameState : window.gameState).gameQueue || []).some(m => m.status === 'ongoing' && !m.isBreak));
    const detect4P = detectAll(pages, bases4, (b, n) => n.strip !== b.strip, 15000);
    if (stillLive) await confirmSlotWinner(td, 1, 'Tiimi 1');
    else c.note('match already auto-completed by votes', 'confirmSlotWinner skipped');
    const doneAt = await tdStamp(td, 'done') || Date.now();
    const det4 = await detect4P;
    const lat4 = det4.map(d => d ? Math.max(0, d - doneAt) : null);
    const fails4 = lat4.map((l, i) => l === null ? 'p' + (i + 1) : null).filter(Boolean);
    const max4 = Math.max(...lat4.filter(l => l !== null), 0);
    c.check('all 10 score strips updated within 15 s', fails4.length === 0, `max ${max4} ms, failures: ${fails4.join(',') || 'none'}`);
    c.note('score strip latency per player (ms)', lat4.map((l, i) => `p${i + 1}=${l === null ? 'never' : l}`).join(' '));
    const errs4 = pages.flatMap(p => p.__errors);
    c.check('no page errors at end', errs4.length === 0, errs4.slice(0, 3).join(' | '));
    await shot(pages[0], 'p1-after');

    // 5. Ready check visibility.
    const ready = await Promise.all(pages.map(p => p.evaluate(() => Array.from(document.querySelectorAll('[id*="ready" i]')).filter(e => e.offsetParent !== null && getComputedStyle(e).display !== 'none').map(e => e.id)).catch(() => [])));
    c.note('lobby ready-check appeared', `${ready.filter(r => r.length).length}/10 pages showed ready elements: ${JSON.stringify([...new Set(ready.flat())])}`);
  } catch (e) {
    c.check('scenario ran to completion', false, e.message);
    console.log(e.stack);
  } finally {
    for (const p of pages) { try { await p.__context.close(); } catch (_) {} }
    await browser.close().catch(() => {});
  }
  c.finish(browser);
})();
