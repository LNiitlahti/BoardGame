// BoardGame/dev/tests/emulator-patched-server.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { startPatchedServer } = require('./emulator/patched-server');
const { PROJECT_ID, PORTS } = require('./emulator/config');

const ROOT = path.resolve(__dirname, '..', '..');

test('patched server injects useEmulator calls into firebase-loader.js', async () => {
  const server = await startPatchedServer(ROOT, 8097);
  try {
    const text = await (await fetch('http://localhost:8097/shared/scripts/firebase-loader.js')).text();
    assert.match(text, /firebase\.initializeApp\(firebaseConfig\);\s*\n\s*\/\/ E2E-EMULATOR PATCH/);
    assert.match(text, new RegExp(`useEmulator\\('http://127\\.0\\.0\\.1:${PORTS.auth}'`));
    assert.match(text, new RegExp(`useEmulator\\('127\\.0\\.0\\.1', ${PORTS.firestore}\\)`));
    assert.match(text, new RegExp(`functions\\('europe-north1'\\)\\.useEmulator\\('127\\.0\\.0\\.1', ${PORTS.functions}\\)`));
    // The real file must still be there after the patch (nothing lost).
    assert.match(text, /window\.firebaseFunctions = firebase\.app\(\)\.functions\('europe-north1'\)/);
  } finally { server.close(); }
});

test('patched server replaces firebase.js with the demo project config', async () => {
  const server = await startPatchedServer(ROOT, 8098);
  try {
    const text = await (await fetch('http://localhost:8098/full/../shared/scripts/firebase.js')).text();
    assert.match(text, /const firebaseConfig = \{/);
    assert.match(text, new RegExp(`projectId: "${PROJECT_ID}"`));
    assert.doesNotMatch(text, /boardgame-7b9f0/);
  } finally { server.close(); }
});

test('patched server still serves ordinary files', async () => {
  const server = await startPatchedServer(ROOT, 8099);
  try {
    const res = await fetch('http://localhost:8099/login.html');
    assert.equal(res.status, 200);
    assert.match(await res.text(), /id="registerBtn"/);
  } finally { server.close(); }
});
