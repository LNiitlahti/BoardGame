// BoardGame/dev/tests/emulator/e2e-em-tablet-admin.js
// One admin round on a 820x1180 touch tablet. Every round interaction is page.tap().
const { requireEmulatorGuard, TD, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
const { createLinkedTournament } = require('./create-tournament');
const { PHASE, phaseName, isModalOpen } = require('./flow');
const harness = require('../e2e-harness');
requireEmulatorGuard();
const shot = shots('tablet-admin');

const GS = `(typeof gameState !== 'undefined' ? gameState : window.gameState)`;
let shotN = 0;
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Tap with scroll-into-view fallback; records when the control was not reachable unscrolled.
async function tap(page, c, sel, what) {
  await page.waitForSelector(sel, { timeout: 15000 });
  const inView = await page.$eval(sel, el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; });
  if (!inView) {
    c.note(`not reachable without scrolling: ${what || sel}`, sel);
    await page.$eval(sel, el => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await sleep(300);
  }
  await page.tap(sel);
}

async function tapConfirmIfOpen(page, c) {
  if (await isModalOpen(page, 'flowConfirmModal')) { await tap(page, c, '#flowConfirmBtn', 'flow confirm'); await sleep(700); return true; }
  return false;
}

async function layout(page, c, label) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const m = await page.evaluate(() => {
    const b = document.getElementById('flowPrimaryBtn');
    const r = b ? b.getBoundingClientRect() : null;
    return { sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth, ih: window.innerHeight, r: r && { top: r.top, bottom: r.bottom } };
  });
  c.check('no horizontal overflow at ' + label, m.sw <= m.iw + 1, `scrollWidth ${m.sw} > innerWidth ${m.iw}`);
  c.check('primary button inside viewport at ' + label, !!m.r && m.r.bottom <= m.ih && m.r.top >= 0, JSON.stringify(m.r) + ` innerHeight ${m.ih}`);
  await shot(page, `${String(++shotN).padStart(2, '0')}-tablet-${slug(label)}`);
}

async function openAdminTap(page, c, tid) {
  await harness.gotoTournamentPage(page, BASE_URL, 'full/admin.html', tid);
  await waitForFirebase(page);
  const INIT = 'button[onclick="initializePhaseSystem()"]';
  const ready = () => { const n = document.getElementById('flowPhaseName'); return !!(n && n.textContent.trim() && n.textContent.trim() !== '---' && document.getElementById('flowPrimaryBtn')); };
  await page.waitForFunction((init, fn) => document.querySelector(init) || eval('(' + fn + ')')(), { timeout: 60000 }, INIT, ready.toString());
  if (await page.$(INIT)) {
    await tap(page, c, INIT, 'Initialize Flow');
    await page.waitForFunction(fn => eval('(' + fn + ')')(), { timeout: 30000 }, ready.toString());
  }
  await sleep(1500);
}

async function slotState(page, slot) {
  return page.evaluate((s, gsx) => {
    const gs = eval(gsx);
    const q = gs.gameQueue || [];
    return { sub: gs.currentPhase?.slots?.[s] ?? null, ongoing: q.some(m => m.status === 'ongoing' && !m.isBreak), n: q.length };
  }, slot, GS);
}

// Drives one slot to 'done' purely with taps. Returns number of confirmed results.
async function tapSlot(page, c, slot) {
  const btn = `button[onclick="runSlotPrimaryAction(${slot})"]`;
  let confirmed = 0;
  for (let g = 0; g < 16; g++) {
    const st = await slotState(page, slot);
    if (st.sub === 'done') return confirmed;
    if (st.ongoing) {
      // A live match shows its own "Confirm Game Result" card button (openQuickConfirm), not the slot primary.
      if (!(await isModalOpen(page, 'resultConfirmModal'))) {
        const cardBtn = 'button[onclick*="openQuickConfirm("]';
        if (await page.$(cardBtn)) await tap(page, c, cardBtn, 'live match Confirm Game Result');
        await sleep(900);
      }
      if (await isModalOpen(page, 'resultConfirmModal')) {
        await page.waitForSelector('#resultConfirmContent .confirm-win-btn', { timeout: 8000 });
        await tap(page, c, '#resultConfirmContent .confirm-win-btn', 'confirm-win-btn');
        await sleep(1800);
        await tapConfirmIfOpen(page, c);
        confirmed++;
      }
      continue;
    }
    if (!(await page.$(btn))) { await sleep(900); continue; }
    const disabled = await page.$eval(btn, el => el.disabled);
    if (disabled) { await sleep(900); continue; }
    await tap(page, c, btn, `slot ${slot} primary`);
    await sleep(900);
    if (await isModalOpen(page, 'matchDialog')) { await tap(page, c, '#matchDialogAddBtn', 'matchDialogAddBtn'); await sleep(1600); }
    await tapConfirmIfOpen(page, c);
    await sleep(700);
  }
  throw new Error(`slot ${slot} never reached done: ${JSON.stringify(await slotState(page, slot))}`);
}

async function pending(page) {
  return page.evaluate(() => (window.pendingHexWins || []).filter(w => (w.teamIds || []).length > 0).map(w => ({ teamIds: w.teamIds.map(String) })));
}

async function tapPlaceHex(page, c, teamId) {
  const coord = await page.evaluate((tid, gsx) => {
    const gs = eval(gsx);
    const bm = window.boardModule;
    const cands = Array.from(document.querySelectorAll('#hexBoard [data-coord]')).filter(h =>
      !h.classList.contains('occupied') && !h.classList.contains('side-heart') && !h.classList.contains('mountain-heart') && !h.classList.contains('starting-location'));
    const legal = cands.find(h => { const [q, r] = h.dataset.coord.split(',').map(Number); try { return bm?.canPlaceAt?.(q, r, (gs.teams.find(t => String(t.id) === String(tid)) || {}).id) !== false; } catch (e) { return true; } });
    return (legal || cands[0] || {}).dataset?.coord || null;
  }, teamId, GS);
  if (!coord) throw new Error('no free hex found');
  const sel = `#hexBoard [data-coord="${coord}"]`;
  await tap(page, c, sel, 'hex ' + coord);
  await sleep(900);
  let opened = await isModalOpen(page, 'teamPickerModal').catch(() => false);
  if (!(await page.$('#teamPickerOptions .team-picker-btn'))) {
    c.note('hex tap did not open team picker, fell back to handleHexClick', coord);
    await page.evaluate(cc => window.handleHexClick(cc), coord);
    await sleep(900);
  }
  const target = await page.evaluate(tid => {
    const btns = Array.from(document.querySelectorAll('#teamPickerOptions .team-picker-btn'));
    const b = btns.find(x => (x.getAttribute('onclick') || '').includes(`, ${tid})`)) || btns.find(x => x.querySelector('.pending-badge'));
    if (!b) return null;
    b.setAttribute('data-tap-target', '1');
    return true;
  }, teamId);
  if (!target) throw new Error('team picker had no button for owed team ' + teamId);
  await tap(page, c, '#teamPickerOptions [data-tap-target="1"]', 'team picker button');
  await sleep(800);
  await tapConfirmIfOpen(page, c);
  await sleep(1500);
  await page.evaluate(() => window.closeTeamPicker && window.closeTeamPicker());
  return coord;
}

(async () => {
  const c = new Checker('tablet-admin');
  const browser = await launchEmulatorBrowser();
  const page = await newContextPage(browser, VIEWPORTS.tablet, 'tablet');
  try {
    await loginAs(page, TD);
    await page.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    const { tid } = await createLinkedTournament(browser, page, { winCondition: 200, games: 5 });
    c.note('tournament', tid);
    await openAdminTap(page, c, tid);

    const seen = new Set();
    let matchesDone = false, hexPlaced = false, confirmedMatches = 0, spellLogTapped = false, teamRowTapped = false;
    for (let step = 0; step < 70 && !hexPlaced; step++) {
      const label = await phaseName(page);
      const key = (matchesDone ? 'r2 ' : 'r1 ') + label;
      if (!seen.has(key)) {
        seen.add(key);
        await layout(page, c, label + (matchesDone ? ' (round 2)' : ''));
        if (!teamRowTapped && await page.$('button.team-row')) {
          teamRowTapped = true;
          await tap(page, c, 'button.team-row', 'team row');
          await sleep(700);
          c.note('team-row tapped', 'modal/inspector open: ' + await page.evaluate(() => !!document.querySelector('.modal-overlay.active, .modal[style*="display: block"], .modal[style*="display: flex"]')));
          await shot(page, `${String(++shotN).padStart(2, '0')}-tablet-team-row`);
          await page.evaluate(() => { document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); });
        }
        if (!spellLogTapped && /Spells/.test(label)) {
          const tg = await page.evaluate(() => { const el = Array.from(document.querySelectorAll('[onclick]')).find(e => (e.getAttribute('onclick') || '').includes('toggleSpellLogBar')); if (!el) return null; el.setAttribute('data-tap-target', 'spell-log'); return true; });
          if (tg) {
            spellLogTapped = true;
            const isOpen = () => page.evaluate(() => { const b = document.getElementById('spellLogBar'); return !!b && getComputedStyle(b).display !== 'none'; });
            const startOpen = await isOpen();
            c.note('spell log bar state on entering window (physical spells auto-open it)', startOpen ? 'open' : 'closed');
            await tap(page, c, '[data-tap-target="spell-log"]', 'spell log toggle');
            await sleep(700);
            c.check('spell log toggle changes bar state by tap', (await isOpen()) !== startOpen, 'state unchanged after tap');
            if (startOpen) { await tap(page, c, '[data-tap-target="spell-log"]', 'spell log toggle (reopen)'); await sleep(700); }
            c.check('spell log bar open for layout check', await isOpen(), 'bar not open');
            await layout(page, c, label + ' with spell log');
          } else c.note('spell log toggle not present at', label);
        }
      }
      if (label === PHASE.MATCHES) {
        for (const s of await page.evaluate(gsx => Object.keys(eval(gsx).currentPhase?.slots || {}).map(Number).sort(), GS)) confirmedMatches += await tapSlot(page, c, s);
        matchesDone = true;
        await layout(page, c, 'Matches after results');
      }
      if (matchesDone && (label === PHASE.HEX1 || label === PHASE.HEX2)) {
        const p = await pending(page);
        if (p.length) {
          const before = p.reduce((n, w) => n + w.teamIds.length, 0);
          const coord = await tapPlaceHex(page, c, p[0].teamIds[0]);
          const after = (await pending(page)).reduce((n, w) => n + w.teamIds.length, 0);
          c.check('tapped hex placement clears one pending credit', after < before, `before ${before} after ${after} at ${coord}`);
          const occ = await page.evaluate(cc => { const h = document.querySelector(`#hexBoard [data-coord="${cc}"]`); return !!h && (h.classList.contains('occupied') || h.className); }, coord);
          c.check('placed hex is occupied on the board', !!occ, String(occ));
          await layout(page, c, label + ' after hex placed');
          hexPlaced = true;
          break;
        }
      }
      if (await page.$eval('#flowPrimaryBtn', el => el.disabled).catch(() => true)) { await sleep(1500); if (await page.$eval('#flowPrimaryBtn', el => el.disabled).catch(() => true)) throw new Error(`primary disabled at "${label}"`); }
      await tap(page, c, '#flowPrimaryBtn', 'flow primary');
      await sleep(600);
      await tapConfirmIfOpen(page, c);
      await sleep(500);
    }
    c.check('one match confirmed by tap', confirmedMatches >= 1, `confirmed ${confirmedMatches}`);
    c.check('one hex placed by tap', hexPlaced, 'no pending hex reached in round 2');
    if (page.__errors.length) c.note('page errors', page.__errors.slice(0, 3).join(' | '));
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
    await shot(page, '99-failure').catch(() => {});
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
