// Printable referral invite: the vendored QR encoder and the pure page layout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const qrcode = require(path.join(ROOT, 'shared/vendor/qrcode-generator.js'));

const URL = 'https://boardgame.niitlahti.fi/login.html?referralCode=K7PM3RQX';

test('the vendored encoder makes a QR grid for a referral link, finder pattern top-left', () => {
    const qr = qrcode(0, 'M');
    qr.addData(URL);
    qr.make();
    const n = qr.getModuleCount();
    assert.ok(n >= 29 && n <= 49, `module count ${n}`);
    // Finder pattern: 7x7 ring of dark modules at the top-left corner, white ring inside, dark 3x3 core.
    for (let i = 0; i < 7; i++) { assert.ok(qr.isDark(0, i)); assert.ok(qr.isDark(i, 0)); assert.ok(qr.isDark(6, i)); assert.ok(qr.isDark(i, 6)); }
    assert.ok(!qr.isDark(1, 1));
    assert.ok(qr.isDark(3, 3));
});

const Invite = require(path.join(ROOT, 'shared/scripts/referral-invite-pdf.js'));

test('layout places everything inside A4 margins and centres the QR', () => {
    const L = Invite.layout({ code: 'K7PM3RQX', url: URL, modules: 37 });
    assert.deepStrictEqual(L.page, { w: 210, h: 297 });
    assert.strictEqual(L.qr.modules, 37);
    assert.ok(Math.abs(L.qr.x + L.qr.size / 2 - 105) < 1e-9, 'QR centred');
    assert.ok(L.qr.size >= 100 && L.qr.size <= 120);
    assert.ok(L.qr.cell > 0 && Math.abs(L.qr.cell * (37 + 2 * L.qr.quiet) - L.qr.size) < 1e-9);
    const inside = (y) => y >= 10 && y <= 287;
    for (const t of L.texts) { assert.ok(inside(t.y), `${t.key} y=${t.y}`); assert.strictEqual(t.x, 105); assert.strictEqual(t.align, 'center'); }
    assert.ok(inside(L.qr.y) && inside(L.qr.y + L.qr.size));
    assert.deepStrictEqual(L.texts.map(t => t.key), ['label', 'code', 'line1', 'line2', 'address']);
    assert.strictEqual(L.texts.find(t => t.key === 'code').text, 'K7PM3RQX');
    assert.strictEqual(L.texts.find(t => t.key === 'address').text, 'boardgame.niitlahti.fi/login.html');
    assert.strictEqual(L.texts.find(t => t.key === 'label').text, 'Rekisteröidy QR-koodilla osoitteessa boardgame.niitlahti.fi');
});

test('layout order on the page is label, QR, code, instructions, address', () => {
    const L = Invite.layout({ code: 'ABCDEFGH', url: URL, modules: 37 });
    const y = Object.fromEntries(L.texts.map(t => [t.key, t.y]));
    assert.ok(y.label < L.qr.y && L.qr.y + L.qr.size < y.code && y.code < y.line1 && y.line1 < y.line2 && y.line2 < y.address);
});

test('the top line names the host of the invite link, never a hardcoded address', () => {
    const L = Invite.layout({ code: 'ABCDEFGH', url: 'http://localhost:8080/login.html?referralCode=ABCDEFGH', modules: 37 });
    assert.strictEqual(L.texts.find(t => t.key === 'label').text, 'Rekisteröidy QR-koodilla osoitteessa localhost:8080');
    assert.ok(!L.texts.some(t => /turnaukseen|niitlahti/i.test(t.text)), 'no hardcoded wording or host');
});

test('fileName, address and host helpers', () => {
    assert.strictEqual(Invite.fileName('K7PM3RQX'), 'kutsu-K7PM3RQX.pdf');
    assert.strictEqual(Invite.addressOf('http://localhost:8080/login.html?referralCode=AB'), 'localhost:8080/login.html');
    assert.strictEqual(Invite.hostOf('https://boardgame.niitlahti.fi/login.html?referralCode=AB'), 'boardgame.niitlahti.fi');
});

test('home.html loads jsPDF, the QR encoder and the invite module', () => {
    const html = fs.readFileSync(path.join(ROOT, 'full/home.html'), 'utf8');
    for (const f of ['shared/vendor/jspdf.umd.min.js', 'shared/vendor/qrcode-generator.js', 'shared/scripts/referral-invite-pdf.js']) {
        assert.ok(new RegExp(`<script[^>]*src="\.\./${f.replace(/\./g, '\.')}"`).test(html), `${f} script tag`);
    }
    assert.ok(html.includes('window.downloadReferralPdf'), 'handler defined');
    const wired = html.split("downloadReferralPdf(event, '${c.code}')").length - 1;
    assert.strictEqual(wired, 2, 'button wired on the open shared-link card and on the available-code card');
});
