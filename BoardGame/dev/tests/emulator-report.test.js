// BoardGame/dev/tests/emulator-report.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { parseScenarioOutput, renderRoundReport, nextRoundNumber } = require('./emulator/suite-inner');

test('parseScenarioOutput reads SUMMARY and FAILURE lines', () => {
  const out = 'noise\nCHECK PASS a\nCHECK FAIL b :: boom\nSUMMARY reg pass=1 fail=1\nFAILURE b: boom\n';
  assert.deepEqual(parseScenarioOutput(out), { pass: 1, fail: 1, failures: ['b: boom'] });
});

test('parseScenarioOutput treats missing SUMMARY as a crash', () => {
  assert.deepEqual(parseScenarioOutput('TypeError: x'), { pass: 0, fail: 1, failures: ['no SUMMARY line (script crashed)'] });
});

test('renderRoundReport lists totals and failures only', () => {
  const md = renderRoundReport(3, new Date('2026-12-04T10:00:00Z'), [
    { name: 'smoke', pass: 5, fail: 0, failures: [], seconds: 12, exitCode: 0 },
    { name: 'registration', pass: 8, fail: 2, failures: ['full link accepted 3rd signup', 'no message on used code'], seconds: 40, exitCode: 1 }
  ]);
  assert.match(md, /^# Round 03/m);
  assert.match(md, /13 passed, 2 failed/);
  assert.match(md, /registration \| 8 \| 2/);
  assert.match(md, /- full link accepted 3rd signup/);
  assert.doesNotMatch(md, /CHECK PASS/);
});

test('nextRoundNumber counts existing round files', () => {
  assert.equal(nextRoundNumber(['round-01.md', 'round-02.md', 'prod-test-data.md']), 3);
  assert.equal(nextRoundNumber([]), 1);
});

test('mergeResults joins slot files in suite order and rejects duplicates', () => {
  const { mergeResults } = require('./emulator/merge-round');
  const a = JSON.stringify({ results: [{ name: 'viewer', pass: 1, fail: 0 }, { name: 'smoke', pass: 5, fail: 0 }] });
  const b = JSON.stringify({ results: [{ name: 'registration', pass: 26, fail: 0 }] });
  assert.deepStrictEqual(mergeResults([a, b]).map(r => r.name), ['smoke', 'registration', 'viewer']);
  assert.throws(() => mergeResults([a, a]), /appears twice/);
});
