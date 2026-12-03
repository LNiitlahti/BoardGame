// BoardGame/dev/tests/emulator/seed.js
// Seeds the LOCAL emulators with everything a scenario needs before it
// starts: god + second admin + 14 players (auth account and users/{uid}
// doc, same shape login.html writes), referral codes for every registration
// scenario, config/defaultRooms(V2) and the 43 spell cards from fixtures/.
const path = require('path');
const fs = require('fs');
const { TD, ADMIN2, PLAYERS, REFERRAL, requireEmulatorGuard } = require('./config');

function reviveTimestamps(value, Timestamp) {
  if (Array.isArray(value)) return value.map(v => reviveTimestamps(v, Timestamp));
  if (value && typeof value === 'object') {
    if (typeof value.__timestamp === 'string' && Object.keys(value).length === 1) {
      return Timestamp.fromDate(new Date(value.__timestamp));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = reviveTimestamps(v, Timestamp);
    return out;
  }
  return value;
}

function userDoc(acc, roles) {
  const now = new Date().toISOString();
  return {
    uid: acc.uid, email: acc.email, firstName: acc.firstName, lastName: acc.lastName,
    displayName: acc.firstName, fullName: `${acc.firstName} ${acc.lastName}`,
    isAdmin: !!roles.isAdmin, isSuperAdmin: !!roles.isGod, isGod: !!roles.isGod,
    assignedTournamentId: null, assignedTeamId: null, assignedTeamName: null,
    appointedAt: null, appointedBy: null,
    createdAt: now, lastLogin: now, referralCode: 'e2e-seed'
  };
}

function buildReferralDocs(creatorUid, Timestamp) {
  const now = new Date();
  const days = n => Timestamp.fromDate(new Date(now.getTime() + n * 86400000));
  const single = (code, used) => ({ id: code, data: {
    code, used, createdAt: now.toISOString(), createdBy: creatorUid,
    ...(used ? { assignedTo: 'someone-else', assignedEmail: 'taken@e2e.test', assignedName: 'Taken Player', usedAt: now.toISOString() } : {})
  } });
  const shared = (code, maxUses, useCount, validDays, label) => ({ id: code, data: {
    code, type: 'shared', label, maxUses, useCount, expiresAt: days(validDays),
    createdAt: now.toISOString(), createdBy: creatorUid
  } });
  return [
    single(REFERRAL.SINGLE_UNUSED, false),
    single(REFERRAL.SINGLE_UNUSED_2, false),
    single(REFERRAL.SINGLE_USED, true),
    shared(REFERRAL.SHARED_3, 3, 0, 7, 'E2E shared 3'),
    shared(REFERRAL.SHARED_FULL, 2, 2, 7, 'E2E full'),
    shared(REFERRAL.SHARED_EXPIRED, 10, 0, -1, 'E2E expired'),
    shared(REFERRAL.SHARED_BIG, 200, 0, 7, 'E2E big'),
    shared(REFERRAL.SHARED_TO_CLOSE, 5, 0, 7, 'E2E to close')
  ];
}

async function seed() {
  const { db, auth, Timestamp } = require('./admin-sdk').getAdmin();
  const accounts = [
    { acc: TD, roles: { isGod: true, isAdmin: true } },
    { acc: ADMIN2, roles: { isGod: true, isAdmin: true } },
    ...PLAYERS.map(p => ({ acc: p, roles: {} }))
  ];
  for (const { acc, roles } of accounts) {
    // No displayName on the Auth account on purpose: login.html registration never sets one,
    // so chat and other displayName readers must be tested the way production users look.
    await auth.createUser({ uid: acc.uid, email: acc.email, password: acc.password, emailVerified: true });
    await db.collection('users').doc(acc.uid).set(userDoc(acc, roles));
  }
  const batch = db.batch();
  for (const r of buildReferralDocs(TD.uid, Timestamp)) batch.set(db.collection('referralCodes').doc(r.id), r.data);
  const fixtures = path.join(__dirname, 'fixtures');
  for (const d of JSON.parse(fs.readFileSync(path.join(fixtures, 'config.json'), 'utf8'))) {
    batch.set(db.collection('config').doc(d.id), reviveTimestamps(d.data, Timestamp));
  }
  for (const d of JSON.parse(fs.readFileSync(path.join(fixtures, 'spellCards.json'), 'utf8'))) {
    batch.set(db.collection('spellCards').doc(d.id), reviveTimestamps(d.data, Timestamp));
  }
  await batch.commit();
  console.log(`[seed] ${accounts.length} accounts, ${Object.keys(REFERRAL).length} referral codes, config + 43 spell cards`);
}

if (require.main === module) {
  requireEmulatorGuard();
  seed().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
}
module.exports = { seed, reviveTimestamps, buildReferralDocs, userDoc };
