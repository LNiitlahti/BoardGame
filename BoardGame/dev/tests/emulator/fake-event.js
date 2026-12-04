// BoardGame/dev/tests/emulator/fake-event.js
// Pokes the DEMO tournament in the local emulator so the TV shows an event without the
// admin flow. Emulator only (admin-sdk.js binds to the emulator hosts; the guard refuses
// to run without E2E_EMULATOR=1). From BoardGame/, with the demo stack running:
//   E2E_EMULATOR=1 node dev/tests/emulator/fake-event.js capture q2r-1 3     # team 3 takes hex q2r-1
//   E2E_EMULATOR=1 node dev/tests/emulator/fake-event.js release q2r-1       # hex goes empty
//   E2E_EMULATOR=1 node dev/tests/emulator/fake-event.js points 3 +2         # team 3 gains 2 points
//   E2E_EMULATOR=1 node dev/tests/emulator/fake-event.js phase scoring_hex   # jump the TV to a phase
//   E2E_EMULATOR=1 node dev/tests/emulator/fake-event.js wave 2              # team 2 takes a ring of hexes, one per second
//   E2E_EMULATOR=1 node dev/tests/emulator/fake-event.js show                # print board + points
// Tournament id: DEMO_TID env, default the newest demo-* tournament (the demo is named after the day it was started).
const { requireEmulatorGuard } = require('./config');
requireEmulatorGuard();
const { getAdmin } = require('./admin-sdk');
const { db } = getAdmin();
let tid = process.env.DEMO_TID || null;   // null = newest demo-* tournament in the emulator
let ref = null;
async function resolveTid() {
  if (!tid) {
    const q = await db.collection('tournaments').where('__name__', '>=', 'demo-').where('__name__', '<', 'demo.').get();
    const ids = q.docs.map(d => d.id).sort();
    if (!ids.length) throw new Error('no demo-* tournament in the emulator (is the demo running?)');
    tid = ids[ids.length - 1];
  }
  ref = db.collection('tournaments').doc(tid);
}
const [cmd, a, b] = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  await resolveTid();
  const snap = await ref.get();
  if (!snap.exists) throw new Error(`tournament ${tid} not found in the emulator (is the demo running?)`);
  const t = snap.data();
  if (cmd === 'capture') {
    await ref.update({ [`board.${a}`]: Number(b) });
    console.log(`team ${b} took ${a}`);
  } else if (cmd === 'release') {
    const { FieldValue } = getAdmin();
    await ref.update({ [`board.${a}`]: FieldValue.delete() });
    console.log(`${a} is empty again`);
  } else if (cmd === 'points') {
    const teams = t.teams.map(x => x.id === Number(a) ? { ...x, points: (x.points || 0) + Number(b) } : x);
    await ref.update({ teams });
    console.log(`team ${a} points -> ${teams.find(x => x.id === Number(a)).points}`);
  } else if (cmd === 'phase') {
    await ref.update({ 'currentPhase.name': a });
    console.log(`phase -> ${a}`);
  } else if (cmd === 'wave') {
    const ring = ['q1r0', 'q1r-1', 'q0r-1', 'q-1r0', 'q-1r1', 'q0r1', 'q2r-1', 'q2r-2', 'q1r-2'];
    for (const c of ring) { await ref.update({ [`board.${c}`]: Number(a) }); console.log(`team ${a} took ${c}`); await sleep(1000); }
  } else if (cmd === 'show') {
    console.log('phase', t.currentPhase && t.currentPhase.name);
    console.log('board', JSON.stringify(t.board || {}));
    console.log('points', (t.teams || []).map(x => `${x.name}=${x.points || 0}`).join(', '));
  } else {
    console.log('commands: capture <coord> <teamId> | release <coord> | points <teamId> <delta> | phase <name> | wave <teamId> | show');
    process.exit(2);
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
