// BoardGame/dev/tests/emulator/e2e-em-god-load-probe.js
// KI-11 probe: god.html?tournamentId=<id> right after setup.html created the tournament
// sometimes never gets past "Loading tournaments...". Observation only; changes nothing.
const { requireEmulatorGuard, TD } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, sleep, BASE_URL } = require('./browser');
const { createTournament } = require('./create-tournament');
requireEmulatorGuard();

const RUNS = Number(process.env.PROBE_RUNS || 6);
const POLL_MS = 2000, MAX_MS = 150000, STEP4_AFTER_MS = 30000;
const NET_RE = /google\.firestore|\/Listen\/|\/Write\/|:80\d\d|:81\d\d|:87\d\d|:88\d\d|channel\?/;

// Attach console / requestfailed / CDP network capture to a page.
async function attach(page) {
  const rec = { console: [], failed: [], net: new Map(), t0: Date.now() };
  page.on('console', m => rec.console.push({ type: m.type(), text: m.text(), t: Date.now() - rec.t0 }));
  page.on('pageerror', e => rec.console.push({ type: 'pageerror', text: e.message, t: Date.now() - rec.t0 }));
  page.on('requestfailed', r => rec.failed.push(`${r.url().slice(0, 120)} ${r.failure() && r.failure().errorText}`));
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');
  cdp.on('Network.requestWillBeSent', e => {
    if (!NET_RE.test(e.request.url)) return;
    const u = new URL(e.request.url);
    rec.net.set(e.requestId, { url: e.request.url, kind: u.pathname.includes('/Listen/') ? 'Listen' : u.pathname.includes('/Write/') ? 'Write' : u.pathname.slice(-20),
      type: u.searchParams.get('TYPE'), rid: u.searchParams.get('RID'), aid: u.searchParams.get('AID'), sid: !!u.searchParams.get('SID'),
      start: Date.now() - rec.t0, status: null, done: false, failed: null });
  });
  cdp.on('Network.responseReceived', e => { const r = rec.net.get(e.requestId); if (r) r.status = e.response.status; });
  cdp.on('Network.loadingFinished', e => { const r = rec.net.get(e.requestId); if (r) { r.done = true; r.end = Date.now() - rec.t0; } });
  cdp.on('Network.loadingFailed', e => { const r = rec.net.get(e.requestId); if (r) { r.done = true; r.failed = e.errorText; r.end = Date.now() - rec.t0; } });
  return rec;
}

function netSummary(rec) {
  const rs = [...rec.net.values()];
  const by = {};
  rs.forEach(r => { const k = `${r.kind}${r.type ? '/' + r.type : ''}`; by[k] = (by[k] || 0) + 1; });
  const bad = rs.filter(r => r.status >= 400 || r.failed).map(r => `${r.kind}#${r.rid || ''}:${r.status || r.failed}`);
  const pending = rs.filter(r => !r.done).map(r => `${r.kind}/${r.type || ''} rid=${r.rid} aid=${r.aid} sid=${r.sid} st=${r.status} age=${Math.round((Date.now() - rec.t0 - r.start) / 1000)}s`);
  return `n=${rs.length} ${JSON.stringify(by)} 4xx5xx/failed=[${bad.slice(0, 5)}] pending(${pending.length})=[${pending.slice(0, 4).join('; ')}]`;
}

function consSummary(rec) {
  const seen = new Set(); const out = [];
  for (const m of rec.console) {
    if (!['error', 'warning', 'pageerror'].includes(m.type)) continue;
    const k = m.text.slice(0, 140);
    if (seen.has(k)) continue; seen.add(k); out.push(`${m.type}@${Math.round(m.t / 1000)}s:${k.replace(/\s+/g, ' ')}`);
  }
  const issued = rec.console.some(m => /Error loading tournaments/.test(m.text));
  return { text: out.slice(0, 5).join(' || ') || 'none', loadErr: issued };
}

const readState = page => page.evaluate(() => {
  try {
    return {
      list: (window.godApp && godApp._allTournaments) ? godApp._allTournaments.length : null,
      teams: (window.godApp && godApp.gameState && godApp.gameState.teams) ? godApp.gameState.teams.length : null,
      total: (document.getElementById('totalTournaments') || {}).textContent || null
    };
  } catch (e) { return { err: e.message }; }
}).catch(e => ({ err: String(e.message).slice(0, 60) }));

async function step4(page, tid) {
  return page.evaluate(async (tid) => {
    const withTimeout = (p, ms) => Promise.race([p.then(() => 'resolved', e => 'rejected:' + e.code), new Promise(r => setTimeout(() => r('timeout'), ms))]);
    const snap = (ref) => new Promise(res => { let un; const t = setTimeout(() => { un && un(); res('timeout'); }, 20000);
      un = ref.onSnapshot(() => { clearTimeout(t); un(); res('resolved'); }, e => { clearTimeout(t); res('rejected:' + e.code); }); });
    const db = window.firebaseDB; const out = {};
    const t0 = Date.now();
    const r = await Promise.all([
      withTimeout(db.collection('tournaments').get(), 20000).then(v => out.get = v),
      snap(db.collection('tournaments')).then(v => out.snapColl = v),
      snap(db.collection('tournaments').doc(tid)).then(v => out.snapDoc = v),
      withTimeout(db.collection('users').limit(1).get(), 20000).then(v => out.usersGet = v)
    ]);
    out.ms = Date.now() - t0;
    try { const fc = db._delegate && db._delegate._firestoreClient; out.client = fc ? ('asyncQueueKeys=' + Object.keys(fc.asyncQueue || {}).slice(0, 4).join(',') + ' onlineState=' + (fc.onlineComponents && fc.onlineComponents.remoteStore && fc.onlineComponents.remoteStore.onlineStateTracker && fc.onlineComponents.remoteStore.onlineStateTracker.state)) : 'n/a'; } catch (e) { out.client = 'err'; }
    out.onLine = navigator.onLine;
    return out;
  }, tid).catch(e => ({ err: e.message }));
}

(async () => {
  const c = new Checker('god-load-probe');
  const browser = await launchEmulatorBrowser();
  try {
    for (let n = 1; n <= RUNS; n++) {
      let p1, p2;
      try {
        p1 = await newContextPage(browser, undefined, `td-${n}`);
        await loginAs(p1, TD);
        await p1.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 30000 });
        const tid = await createTournament(p1, { tid: `e2e-probe-${n}-${Date.now()}`, teams: 5, games: 5 });
        const tCreated = Date.now();
        // Second page: fresh context, logged in as TD.
        p2 = await newContextPage(browser, undefined, `td2-${n}`);
        await loginAs(p2, TD);
        await p2.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 30000 });
        const rec1 = await attach(p1), rec2 = await attach(p2);
        const url = `${BASE_URL}/full/god.html?tournamentId=${encodeURIComponent(tid)}`;
        const nav0 = Date.now();
        await Promise.all([
          p1.goto(url, { waitUntil: 'domcontentloaded' }).catch(e => rec1.console.push({ type: 'goto', text: e.message, t: 0 })),
          p2.goto(url, { waitUntil: 'domcontentloaded' }).catch(e => rec2.console.push({ type: 'goto', text: e.message, t: 0 }))
        ]);
        const res = { 1: { list: null, teams: null }, 2: { list: null, teams: null } };
        let s4 = null; const pages = { 1: p1, 2: p2 };
        while (Date.now() - nav0 < MAX_MS) {
          for (const k of [1, 2]) {
            const s = await readState(pages[k]); const el = Math.round((Date.now() - nav0) / 1000);
            if (res[k].list === null && s.list) res[k].list = el;
            if (res[k].teams === null && s.teams) res[k].teams = el;
          }
          if (!s4 && Date.now() - nav0 > STEP4_AFTER_MS && (res[1].list === null || res[2].list === null)) {
            const target = res[1].list === null ? p1 : p2;
            s4 = { page: res[1].list === null ? 'p1' : 'p2', ...(await step4(target, tid)) };
          }
          if (res[1].teams !== null && res[2].teams !== null) break;
          if (res[1].list !== null && res[2].list !== null && Date.now() - nav0 > 60000 && res[1].teams === null && res[2].teams === null) break;
          await sleep(POLL_MS);
        }
        const f = v => v === null ? 'never' : v + 's';
        const st1 = await readState(p1), st2 = await readState(p2);
        const c1 = consSummary(rec1), c2 = consSummary(rec2);
        c.note(`run ${n}`, `tid=${tid} setupToNav=${nav0 - tCreated}ms | P1(same page as setup) list=${f(res[1].list)} teams=${f(res[1].teams)} final=${JSON.stringify(st1)} | P2(fresh ctx) list=${f(res[2].list)} teams=${f(res[2].teams)} final=${JSON.stringify(st2)} | stalledBoth=${res[1].list === null && res[2].list === null} | P1 loadErrLogged=${c1.loadErr} console=[${c1.text}] | P1 net: ${netSummary(rec1)} | P2 console=[${c2.text}] P2 net: ${netSummary(rec2)} | reqfailed P1=${rec1.failed.length} P2=${rec2.failed.length} | step4=${JSON.stringify(s4)}`);
        c.check('god.html list loads within 120 s', res[1].list !== null && res[1].list <= 120, `run ${n} list=${f(res[1].list)}`);
      } catch (err) {
        c.note(`run ${n}`, `EXCEPTION ${err.message}`);
        c.check('god.html list loads within 120 s', false, `run ${n} exception ${err.message}`);
      } finally {
        for (const p of [p1, p2]) { try { if (p && p.__context) await p.__context.close(); } catch (_) {} }
      }
    }
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
