// BoardGame/dev/tests/emulator/e2e-em-god-load-probe.js
// KI-11 probe: god.html?tournamentId=<id> right after setup.html created the tournament
// sometimes never gets past "Loading tournaments...". Variants V0..V4 compare ways of opening it.
// Observation only; changes nothing in the app.
const { requireEmulatorGuard, TD, PORTS } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, sleep, BASE_URL } = require('./browser');
const { createTournament } = require('./create-tournament');
requireEmulatorGuard();

const RUNS = Number(process.env.PROBE_RUNS || 3);
const POLL_MS = 1000, MAX_MS = 120000;
const NET_RE = new RegExp(`:${PORTS.firestore}/`);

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

const median = a => { const v = a.map(x => x === null ? Infinity : x).sort((x, y) => x - y); return v[Math.floor((v.length - 1) / 2)]; };
const f = v => v === null ? 'never' : v + 's';

// Opens god.html in `target` and polls list/teams once a second. Returns seconds or null.
async function measure(target, url, rec) {
  const nav0 = Date.now();
  const nav = target.goto(url, { waitUntil: 'domcontentloaded' }).catch(e => rec.console.push({ type: 'goto', text: e.message, t: 0 }));
  await nav;
  const res = { list: null, teams: null };
  while (Date.now() - nav0 < MAX_MS) {
    const s = await readState(target); const el = Math.round((Date.now() - nav0) / 1000);
    if (res.list === null && s.list) res.list = el;
    if (res.teams === null && s.teams) res.teams = el;
    if (res.teams !== null) break;
    await sleep(POLL_MS);
  }
  return res;
}

const VARIANTS = ['V0', 'V1', 'V2', 'V3', 'V4'];

(async () => {
  const c = new Checker('god-load-probe');
  const browser = await launchEmulatorBrowser();
  const times = Object.fromEntries(VARIANTS.map(v => [v, []]));
  try {
    for (const v of VARIANTS) {
      for (let n = 1; n <= RUNS; n++) {
        let p1, extra;
        try {
          p1 = await newContextPage(browser, undefined, `td-${v}-${n}`);
          await loginAs(p1, TD);
          await p1.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 30000 });
          const tid = await createTournament(p1, { tid: `e2e-probe-${v}-${n}-${Date.now()}`, teams: 5, games: 5 });
          const url = `${BASE_URL}/full/god.html?tournamentId=${encodeURIComponent(tid)}`;
          let target = p1;
          if (v === 'V1') {
            extra = await p1.browserContext().newPage();
            await extra.setViewport({ width: 1920, height: 1080 });
            extra.on('dialog', d => d.accept());
            target = extra;
          } else if (v === 'V2') {
            await p1.goto('about:blank'); await sleep(3000);
          } else if (v === 'V3') {
            await sleep(20000);
          } else if (v === 'V4') {
            extra = await newContextPage(browser, undefined, `td2-${n}`);
            await loginAs(extra, TD);
            await extra.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 30000 });
            target = extra;
          }
          const rec = await attach(target);
          const res = await measure(target, url, rec);
          times[v].push(res.list);
          c.note(`${v} run ${n}`, `list=${f(res.list)} teams=${f(res.teams)} | net: ${netSummary(rec)} | console=[${consSummary(rec).text}]`);
        } catch (err) {
          times[v].push(null);
          c.note(`${v} run ${n}`, `EXCEPTION ${err.message}`);
        } finally {
          for (const p of [extra, p1]) { try { if (p && p.__context) await p.__context.close(); else if (p) await p.close(); } catch (_) {} }
        }
      }
    }
    c.note('variant summary', VARIANTS.map(v => `${v}=[${times[v].map(f).join(',')}]`).join(' '));
    for (const v of VARIANTS) {
      const m = median(times[v]);
      c.check(`${v} median list time < 15 s`, m < 15, `median=${m === Infinity ? 'never' : m + 's'}`);
    }
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
