// BoardGame/dev/tests/emulator-seed.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { reviveTimestamps, buildReferralDocs } = require('./emulator/seed');
const { REFERRAL } = require('./emulator/config');

test('reviveTimestamps turns {__timestamp} into the given Timestamp class', () => {
  class FakeTs { static fromDate(d) { return { fake: d.toISOString() }; } }
  const out = reviveTimestamps({ a: { __timestamp: '2026-01-02T03:04:05.000Z' }, b: [{ __timestamp: '2026-01-01T00:00:00.000Z' }], c: 'x' }, FakeTs);
  assert.deepEqual(out, { a: { fake: '2026-01-02T03:04:05.000Z' }, b: [{ fake: '2026-01-01T00:00:00.000Z' }], c: 'x' });
});

test('buildReferralDocs covers every scenario code once', () => {
  class FakeTs { static fromDate(d) { return d; } }
  const docs = buildReferralDocs('creator-uid', FakeTs);
  const ids = docs.map(d => d.id).sort();
  assert.deepEqual(ids, Object.values(REFERRAL).sort());
  const full = docs.find(d => d.id === REFERRAL.SHARED_FULL).data;
  assert.equal(full.useCount, full.maxUses);
  const expired = docs.find(d => d.id === REFERRAL.SHARED_EXPIRED).data;
  assert.ok(expired.expiresAt < new Date());
  const used = docs.find(d => d.id === REFERRAL.SINGLE_USED).data;
  assert.equal(used.used, true);
});
