// BoardGame/dev/tests/emulator/flow.js
// Admin.html guided-flow driver, lifted from e2e-full-flow.js (walkToPhase,
// runMatchSlot, confirmAnyOngoingMatch, placePendingHexes) so scenarios can
// get a tournament to any phase. All functions take a page that is on
// full/admin.html?tournamentId=... with Firebase ready.
const { BASE_URL } = require('./config');
const { waitForFirebase, sleep } = require('./browser');
const harness = require('../e2e-harness');

// Test-side copy of PHASE_ORDER in full/scripts/phase-manager.js (read-only use).
const PHASE_ORDER = ['pre_game_setup', 'scoring_vp', 'scoring_hex', 'hex_placement_1', 'spell_window_1', 'hex_placement_2', 'challenges', 'spell_window_2', 'challenge_game', 'spell_window_3', 'board_resolved', 'spell_window_4', 'matches_in_progress', 'round_advance', 'break', 'tournament_end'];

// Labels as rendered in #flowPhaseName (PHASE_LABELS in admin-improved-adapter.js).
const PHASE = {
  SETUP: 'Setup', VP: 'VP Scoring', HEX_SCORING: 'Hex Scoring', HEX1: 'Hex 1', SPELL1: 'Spells 1/4',
  HEX2: 'Hex 2', CHALLENGES: 'Challenges', SPELL2: 'Spells 2/4', CHALLENGE_GAME: 'Challenge Game',
  SPELL3: 'Spells 3/4', BOARD: 'Board Check', SPELL4: 'Spells 4/4', MATCHES: 'Matches',
  ROUND_END: 'Round End', BREAK: 'Break', FINISHED: 'Finished'
};

const log = (m) => console.log(m);

async function openAdmin(page, tid) {
  await harness.gotoTournamentPage(page, BASE_URL, 'full/admin.html', tid);
  await waitForFirebase(page);
  // admin.html ships a static placeholder panel (#flowPhaseName '---'); the adapter replaces it with
  // either the real flow or an "Initialize Flow" prompt (no #flowPrimaryBtn until initialized).
  const INIT = 'button[onclick="initializePhaseSystem()"]';
  await page.waitForFunction((init) => document.querySelector(init) || (() => { const n = document.getElementById('flowPhaseName'); return !!(n && n.textContent.trim() && n.textContent.trim() !== '---' && document.getElementById('flowPrimaryBtn')); })(), { timeout: 60000 }, INIT);
  if (await page.$(INIT)) {
    await page.click(INIT);
    await page.waitForFunction(() => { const n = document.getElementById('flowPhaseName'); return !!(n && n.textContent.trim() && n.textContent.trim() !== '---' && document.getElementById('flowPrimaryBtn')); }, { timeout: 30000 });
  }
  await waitForServerRoundTrip(page, tid);
  await sleep(1500);
}

// A browser context that just ran setup.html can sit in the emulator-only KI-11 transport stall
// for up to ~55 s: reads still answer, but the context's Firestore WRITE stream queues, so the
// admin's first phase save lands tens of seconds late (the TV lags and the flow refuses further
// clicks while the save is in flight). One awaited write to a test-only collection tells when the
// channel is healthy; the stall length is printed so a run can be judged.
async function waitForServerRoundTrip(page, tid, timeout = 90000) {
  const t0 = Date.now();
  const ok = await page.evaluate(async (id, ms) => {
    if (!window.firebaseDB) return false;
    const write = window.firebaseDB.collection('e2e_probe').doc(id).set({ t: Date.now() }).then(() => true, () => false);
    return Promise.race([write, new Promise(r => setTimeout(() => r(false), ms))]);
  }, tid, timeout).catch(() => false);
  const took = Date.now() - t0;
  console.log(`[openAdmin] write round trip ${ok ? 'answered' : 'TIMED OUT'} after ${took} ms${took > 5000 ? ' (KI-11 transport stall)' : ''}`);
}

async function phaseName(page) {
  return page.$eval('#flowPhaseName', el => el.textContent.trim()).catch(() => '');
}

async function currentPhaseKey(page) {
  return page.evaluate(() => (typeof gameState !== 'undefined' ? gameState : window.gameState)?.currentPhase?.name || null);
}

// Same test as e2e-full-flow.js: overlays use .active, others computed display.
async function isModalOpen(page, id) {
  return page.evaluate((mid) => {
    const m = document.getElementById(mid);
    if (!m) return false;
    if (m.classList.contains('modal-overlay')) return m.classList.contains('active');
    return getComputedStyle(m).display !== 'none';
  }, id);
}

async function primaryDisabled(page) {
  return page.$eval('#flowPrimaryBtn', el => el.disabled).catch(() => true);
}

// Accepts #flowConfirmModal if open. Returns true when one was confirmed.
async function resolveFlowConfirm(page) {
  if (!(await isModalOpen(page, 'flowConfirmModal'))) return false;
  await page.click('#flowConfirmBtn');
  await sleep(700);
  return true;
}

async function flowSnapshot(page) {
  return page.evaluate(() => {
    const m = document.getElementById('flowConfirmModal');
    const btn = document.getElementById('flowPrimaryBtn');
    return {
      label: (document.getElementById('flowPhaseName')?.textContent || '').trim(),
      primary: btn ? btn.textContent.trim() : '',
      primaryDisabled: btn ? btn.disabled : true,
      modalOpen: !!m && getComputedStyle(m).display !== 'none'
    };
  }).catch(() => ({ label: '', primary: '', primaryDisabled: true, modalOpen: false }));
}

// Polls every 100 ms until fn(snapshot) is truthy; returns the snapshot or null on timeout.
async function pollFlow(page, fn, timeoutMs) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const snap = await flowSnapshot(page);
    if (fn(snap)) return snap;
    if (Date.now() >= end) return null;
    await sleep(100);
  }
}

// Clicks the primary flow button, accepts the confirm modal if it opens, and waits until the
// phase label or primary text changes. Returns { before, after, label } (label = primary text
// that was clicked). One retry of the click, then throws with the before/after state.
async function clickPrimary(page) {
  await page.waitForSelector('#flowPrimaryBtn:not([disabled])', { timeout: 15000 });
  const before = await flowSnapshot(page);
  const changed = (s) => s.label !== before.label || s.primary !== before.primary;
  let after = before;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt === 2) {
      // the first click did nothing visible: re-check, the flow may have moved meanwhile
      const cur = await flowSnapshot(page);
      if (changed(cur)) { after = cur; break; }
      await page.waitForSelector('#flowPrimaryBtn:not([disabled])', { timeout: 15000 });
    }
    await page.click('#flowPrimaryBtn');
    const seen = await pollFlow(page, (s) => s.modalOpen || changed(s), 10000);
    if (!seen) { after = await flowSnapshot(page); continue; }
    if (seen.modalOpen && !changed(seen)) {
      await page.click('#flowConfirmBtn');
      const done = await pollFlow(page, changed, 15000);
      after = done || await flowSnapshot(page);
      if (!done) continue;
    } else {
      after = seen;
    }
    // let the adapter finish re-rendering the panel before the caller reads it
    await sleep(300);
    after = await flowSnapshot(page);
    return { before, after, label: before.primary };
  }
  throw new Error(`clickPrimary: no change after clicking "${before.primary}" twice. before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
}

async function pendingHexWins(page, phaseLabel) {
  const slot = phaseLabel === PHASE.HEX1 ? 1 : phaseLabel === PHASE.HEX2 ? 2 : null;
  return page.evaluate((wantSlot) => (window.pendingHexWins || [])
    .filter(w => (w.teamIds || []).length > 0)
    .filter(w => wantSlot === null || w.slot === undefined || w.slot === wantSlot)
    .map(w => ({ matchNumber: w.matchNumber, slot: w.slot === undefined ? null : w.slot, teamIds: (w.teamIds || []).map(String) })), slot);
}

// Places every owed hex through the real team picker via the "earned placement" path
// (the only path that clears the hex gate). Port of e2e-full-flow.js placePendingHexes.
async function placePendingHexes(page, phaseLabel) {
  const owedTeams = (list) => list.reduce((n, w) => n + w.teamIds.length, 0);
  let pending = await pendingHexWins(page, phaseLabel);
  let owed = owedTeams(pending);
  let placed = 0;
  for (let guard = 0; guard < 16 && owed > 0; guard++) {
    const win = pending.find(w => w.teamIds.length > 0);
    if (!win) break;
    const teamId = win.teamIds[0];
    const coord = await page.evaluate(() => {
      const free = Array.from(document.querySelectorAll('#hexBoard [data-coord]')).find(h =>
        !h.classList.contains('occupied') && !h.classList.contains('side-heart') &&
        !h.classList.contains('mountain-heart') && !h.classList.contains('starting-location'));
      return free ? free.dataset.coord : null;
    });
    if (!coord) throw new Error('no free hex left on the board to place into');
    await page.evaluate((c) => window.handleHexClick(c), coord);
    await sleep(900);
    const clicked = await page.evaluate((tid) => {
      const btns = Array.from(document.querySelectorAll('#teamPickerOptions .team-picker-btn'));
      const target = btns.find(b => (b.getAttribute('onclick') || '').includes(`, ${tid})`)) || btns.find(b => b.querySelector('.pending-badge'));
      if (!target) return false;
      target.click();
      return true;
    }, teamId);
    if (!clicked) throw new Error(`team picker had no button for owed team ${teamId}`);
    await sleep(800);
    if (!(await isModalOpen(page, 'flowConfirmModal'))) throw new Error(`no confirm modal after picking team ${teamId}`);
    const title = await page.$eval('#flowConfirmTitle', el => el.textContent.trim()).catch(() => '');
    if (!/earned placement/i.test(title)) throw new Error(`expected earned-placement prompt for team ${teamId}, got "${title}"`);
    await page.click('#flowConfirmBtn');
    await sleep(1800);
    await page.evaluate(() => window.closeTeamPicker && window.closeTeamPicker());
    await sleep(600);
    placed++;
    pending = await pendingHexWins(page, phaseLabel);
    const now = owedTeams(pending);
    if (now >= owed) throw new Error(`earned-placement did not clear the credit: still ${now} owed (was ${owed})`);
    owed = now;
  }
  return placed;
}

// Presses primary until #flowPhaseName equals target. Resolves match slots when it reaches
// Matches (unless stopAtMatches handled by target) and places owed hexes when a hex gate blocks.
// onPhase(label, page) runs at every newly seen phase. For target Round End see the note in the loop:
// it returns the label reached after leaving Matches (usually 'VP Scoring' of the next round).
async function walkToPhase(page, target, { maxSteps = 40, onPhase = null, winnerIndex = 0 } = {}) {
  let last = null;
  let stalls = 0;
  for (let i = 0; i < maxSteps; i++) {
    const now = await phaseName(page);
    if (now !== last && onPhase) await onPhase(now, page);
    last = now;
    if (now === target) return now;
    if (now === PHASE.MATCHES) await resolveAllMatchSlots(page, winnerIndex);
    if ((now === PHASE.HEX1 || now === PHASE.HEX2) && await primaryDisabled(page)) await placePendingHexes(page, now);
    if (await primaryDisabled(page)) {
      const pills = await page.$$eval('#flowActions .phase-req-item, #flowActions .req-unmet', els => els.map(e => e.textContent.trim())).catch(() => []);
      throw new Error(`walkToPhase: stuck at "${now}" heading for "${target}": primary disabled. Requirements: ${JSON.stringify(pills)}`);
    }
    try {
      await clickPrimary(page);
      stalls = 0;
    } catch (e) {
      if (++stalls > 2) {
        const pills = await page.$$eval('#flowActions .phase-req-item, #flowActions .req-unmet', els => els.map(x => x.textContent.trim())).catch(() => []);
        throw new Error(`walkToPhase: step at "${now}" heading for "${target}" did not change the label ${stalls} times (${e.message}). Requirements: ${JSON.stringify(pills)}`);
      }
      i--; // a stalled step does not consume the maxSteps budget
      await sleep(500);
      continue;
    }
    // Round End is transient: leaving Matches runs round_advance, which auto-advances into
    // VP Scoring of the next round (or Break/Finished) within the same click. Treat having
    // left Matches as having passed through Round End and return the label actually reached.
    if (target === PHASE.ROUND_END && now === PHASE.MATCHES) {
      const after = await phaseName(page);
      if (after !== PHASE.MATCHES) return after;
    }
  }
  throw new Error(`walkToPhase: did not reach ${target}, stuck at "${last}"`);
}

async function slotSubPhase(page, slot) {
  return page.evaluate((s) => (typeof gameState !== 'undefined' ? gameState : window.gameState)?.currentPhase?.slots?.[s] ?? null, slot);
}

async function queueSize(page) {
  return page.evaluate(() => ((typeof gameState !== 'undefined' ? gameState : window.gameState)?.gameQueue || []).length);
}

// Records the result of the first ongoing match. winnerIdx = side index. Returns false if none live.
async function confirmAnyOngoingMatch(page, winnerIdxWanted) {
  const ongoing = await page.evaluate(() => ((typeof gameState !== 'undefined' ? gameState : window.gameState)?.gameQueue || [])
    .filter(m => m.status === 'ongoing' && !m.isBreak).map(m => ({ id: m.id, sides: (m.teams || []).length })));
  if (!ongoing.length) return false;
  const m = ongoing[0];
  const idx = winnerIdxWanted % Math.max(1, m.sides);
  await page.evaluate((id) => window.openQuickConfirm(id), m.id);
  await sleep(800);
  await page.evaluate(async (id, i) => { await window.quickConfirmResult(id, i); }, m.id, idx);
  await sleep(1800);
  await resolveFlowConfirm(page);
  await sleep(600);
  return true;
}

// Drives one slot from setup to done with the card's own primary button (port of runMatchSlot).
async function runMatchSlot(page, slot, winnerIndex = 0) {
  for (let guard = 0; guard < 14; guard++) {
    const sub = await slotSubPhase(page, slot);
    if (sub === 'done') return;
    const btnSel = `button[onclick="runSlotPrimaryAction(${slot})"]`;
    const btn = await page.$(btnSel);
    if (!btn) {
      if (sub === 'playing' && await confirmAnyOngoingMatch(page, winnerIndex + slot)) continue;
      await sleep(900);
      continue;
    }
    const label = await page.$eval(btnSel, el => el.textContent.trim());
    const disabled = await page.$eval(btnSel, el => el.disabled);
    if (sub === 'playing' && !/start/i.test(label) && !/done/i.test(label)) {
      if (await confirmAnyOngoingMatch(page, winnerIndex + slot)) continue;
      await sleep(900);
      continue;
    }
    if (disabled) {
      if (await confirmAnyOngoingMatch(page, winnerIndex + slot)) continue;
      throw new Error(`slot ${slot} stuck in "${sub}": primary "${label}" disabled with nothing to confirm`);
    }
    const before = await queueSize(page);
    await page.click(btnSel);
    await sleep(900);
    if (await isModalOpen(page, 'matchDialog')) {
      await page.click('#matchDialogAddBtn');
      await sleep(1600);
    } else if (/auto-generate/i.test(label)) {
      await sleep(700);
      if (await queueSize(page) === before) throw new Error(`Auto-Generate produced no match for slot ${slot}`);
    }
    await resolveFlowConfirm(page);
    await sleep(700);
    if ((await slotSubPhase(page, slot)) === 'playing') await confirmAnyOngoingMatch(page, winnerIndex + slot);
  }
  throw new Error(`slot ${slot} never reached 'done' (last sub-phase: ${await slotSubPhase(page, slot)})`);
}

// In the Matches phase: generate + start + confirm every slot the flow offers.
async function resolveAllMatchSlots(page, winnerIndex = 0) {
  const slots = await page.evaluate(() => Object.keys((typeof gameState !== 'undefined' ? gameState : window.gameState)?.currentPhase?.slots || {}).filter(k => /^[0-9]+$/.test(k)).map(Number).sort()); // challenge1..4 pseudo-slots are driven elsewhere
  for (const slot of (slots.length ? slots : [1, 2])) await runMatchSlot(page, slot, winnerIndex);
}

// Auto-generate, queue, open lobby, force ready and press Start for slot 1 until a match is
// live (status 'ongoing'), but do NOT confirm (so players can vote / admins can race).
// Returns the slot's sub-phase ('playing').
async function startFirstMatch(page) {
  const hasLive = () => page.evaluate(() => ((typeof gameState !== 'undefined' ? gameState : window.gameState).gameQueue || []).some(m => m.status === 'ongoing' && !m.isBreak));
  for (let guard = 0; guard < 12; guard++) {
    if (await hasLive()) return slotSubPhase(page, 1);
    const btnSel = 'button[onclick="runSlotPrimaryAction(1)"]';
    if (!(await page.$(btnSel))) { await sleep(900); continue; }
    const label = await page.$eval(btnSel, el => el.textContent.trim());
    const before = await queueSize(page);
    await page.click(btnSel);
    await sleep(900);
    if (await isModalOpen(page, 'matchDialog')) { await page.click('#matchDialogAddBtn'); await sleep(1600); }
    else if (/auto-generate/i.test(label) && await queueSize(page) === before) throw new Error('Auto-Generate produced no match for slot 1');
    await resolveFlowConfirm(page);
    await sleep(900);
  }
  throw new Error('startFirstMatch: no match went live');
}

// Records a result for the live match through the real quick-confirm modal
// (#resultConfirmModal, one .confirm-win-btn per side; it lists player names, not team
// names). The winning side is the one holding most players of the team called teamName
// (falls back to side 0). The `slot` argument is kept for call-site symmetry.
async function confirmSlotWinner(page, slot, teamName) {
  const pick = await page.evaluate((name) => {
    const gs = (typeof gameState !== 'undefined' ? gameState : window.gameState);
    const m = (gs.gameQueue || []).find(x => x.status === 'ongoing' && !x.isBreak);
    if (!m) return null;
    const team = (gs.teams || []).find(t => t.name === name);
    let best = 0, bestN = -1;
    (m.teams || []).forEach((side, i) => {
      const ids = side.playerIds || (side.players || []).map(p => p.id || p.playerId);
      const n = team ? ids.filter(pid => String((gs.players?.[pid] || {}).teamId) === String(team.id)).length : 0;
      if (n > bestN) { bestN = n; best = i; }
    });
    return { id: m.id, idx: best };
  }, teamName);
  if (!pick) throw new Error('confirmSlotWinner: no ongoing match');
  await page.evaluate((id) => window.openQuickConfirm(id), pick.id);
  await page.waitForSelector('#resultConfirmContent .confirm-win-btn', { timeout: 8000 });
  await page.evaluate((i) => { const b = document.querySelectorAll('#resultConfirmContent .confirm-win-btn'); (b[i] || b[0]).click(); }, pick.idx);
  await sleep(1800);
  await resolveFlowConfirm(page);
  await sleep(600);
}

async function teamPoints(page) {
  return page.evaluate(() => Object.fromEntries(((typeof gameState !== 'undefined' ? gameState : window.gameState).teams || []).map(t => [String(t.id), { name: t.name, points: t.points || 0, gamesWon: t.gamesWon || 0 }])));
}

async function undoLast(page) {
  await page.evaluate(() => window.undoLastAction());
  await sleep(800);
  if (await isModalOpen(page, 'undoConfirmModal')) {
    await page.click('#undoConfirmModal .btn.danger');
    await sleep(1500);
  }
}

module.exports = { PHASE, PHASE_ORDER, openAdmin, phaseName, currentPhaseKey, clickPrimary, resolveFlowConfirm, walkToPhase, runMatchSlot, resolveAllMatchSlots, startFirstMatch, confirmSlotWinner, confirmAnyOngoingMatch, placePendingHexes, teamPoints, undoLast, isModalOpen };
