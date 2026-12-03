// backup-firestore-dump.js — READ-ONLY local JSON dump of the production
// Firestore database, taken through the god/TD account's normal web session.
//
// Purpose: a second, local safety copy next to the managed Firestore export
// taken in the Google Cloud console. It never writes to Firestore. It is NOT
// a restore tool and its output must never be pasted into emulator fixtures
// (real people's data).
//
// USAGE (from BoardGame/):
//   node dev/tests/backup-firestore-dump.js --out=C:/domainkeskus/boardgame-backups/2026-12-03
//
// Output: <out>/firestore/<collection path>.json, one file per collection,
// plus <out>/firestore/manifest.json with document counts, total reads and
// every path that was denied or failed. Firestore Timestamps are written as
// { "__timestamp": "<ISO>" }.
//
// Reads: one per document. The manifest prints the total at the end.

require('dotenv').config({ path: __dirname + '/.env.e2e' });
const fs = require('fs');
const path = require('path');
const { startServer } = require('./e2e-server');
const { launchBrowser, newLoggedInPage } = require('./e2e-harness');

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};

const OUT = path.resolve(flag('out', path.join(process.cwd(), 'firestore-dump')));
const PORT = process.env.E2E_PORT ? Number(process.env.E2E_PORT) : 8080;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const PAGE_SIZE = 300;

// Subcollections under tournaments/{id}, taken from the app code
// (grep "collection('...')" in full/scripts and functions/lib).
const TOURNAMENT_SUBCOLLECTIONS = [
  'eventLog', 'onboarding', 'matches', 'actionLog', 'meta', 'backups',
  'chatTournament', 'discordCommands', 'discordConfig', 'discordLinks'
];
const TOP_LEVEL = ['users', 'referralCodes', 'seasons', 'config', 'spellCards', 'actionLog', 'tournaments'];

function safeName(p) { return p.replace(/[^A-Za-z0-9_\-\/]/g, '_'); }

async function main() {
  if (!process.env.TD_EMAIL || !process.env.TD_PASSWORD) {
    console.error('TD_EMAIL / TD_PASSWORD missing in .env.e2e'); process.exit(1);
  }
  fs.mkdirSync(path.join(OUT, 'firestore'), { recursive: true });
  const server = await startServer(path.resolve(__dirname, '..', '..'), PORT);
  const browser = await launchBrowser();
  const manifest = { startedAt: new Date().toISOString(), collections: {}, errors: [], totalDocs: 0 };
  try {
    const page = await newLoggedInPage(browser, BASE_URL, process.env.TD_EMAIL, process.env.TD_PASSWORD);
    // index.html redirects onward after login, which destroys the page's JS
    // context mid-read. Park on rulebook.html: it loads Firebase, keeps the
    // signed-in session, and never navigates away.
    await page.goto(`${BASE_URL}/rulebook.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof firebase !== 'undefined' && !!window.firebaseDB && firebase.auth().currentUser && !firebase.auth().currentUser.isAnonymous, { timeout: 20000 });

    // Reads one whole collection in pages, serialising Timestamps. Returns
    // { docs: [{id, data}], error }.
    const readCollection = async (collPath) => {
      const result = await page.evaluate(async (collPath, pageSize) => {
        const db = firebase.firestore();
        const ser = (v) => {
          if (v === null || v === undefined) return v;
          if (v instanceof firebase.firestore.Timestamp) return { __timestamp: v.toDate().toISOString() };
          if (v instanceof firebase.firestore.DocumentReference) return { __ref: v.path };
          if (Array.isArray(v)) return v.map(ser);
          if (typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = ser(v[k]); return o; }
          return v;
        };
        const docs = [];
        try {
          let q = db.collection(collPath).orderBy(firebase.firestore.FieldPath.documentId()).limit(pageSize);
          let last = null;
          for (;;) {
            const snap = await (last ? q.startAfter(last) : q).get();
            snap.docs.forEach(d => docs.push({ id: d.id, data: ser(d.data()) }));
            if (snap.docs.length < pageSize) break;
            last = snap.docs[snap.docs.length - 1];
          }
          return { docs };
        } catch (e) {
          return { docs, error: (e && (e.code || e.message)) || String(e) };
        }
      }, collPath, PAGE_SIZE);
      return result;
    };

    const dump = async (collPath) => {
      const { docs, error } = await readCollection(collPath);
      const file = path.join(OUT, 'firestore', safeName(collPath) + '.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(docs, null, 1));
      manifest.collections[collPath] = docs.length;
      manifest.totalDocs += docs.length;
      if (error) manifest.errors.push({ path: collPath, error });
      console.log(`  ${collPath}: ${docs.length} docs${error ? '  ERROR ' + error : ''}`);
      return docs;
    };

    console.log(`Dumping to ${OUT}`);
    const top = {};
    for (const c of TOP_LEVEL) top[c] = await dump(c);

    for (const t of top.tournaments || []) {
      const base = `tournaments/${t.id}`;
      for (const sub of TOURNAMENT_SUBCOLLECTIONS) {
        const docs = await dump(`${base}/${sub}`);
        if (sub === 'matches') {
          for (const m of docs) await dump(`${base}/matches/${m.id}/actions`);
        }
      }
      // Team chat rooms live at chatTeams/{teamId}/messages; the {teamId}
      // docs themselves don't exist, so list rooms from the team ids.
      const teamIds = new Set((t.data.teams || []).map(x => String(x.id)));
      for (const id of teamIds) await dump(`${base}/chatTeams/${id}/messages`);
    }

    manifest.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(OUT, 'firestore', 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(`\nDONE: ${manifest.totalDocs} documents read, ${manifest.errors.length} path error(s).`);
    if (manifest.errors.length) manifest.errors.forEach(e => console.log(`  DENIED/FAILED ${e.path}: ${e.error}`));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
