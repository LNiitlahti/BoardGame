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
