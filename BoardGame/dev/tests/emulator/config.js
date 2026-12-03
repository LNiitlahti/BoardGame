// BoardGame/dev/tests/emulator/config.js
// Shared constants for the emulator test tier. EMULATOR ONLY. Nothing here
// may ever name the production project.
const PROJECT_ID = 'demo-boardgame';
// Port slot: E2E_PORT_SLOT=N shifts every port by N*100 so several emulator
// suites can run side by side. Slot 0 (default) = the original ports.
const SLOT = Number(process.env.E2E_PORT_SLOT || 0);
const BASE_PORTS = { auth: 9099, firestore: 8089, functions: 5001, ui: 4000, hub: 4400, web: 8080 };
const PORTS = Object.fromEntries(Object.entries(BASE_PORTS).map(([k, v]) => [k, v + SLOT * 100]));
const HOST = '127.0.0.1';

// Chrome --host-resolver-rules: every Firebase/Google API host resolves to
// localhost, where nothing listens on 443, so a page that somehow kept the
// real config fails instead of touching production. www.gstatic.com (the
// SDK scripts) is deliberately NOT in this list.
const BLOCKED_HOST_PATTERNS = [
  '*.googleapis.com', '*.cloudfunctions.net', '*.firebaseio.com',
  '*.firebaseapp.com', '*.firebase.com', '*.google-analytics.com'
];
// fonts.googleapis.com is a CDN stylesheet host, not a Firebase API: exempt so pages render with fonts.
const HOST_RESOLVER_RULES = [...BLOCKED_HOST_PATTERNS.map(p => `MAP ${p} ${HOST}`), 'EXCLUDE fonts.googleapis.com'].join(', ');
const BLOCKED_HOST_REGEX = /^(?!fonts\.googleapis\.com$).*(^|\.)(googleapis\.com|cloudfunctions\.net|firebaseio\.com|firebaseapp\.com|firebase\.com|google-analytics\.com)$/;

// Deterministic accounts. The emulator is wiped before every script, so the
// uids are fixed on purpose: tests can address users without lookups.
const TD = { uid: 'e2e-td-god', email: 'td@e2e.test', password: 'E2eGod!2026', firstName: 'Lassi', lastName: 'TestDirector' };
const ADMIN2 = { uid: 'e2e-admin-2', email: 'admin2@e2e.test', password: 'E2eAdmin!2026', firstName: 'Second', lastName: 'Admin' };
const PLAYERS = Array.from({ length: 14 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return { uid: `e2e-player-${n}`, email: `player${n}@e2e.test`, password: `E2ePlayer!${n}`, firstName: `Pelaaja${n}`, lastName: 'E2E' };
});

// Referral codes created by seed.js. Names say what each one is for.
const REFERRAL = {
  SINGLE_UNUSED: 'E2EONE01',
  SINGLE_UNUSED_2: 'E2EONE02',
  SINGLE_USED: 'E2EUSED1',
  SHARED_3: 'E2ESHARE3',      // maxUses 3, valid 7 days
  SHARED_FULL: 'E2EFULL2',    // maxUses 2, useCount 2
  SHARED_EXPIRED: 'E2EEXPIRD',
  SHARED_BIG: 'E2EBIG200',    // maxUses 200 (the app's maximum; there is no true "unlimited")
  SHARED_TO_CLOSE: 'E2ECLOSE5' // maxUses 5, admin closes it mid-test
};

function requireEmulatorGuard() {
  if (process.env.E2E_EMULATOR !== '1') {
    console.error('Refusing to run: E2E_EMULATOR is not 1. This script only runs under dev/tests/emulator/run-emulator-suite.js.');
    process.exit(2);
  }
  if ((process.env.BASE_URL || '').includes('niitlahti.fi')) {
    console.error('Refusing to run: BASE_URL points at the production site.');
    process.exit(2);
  }
}

const BASE_URL = process.env.BASE_URL || `http://localhost:${PORTS.web}`;

module.exports = { PROJECT_ID, PORTS, SLOT, BASE_PORTS, HOST, HOST_RESOLVER_RULES, BLOCKED_HOST_REGEX, TD, ADMIN2, PLAYERS, REFERRAL, requireEmulatorGuard, BASE_URL };
