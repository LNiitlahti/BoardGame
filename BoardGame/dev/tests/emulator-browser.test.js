// BoardGame/dev/tests/emulator-browser.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { HOST_RESOLVER_RULES, BLOCKED_HOST_REGEX } = require('./emulator/config');
const { emulatorChromeArgs, Checker } = require('./emulator/browser');

test('chrome args block Firebase hosts but not gstatic', () => {
  const args = emulatorChromeArgs();
  const rules = args.find(a => a.startsWith('--host-resolver-rules='));
  assert.ok(rules, 'has host-resolver-rules');
  assert.ok(rules.includes('MAP *.googleapis.com 127.0.0.1'));
  assert.ok(!rules.includes('gstatic'));
  assert.equal(rules, `--host-resolver-rules=${HOST_RESOLVER_RULES}`);
});

test('blocked host regex matches production hosts only', () => {
  assert.ok(BLOCKED_HOST_REGEX.test('firestore.googleapis.com'));
  assert.ok(BLOCKED_HOST_REGEX.test('europe-north1-boardgame-7b9f0.cloudfunctions.net'));
  assert.ok(!BLOCKED_HOST_REGEX.test('www.gstatic.com'));
  assert.ok(!BLOCKED_HOST_REGEX.test('localhost'));
});

test('Checker counts passes and failures and reports', () => {
  const c = new Checker('unit');
  c.check('a', true); c.check('b', false, 'because'); c.check('c', true);
  assert.deepEqual(c.summary(), { name: 'unit', pass: 2, fail: 1, failures: ['b: because'] });
});
