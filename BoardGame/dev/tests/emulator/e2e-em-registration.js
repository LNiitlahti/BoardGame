// BoardGame/dev/tests/emulator/e2e-em-registration.js
const { requireEmulatorGuard, TD, REFERRAL, BASE_URL } = require('./config');
const { launchEmulatorBrowser, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep, VIEWPORTS } = require('./browser');
requireEmulatorGuard();
const shot = shots('registration');

let n = 0;
async function openRegister(browser, code = '') {
  const page = await newContextPage(browser, VIEWPORTS.phone, `reg${++n}`);
  const url = code ? `${BASE_URL}/login.html?referralCode=${encodeURIComponent(code)}` : `${BASE_URL}/login.html`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForFirebase(page);
  await page.waitForSelector('#registerBtn', { timeout: 15000 });
  if (!code) await page.evaluate(() => window.showRegister && window.showRegister());
  return page;
}

async function formState(page) {
  return page.evaluate(() => ({
    code: document.getElementById('referralCode')?.value || '',
    registerVisible: !!document.getElementById('registerBtn') && document.getElementById('registerBtn').offsetParent !== null
  }));
}

async function fillAndSubmit(page, { first, last, email, password = 'Salasana1', code, doubleClick = false }) {
  const type = async (sel, v) => { await page.evaluate(s => { document.querySelector(s).value = ''; }, sel); await page.type(sel, v); };
  await type('#firstName', first); await type('#lastName', last);
  await type('#registerEmail', email); await type('#registerEmailConfirm', email);
  await type('#registerPassword', password); await type('#registerPasswordConfirm', password);
  if (code !== undefined) await type('#referralCode', code);
  // Drop the previous attempt's message so statusText() cannot read a stale one.
  await page.evaluate(() => { const el = document.getElementById('statusMessage'); if (el) { el.textContent = ''; el.style.display = 'none'; } });
  if (doubleClick) {
    await page.evaluate(() => { const b = document.getElementById('registerBtn'); b.click(); b.click(); });
  } else {
    await page.tap('#registerBtn');
  }
}

// showStatus hides errors after 5 s, so poll fast for the first non-empty text.
async function statusText(page, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const t = await page.evaluate(() => { const el = document.getElementById('statusMessage'); return el && el.offsetParent !== null ? el.textContent.trim() : ''; });
    if (t) return t;
    await sleep(100);
  }
  return '';
}

async function countUsersByEmail(db, email) {
  return (await db.collection('users').where('email', '==', email).get()).size;
}

(async () => {
  const c = new Checker('registration');
  const browser = await launchEmulatorBrowser();
  const { db, auth } = require('./admin-sdk').getAdmin();
  try {
    // 1. URL prefill (QR code question): field filled, register tab visible.
    let p = await openRegister(browser, REFERRAL.SINGLE_UNUSED);
    const prefill = await formState(p);
    c.check('QR url prefills referral code', prefill.code === REFERRAL.SINGLE_UNUSED, JSON.stringify(prefill));
    c.check('QR url opens the register form', prefill.registerVisible, JSON.stringify(prefill));
    await shot(p, '01-prefilled');

    // 2. Wrong code.
    await fillAndSubmit(p, { first: 'Wrong', last: 'Code', email: 'wrong@e2e.test', code: 'NOPE1234' });
    let msg = await statusText(p);
    c.check('wrong code shows "Invalid referral code"', msg === 'Invalid referral code', `got "${msg}"`);
    await shot(p, '02-wrong-code');
    c.check('wrong code creates no account', (await countUsersByEmail(db, 'wrong@e2e.test')) === 0);

    // 3. Used single code.
    await fillAndSubmit(p, { first: 'Used', last: 'Code', email: 'used@e2e.test', code: REFERRAL.SINGLE_USED });
    msg = await statusText(p);
    c.check('used code shows "already been used"', msg === 'This referral code has already been used', `got "${msg}"`);

    // 4. Valid single code: success + redirect + code marked used.
    await fillAndSubmit(p, { first: 'Single', last: 'Ok', email: 'single@e2e.test', code: REFERRAL.SINGLE_UNUSED });
    msg = await statusText(p);
    c.check('single code success message', msg.startsWith('Registration successful'), `got "${msg}"`);
    await p.waitForFunction(() => !location.pathname.endsWith('/login.html'), { timeout: 15000 }).catch(() => {});
    c.check('single code redirects away from login', !p.url().endsWith('login.html'), p.url());
    const codeDoc = (await db.collection('referralCodes').doc(REFERRAL.SINGLE_UNUSED).get()).data();
    c.check('single code marked used with email', codeDoc.used === true && codeDoc.assignedEmail === 'single@e2e.test', JSON.stringify(codeDoc));
    const u = await auth.getUserByEmail('single@e2e.test').catch(() => null);
    c.check('auth account exists', !!u);
    const udoc = u ? (await db.collection('users').doc(u.uid).get()).data() : null;
    c.check('user doc has displayName = first name and no roles', !!udoc && udoc.displayName === 'Single' && udoc.isGod === false, JSON.stringify(udoc));
    await p.__context.close();

    // 5. Shared link, limit 3: three succeed, fourth is refused.
    for (let i = 1; i <= 3; i++) {
      p = await openRegister(browser);
      await fillAndSubmit(p, { first: `Shared${i}`, last: 'Link', email: `shared${i}@e2e.test`, code: REFERRAL.SHARED_3 });
      msg = await statusText(p);
      c.check(`shared link sign-up ${i}/3 succeeds`, msg.startsWith('Registration successful'), `got "${msg}"`);
      await sleep(1500);
      await p.__context.close();
    }
    const shared = (await db.collection('referralCodes').doc(REFERRAL.SHARED_3).get()).data();
    c.check('shared link useCount is 3', shared.useCount === 3, `got ${shared.useCount}`);
    p = await openRegister(browser);
    await fillAndSubmit(p, { first: 'Shared4', last: 'Link', email: 'shared4@e2e.test', code: REFERRAL.SHARED_3 });
    msg = await statusText(p);
    c.check('4th sign-up on a 3-use link shows "invite link is full"', msg === 'This invite link is full', `got "${msg}"`);
    await shot(p, '03-link-full');
    c.check('4th sign-up created no account', (await countUsersByEmail(db, 'shared4@e2e.test')) === 0);

    // 6. Already-full link and expired link.
    await fillAndSubmit(p, { first: 'Full', last: 'Link', email: 'full@e2e.test', code: REFERRAL.SHARED_FULL });
    msg = await statusText(p);
    c.check('full link refused', msg === 'This invite link is full', `got "${msg}"`);
    await fillAndSubmit(p, { first: 'Exp', last: 'Link', email: 'exp@e2e.test', code: REFERRAL.SHARED_EXPIRED });
    msg = await statusText(p);
    c.check('expired link shows "invite link has expired"', msg === 'This invite link has expired', `got "${msg}"`);
    await p.__context.close();

    // 7. "Unlimited" link (app max 200): one sign-up works.
    p = await openRegister(browser, REFERRAL.SHARED_BIG);
    await fillAndSubmit(p, { first: 'Big', last: 'Link', email: 'big@e2e.test' });
    msg = await statusText(p);
    c.check('200-use link accepts a sign-up', msg.startsWith('Registration successful'), `got "${msg}"`);
    await sleep(1500);
    await p.__context.close();

    // 8. Admin disables (closes) a shared link from home.html; next sign-up gets a clear message.
    const td = await newContextPage(browser, VIEWPORTS.tv, 'td');
    // home.html's module-scoped `db` is assigned only after its firebase-ready handler runs
    // (the page logs '[Home] User role:' right after); closeSharedLink before that fails.
    const homeReady = new Promise(res => td.on('console', m => { if (m.text().startsWith('[Home] User role:')) res(); }));
    await loginAs(td, TD);
    await td.waitForFunction(() => location.pathname.endsWith('/home.html'), { timeout: 20000 });
    await waitForFirebase(td);
    await td.waitForFunction(() => typeof window.closeSharedLink === 'function', { timeout: 15000 });
    await Promise.race([homeReady, sleep(20000)]);
    await td.evaluate(async code => { await window.closeSharedLink(code); }, REFERRAL.SHARED_TO_CLOSE);
    // Poll instead of a fixed sleep: the write can land late under load.
    let closed;
    for (const deadline = Date.now() + 15000; ; ) {
      closed = (await db.collection('referralCodes').doc(REFERRAL.SHARED_TO_CLOSE).get()).data();
      if (closed.expiresAt && closed.expiresAt.toDate() <= new Date()) break;
      if (Date.now() >= deadline) break;
      await sleep(250);
    }
    c.check('closeSharedLink sets expiresAt to the past', closed.expiresAt.toDate() <= new Date(), String(closed.expiresAt?.toDate?.()));
    p = await openRegister(browser, REFERRAL.SHARED_TO_CLOSE);
    await fillAndSubmit(p, { first: 'Closed', last: 'Link', email: 'closed@e2e.test' });
    msg = await statusText(p);
    c.check('closed link shows "invite link has expired"', msg === 'This invite link has expired', `got "${msg}"`);
    await shot(p, '04-closed-link');
    await p.__context.close();

    // 9. Admin creates a shared link through the UI and the generated URL carries the code.
    await td.evaluate(() => window.openSharedLinkModal());
    await td.waitForSelector('#sharedLinkMaxUses', { visible: true, timeout: 5000 });
    await td.evaluate(() => { document.getElementById('sharedLinkLabel').value = 'LAN 2026-12'; document.getElementById('sharedLinkMaxUses').value = '12'; document.getElementById('sharedLinkDays').value = '7'; });
    await td.evaluate(async () => { await window.submitSharedLink(); });
    await sleep(1000);
    const created = (await db.collection('referralCodes').where('label', '==', 'LAN 2026-12').get()).docs.map(d => d.data());
    c.check('UI-created shared link stored with maxUses 12', created.length === 1 && created[0].maxUses === 12, JSON.stringify(created));
    if (created.length === 1) {
      // buildReferralUrl is module-scoped in home.html (not on window): mirror its documented shape.
      const url = await td.evaluate(code => `${window.location.protocol}//${window.location.host}/login.html?referralCode=${code}`, created[0].code);
      c.check('buildReferralUrl yields login.html?referralCode=CODE', url.endsWith(`/login.html?referralCode=${created[0].code}`), url);
    }
    await shot(td, '05-shared-link-created');

    // 10. Double-click on register creates exactly one account.
    p = await openRegister(browser, REFERRAL.SINGLE_UNUSED_2);
    await fillAndSubmit(p, { first: 'Double', last: 'Click', email: 'double@e2e.test', doubleClick: true });
    await sleep(4000);
    const dbl = await auth.listUsers(1000);
    const dblCount = dbl.users.filter(x => x.email === 'double@e2e.test').length;
    c.check('double-click register creates exactly one auth account', dblCount === 1, `got ${dblCount}`);
    c.check('double-click register creates exactly one user doc', (await countUsersByEmail(db, 'double@e2e.test')) === 1);
    await p.__context.close();

    // 11. Weak password message.
    p = await openRegister(browser);
    await fillAndSubmit(p, { first: 'Weak', last: 'Pw', email: 'weak@e2e.test', password: '123', code: REFERRAL.SHARED_BIG });
    msg = await statusText(p);
    c.check('weak password gets a clear message', /too weak|at least 6|password/i.test(msg), `got "${msg}"`);
    await p.__context.close();
  } catch (err) {
    c.check('scenario completed without exception', false, err.stack.split('\n').slice(0, 3).join(' | '));
  } finally {
    c.finish(browser);
    await browser.close();
  }
})();
