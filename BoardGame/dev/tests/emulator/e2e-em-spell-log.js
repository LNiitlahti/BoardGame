// BoardGame/dev/tests/emulator/e2e-em-spell-log.js
// Physical spell log: admin logs all 43 spell names by hand across the four spell windows.
const fs = require('fs');
const path = require('path');
const { requireEmulatorGuard, TD, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const F = require('./flow');
const { createLinkedTournament } = require('./create-tournament');
requireEmulatorGuard();
const shot = shots('spell-log');

const GS = `(typeof gameState !== 'undefined' ? gameState : window.gameState)`;
const sameSet = (a, b) => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');

async function ensureBarOpen(td) {
  const visible = () => td.evaluate(() => { const b = document.getElementById('spellLogBar'); return !!b && b.offsetParent !== null && getComputedStyle(b).display !== 'none'; });
  if (!(await visible())) { await td.evaluate(() => window.toggleSpellLogBar()); await sleep(500); }
  return visible();
}

async function logSpell(td, teamId, name) {
  await td.evaluate(id => window.selectSpellLogTeam(id), String(teamId));
  await td.evaluate(() => { document.getElementById('spellLogSpellInput').value = ''; });
  await td.type('#spellLogSpellInput', name);
  await td.evaluate(async () => { await window.addSpellLogEntry(); });
}

// Set Phase modal (the god/admin jump). With no challenge queued the app skips
// Spells 2/4 and 3/4 in the normal flow, so these windows are entered this way.
async function setPhase(td, key) {
  await td.evaluate(() => window.openSetPhaseModal());
  await td.evaluate((k) => { const sel = document.getElementById('setPhaseSelect'); sel.value = k; }, key);
  await td.evaluate(async () => { await window.confirmSetPhase(); });
  await sleep(2000);
}

const logLen = (td) => td.evaluate(`(${GS}.spellWindowLog || []).length`);
const barCount = (td) => td.evaluate(() => document.querySelectorAll('#spellLogEntries .spell-log-entry').length);

(async () => {
  const c = new Checker('spell-log');
  const browser = await launchEmulatorBrowser();
  const { db } = require('./admin-sdk').getAdmin();
  try {
    const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'spellCards.json'), 'utf8'));
    const names = fixture.map(d => d.data.name);
    c.check('fixture has 43 unique spell names', names.length === 43 && new Set(names).size === 43, `${names.length} names, ${new Set(names).size} unique`);

    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    await loginAs(td, TD);
    const { tid } = await createLinkedTournament(browser, td, { winCondition: 200, games: 5 });
    await F.openAdmin(td, tid);

    const badge = await td.$eval('#spellsActiveValue', el => el.textContent.trim()).catch(() => null);
    const active = await td.evaluate(`!!${GS}.spellsActive`);
    c.check('digital spells are off (spellsActive false)', !active, `spellsActive=${active}`);
    c.check('spells badge reads Off', badge === 'Off', `badge=${badge}`);

    const teamIds = await td.evaluate(`(${GS}.teams || []).map(t => String(t.id))`);
    c.check('5 teams present', teamIds.length === 5, JSON.stringify(teamIds));
    const tv = await newContextPage(browser, VIEWPORTS.tv, 'tv');
    const tref = db.collection('tournaments').doc(tid);
    const windows = [
      { phase: F.PHASE.SPELL1, key: 'spell_window_1', title: 'Spell window 1', from: 0, to: 11 },
      { phase: F.PHASE.SPELL2, key: 'spell_window_2', title: 'Spell window 2', from: 11, to: 22 },
      { phase: F.PHASE.SPELL3, key: 'spell_window_3', title: 'Spell window 3', from: 22, to: 33 },
      { phase: F.PHASE.SPELL4, key: 'spell_window_4', title: 'Spell window 4', from: 33, to: 43 }
    ];
    let maxPerTeam = 0;
    const loggedAll = [];

    for (let w = 0; w < windows.length; w++) {
      const W = windows[w];
      const label = `W${w + 1}`;
      const expected = names.slice(W.from, W.to);
      if (w === 0 || w === 3) {
        if (w === 3) await F.walkToPhase(td, F.PHASE.BOARD);
        await F.walkToPhase(td, W.phase);
      } else {
        await setPhase(td, W.key);
        c.check(`${label}: Set Phase landed in ${W.phase}`, (await F.phaseName(td)) === W.phase, await F.phaseName(td));
      }
      const barOpen = await ensureBarOpen(td);
      c.check(`${label}: #spellLogBar visible in ${W.phase}`, barOpen);
      const chips = await td.evaluate(() => document.querySelectorAll('#spellLogTeams .spell-log-team-chip').length);
      c.check(`${label}: #spellLogTeams has 5 chips`, chips === 5, `got ${chips}`);

      const perTeam = {};
      for (let i = 0; i < expected.length; i++) {
        const tidx = i % 5;
        await logSpell(td, teamIds[tidx], expected[i]);
        perTeam[teamIds[tidx]] = (perTeam[teamIds[tidx]] || 0) + 1;
      }
      maxPerTeam = Math.max(maxPerTeam, ...Object.values(perTeam));
      await sleep(500);
      c.check(`${label}: spellWindowLog has ${expected.length} entries`, (await logLen(td)) === expected.length, `got ${await logLen(td)}`);
      c.check(`${label}: bar lists ${expected.length} entries`, (await barCount(td)) === expected.length, `got ${await barCount(td)}`);

      if (w === 0) {
        // Remove the first entry and re-add it.
        const firstId = await td.evaluate(`${GS}.spellWindowLog[0].id`);
        await td.evaluate(async id => { await window.removeSpellLogEntry(id); }, firstId);
        await sleep(400);
        c.check('W1: remove entry drops log to 10', (await logLen(td)) === 10 && (await barCount(td)) === 10, `log=${await logLen(td)} bar=${await barCount(td)}`);
        // Since Round 2 (2026-12-05) every entry is written to the action log
        // at once; a removed entry stays as a doc marked undone: true.
        const undoneDocs = (await tref.collection('actionLog').where('actionType', '==', 'spell_used_manual').get()).docs.filter(d => d.data().undone === true);
        c.check('W1: the removed entry is marked undone in the action log', undoneDocs.length === 1 && undoneDocs[0].data().payload?.spellName === expected[0], `undone docs: ${undoneDocs.map(d => d.data().payload?.spellName).join(',')}`);
        await logSpell(td, teamIds[0], expected[0]);
        await sleep(400);
        c.check('W1: re-add entry brings log back to 11', (await logLen(td)) === 11 && (await barCount(td)) === 11, `log=${await logLen(td)} bar=${await barCount(td)}`);
        await shot(td, '01-spell-log-11-entries');
      }

      // Persisted to Firestore before leaving?
      const persisted = (await tref.get()).data().spellWindowLog || [];
      c.check(`${label}: spellWindowLog persisted in tournament doc`, persisted.length === expected.length, `got ${persisted.length}`);

      // TV during the window.
      await tv.goto(`${BASE_URL}/full/view.html?tournamentId=${encodeURIComponent(tid)}`, { waitUntil: 'domcontentloaded' });
      await tv.waitForFunction(() => { const e = document.getElementById('hfPhase'); return e && e.textContent.trim(); }, { timeout: 120000 }).catch(() => {});
      await sleep(1500);
      const tvInfo = await tv.evaluate((ns) => ({ phase: (document.getElementById('hfPhase')?.textContent || '').trim(), found: ns.filter(n => document.body.innerText.includes(n)).length }), expected);
      c.check(`${label}: TV #hfPhase shows "${W.title}"`, tvInfo.phase === W.title, `got "${tvInfo.phase}"`);
      c.note(`${label}: logged names visible on TV`, `${tvInfo.found}/${expected.length}`);
      if (w === 0) await shot(tv, '02-tv-spell-window-1');

      // Leave the window: entries must land in the action log.
      if (w === 0 || w === 3) await F.clickPrimary(td);
      else await setPhase(td, w === 1 ? 'spell_window_3' : 'board_resolved');
      // Entries are logged at once (Round 2); removed ones stay marked undone and do not count.
      const readLog = async () => (await tref.collection('actionLog').where('actionType', '==', 'spell_used_manual').get()).docs.map(d => d.data()).filter(d => d.undone !== true);
      let logDocs = [];
      let waited = 0;
      for (; waited < 10; waited++) {
        await sleep(1000);
        logDocs = await readLog();
        if (logDocs.filter(d => d.payload?.phase === W.key).length >= expected.length) break;
      }
      c.note(`${label}: seconds until action-log docs complete`, String(waited + 1));
      const forWindow = logDocs.filter(d => d.payload?.phase === W.key);
      const gotNames = forWindow.map(d => d.payload?.spellName);
      c.check(`${label}: ${expected.length} spell_used_manual action-log docs for ${W.key}`, forWindow.length === expected.length, `got ${forWindow.length} (total ${logDocs.length})`);
      c.check(`${label}: action-log spell names equal the logged names`, sameSet(gotNames, expected), `missing=${JSON.stringify(expected.filter(n => !gotNames.includes(n)))} extra=${JSON.stringify(gotNames.filter(n => !expected.includes(n)))}`);
      c.check(`${label}: spellWindowLog cleared after the window`, (await logLen(td)) === 0 && !(await tref.get()).data().spellWindowLog, `local=${await logLen(td)} doc=${JSON.stringify((await tref.get()).data().spellWindowLog)}`);
      c.check(`${label}: left the spell window`, (await F.phaseName(td)) !== W.phase, await F.phaseName(td));
      loggedAll.push(...gotNames);
    }

    const final = (await tref.collection('actionLog').where('actionType', '==', 'spell_used_manual').get()).docs.map(d => d.data()).filter(d => d.undone !== true).map(d => d.payload?.spellName);
    c.check('all 43 spells logged exactly once', final.length === 43 && sameSet(final, names), `count=${final.length} unique=${new Set(final).size}`);
    c.note('max spells per team in one window accepted by the app', `${maxPerTeam} (rules allow 2 per team per turn; the app does not enforce it)`);

    // 7. Manual "Log spell cast" modal.
    c.check('#spellCastModal exists', await td.evaluate(() => !!document.getElementById('spellCastModal')));
    const before = (await tref.collection('actionLog').where('actionType', '==', 'spell_cast').get()).size;
    await td.evaluate(async () => { await window.openSpellCastModal(); });
    await td.waitForFunction(() => document.querySelectorAll('#spellCastSpellSelect option').length > 0 && !/Loading/.test(document.getElementById('spellCastSpellSelect').textContent), { timeout: 15000 }).catch(() => {});
    const opts = await td.evaluate(() => ({
      team: Array.from(document.querySelectorAll('#spellCastTeamSelect option')).map(o => o.value),
      spell: Array.from(document.querySelectorAll('#spellCastSpellSelect option')).map(o => ({ v: o.value, t: o.textContent })),
      shown: getComputedStyle(document.getElementById('spellCastModal')).display !== 'none'
    }));
    c.check('spell-cast modal opens with teams and spells', opts.shown && opts.team.length === 5 && opts.spell.length > 0 && !!opts.spell[0].v, JSON.stringify({ shown: opts.shown, teams: opts.team.length, spells: opts.spell.length }));
    c.note('spell-cast modal spell options', `${opts.spell.length} (physical deck has 43)`);
    if (opts.spell.length && opts.spell[0].v) {
      await td.select('#spellCastTeamSelect', opts.team[0]);
      await td.select('#spellCastSpellSelect', opts.spell[0].v);
      await td.select('#spellCastTargetSelect', opts.team[1]);
      await td.evaluate(async () => { await window.logSpellCast(null); });
      await sleep(1500);
      const casts = (await tref.collection('actionLog').where('actionType', '==', 'spell_cast').get()).docs.map(d => d.data());
      c.check('logSpellCast adds one spell_cast action-log entry', casts.length === before + 1, `before=${before} after=${casts.length}`);
      const p = casts[casts.length - 1]?.payload || {};
      c.check('spell_cast entry carries team, spell and target', String(p.teamId) === opts.team[0] && !!p.spellName && String(p.targetTeamId) === opts.team[1], JSON.stringify(p));
      await shot(td, '03-after-spell-cast');
    }
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
