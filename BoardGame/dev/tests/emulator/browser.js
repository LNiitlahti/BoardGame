// BoardGame/dev/tests/emulator/browser.js
// Browser + assertion helpers for emulator scenarios.
//  - launchEmulatorBrowser(): harness launchBrowser with production hosts
//    mapped to 127.0.0.1 (hard safety net) and a leak recorder.
//  - Checker: tiny pass/fail counter that prints machine-readable lines
//    `CHECK PASS <name>` / `CHECK FAIL <name> :: <detail>` for suite-inner.js.
//  - VIEWPORTS: phone 390, tablet 820, tv 1920.
const path = require('path');
const harness = require('../e2e-harness');
const { HOST_RESOLVER_RULES, BLOCKED_HOST_REGEX, requireEmulatorGuard, BASE_URL } = require('./config');

const VIEWPORTS = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tv: { width: 1920, height: 1080 }
};

function emulatorChromeArgs() {
  return [`--host-resolver-rules=${HOST_RESOLVER_RULES}`, '--disable-features=TranslateUI'];
}

// Records every request to a blocked host. Under host-resolver-rules these
// fail at the socket, but the attempt itself is the finding.
function attachLeakRecorder(page, leaks, label) {
  page.on('request', req => {
    try {
      const host = new URL(req.url()).hostname;
      if (BLOCKED_HOST_REGEX.test(host)) leaks.push(`${label}: ${req.method()} ${req.url()}`);
    } catch (_) { /* data: urls etc. */ }
  });
}

async function launchEmulatorBrowser(options = {}) {
  requireEmulatorGuard();
  const browser = await harness.launchBrowser({ args: emulatorChromeArgs(), ...options });
  browser.__leaks = [];
  return browser;
}

function wirePage(page, browser, label) {
  attachLeakRecorder(page, browser.__leaks, label);
  page.__errors = [];
  page.on('pageerror', e => page.__errors.push(`${label}: ${e.message}`));
  page.on('dialog', d => d.accept());
}

async function newPage(browser, viewport = VIEWPORTS.tv, label = 'page') {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  wirePage(page, browser, label);
  return page;
}

// Separate browser context = separate cookies/IndexedDB = separate login.
async function newContextPage(browser, viewport = VIEWPORTS.tv, label = 'ctx') {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(viewport);
  wirePage(page, browser, label);
  page.__context = context;
  return page;
}

async function loginAs(page, acc) {
  await harness.login(page, BASE_URL, acc.email, acc.password);
}

// Waits until the SDK is up AND the emulator patch ran. If the patch marker
// is missing the page is talking to the real config: abort the whole run.
async function waitForFirebase(page) {
  await page.waitForFunction(() => typeof firebase !== 'undefined' && !!window.firebaseDB, { timeout: 20000 });
  const patched = await page.evaluate(() => window.__E2E_EMULATOR__ === true);
  if (!patched) throw new Error('SAFETY: page loaded without the emulator patch marker. Aborting.');
}

class Checker {
  constructor(name) { this.name = name; this.pass = 0; this.fail = 0; this.failures = []; }
  check(label, condition, detail = '') {
    if (condition) { this.pass++; console.log(`CHECK PASS ${label}`); }
    else { this.fail++; this.failures.push(detail ? `${label}: ${detail}` : label); console.log(`CHECK FAIL ${label} :: ${detail}`); }
    return !!condition;
  }
  // Informational: always passes, but records the detail in the log for the report writer.
  note(label, detail) { console.log(`NOTE ${label} :: ${detail}`); }
  summary() { return { name: this.name, pass: this.pass, fail: this.fail, failures: this.failures }; }
  // Prints the summary line suite-inner.js parses, then sets the exit code.
  finish(browser) {
    const leaks = browser?.__leaks || [];
    if (leaks.length) { this.fail++; this.failures.push(`network leak to blocked host: ${leaks[0]}`); console.log(`CHECK FAIL network-leak :: ${leaks.length} request(s), first: ${leaks[0]}`); }
    console.log(`SUMMARY ${this.name} pass=${this.pass} fail=${this.fail}`);
    for (const f of this.failures) console.log(`FAILURE ${f}`);
    process.exitCode = this.fail ? 1 : 0;
  }
}

const shots = (subdir) => (page, name) => harness.screenshot(page, name, path.join('emulator', subdir));

module.exports = { VIEWPORTS, emulatorChromeArgs, launchEmulatorBrowser, newPage, newContextPage, loginAs, waitForFirebase, Checker, shots, sleep: harness.sleep, BASE_URL };
