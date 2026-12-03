// BoardGame/dev/tests/emulator/wipe.js
// Clears every document and every auth account in the LOCAL emulators via
// their REST clear endpoints. These endpoints exist only on the emulator;
// production has no such route, which is the whole point.
const { PROJECT_ID, PORTS, HOST, requireEmulatorGuard } = require('./config');

async function wipe() {
  const fsUrl = `http://${HOST}:${PORTS.firestore}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
  const authUrl = `http://${HOST}:${PORTS.auth}/emulator/v1/projects/${PROJECT_ID}/accounts`;
  for (const url of [fsUrl, authUrl]) {
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error(`wipe failed ${res.status} for ${url}: ${await res.text()}`);
  }
  console.log('[wipe] firestore + auth emulator data cleared');
}

if (require.main === module) {
  requireEmulatorGuard();
  wipe().catch(err => { console.error(err); process.exit(1); });
}
module.exports = { wipe };
