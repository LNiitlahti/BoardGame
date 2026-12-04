// Printable referral invite: the vendored QR encoder, the fonts and the pure page layout.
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

test('the vendored fonts are real TrueType files with their OFL licences beside them', () => {
    const fonts = require(path.join(ROOT, 'shared/vendor/invite-fonts.js'));
    for (const name of ['RussoOne-Regular.ttf', 'Quantico-Regular.ttf', 'Quantico-Bold.ttf']) {
        const bytes = Buffer.from(fonts[name], 'base64');
        assert.ok(bytes.length > 10000, `${name} size ${bytes.length}`);
        assert.strictEqual(bytes.readUInt32BE(0), 0x00010000, `${name} TrueType magic`);
    }
    for (const lic of ['OFL-RussoOne.txt', 'OFL-Quantico.txt']) {
        assert.ok(fs.readFileSync(path.join(ROOT, 'shared/vendor', lic), 'utf8').includes('SIL Open Font License'), lic);
    }
});

const Invite = require(path.join(ROOT, 'shared/scripts/referral-invite-pdf.js'));

/** True when (px,py) lies inside the flat-top hexagon of circumradius R centred at (cx,cy). */
function insideFlatHex(px, py, cx, cy, R) {
    const dx = Math.abs(px - cx), dy = Math.abs(py - cy);
    return dy <= (Math.sqrt(3) / 2) * R && dx <= R - dy / Math.sqrt(3);
}

test('layout: logo, framed QR and texts are centred and stacked inside A4 margins', () => {
    const L = Invite.layout({ code: 'K7PM3RQX', url: URL, modules: 37 });
    assert.deepStrictEqual(L.page, { w: 210, h: 297 });
    const inside = (y) => y >= 10 && y <= 287;

    // Logo: 8 hexes in 4 rows of 1-2-3-2, red / yellow / green / blue, centred on the page.
    assert.strictEqual(L.logo.hexes.length, 8);
    const rows = [...new Set(L.logo.hexes.map(h => h.y))];
    assert.strictEqual(rows.length, 4);
    assert.deepStrictEqual(rows.map(y => L.logo.hexes.filter(h => h.y === y).length), [1, 2, 3, 2]);
    assert.deepStrictEqual(rows.map(y => L.logo.hexes.find(h => h.y === y).color), [Invite.COLOR.red, Invite.COLOR.yellow, Invite.COLOR.green, Invite.COLOR.blue]);
    const xs = L.logo.hexes.map(h => h.x);
    assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 105) < 1e-9, 'logo centred');
    assert.ok(inside(L.logo.top) && L.logo.bottom < L.frame.top, 'logo sits above the frame');
    for (const h of L.logo.hexes) assert.strictEqual(h.points.length, 6);

    // Frame: a flat-top hexagon, gold band between dark lines, fully on the page.
    assert.strictEqual(L.frame.cx, 105);
    assert.ok(L.frame.cx - L.frame.R >= 10 && L.frame.cx + L.frame.R <= 200, 'frame within side margins');
    assert.ok(inside(L.frame.top) && inside(L.frame.bottom));
    assert.deepStrictEqual(L.frame.rings.map(r => r.color), [Invite.COLOR.dark, Invite.COLOR.gold, Invite.COLOR.dark]);
    assert.strictEqual(L.frame.points(L.frame.R).length, 6);

    // QR: centred in the frame, its four corners inside the innermost ring with room to spare.
    assert.strictEqual(L.qr.modules, 37);
    assert.ok(Math.abs(L.qr.x + L.qr.size / 2 - 105) < 1e-9 && Math.abs(L.qr.y + L.qr.size / 2 - L.frame.cy) < 1e-9, 'QR centred in frame');
    assert.ok(L.qr.size >= 90 && L.qr.size <= 120);
    assert.ok(L.qr.cell > 0 && Math.abs(L.qr.cell * (37 + 2 * L.qr.quiet) - L.qr.size) < 1e-9);
    const innerR = Math.min(...L.frame.rings.map(r => r.r)) - 3;
    for (const [px, py] of [[L.qr.x, L.qr.y], [L.qr.x + L.qr.size, L.qr.y], [L.qr.x, L.qr.y + L.qr.size], [L.qr.x + L.qr.size, L.qr.y + L.qr.size]]) {
        assert.ok(insideFlatHex(px, py, L.frame.cx, L.frame.cy, innerR), `QR corner ${px},${py} clear of the frame`);
    }

    // Texts: below the frame, in order, centred, in the brand fonts.
    assert.deepStrictEqual(L.texts.map(t => t.key), ['code', 'line1', 'line2', 'address']);
    for (const t of L.texts) { assert.ok(inside(t.y), `${t.key} y=${t.y}`); assert.strictEqual(t.x, 105); assert.strictEqual(t.align, 'center'); }
    const y = Object.fromEntries(L.texts.map(t => [t.key, t.y]));
    assert.ok(L.frame.bottom < y.code && y.code < y.line1 && y.line1 < y.line2 && y.line2 < y.address);
    assert.strictEqual(L.texts.find(t => t.key === 'code').text, 'K7PM3RQX');
    assert.strictEqual(L.texts.find(t => t.key === 'code').font, 'RussoOne');
    assert.ok(L.texts.filter(t => t.key !== 'code').every(t => t.font === 'Quantico'));
    assert.strictEqual(L.texts.find(t => t.key === 'address').text, 'boardgame.niitlahti.fi/login.html');
    assert.ok(!L.texts.some(t => /turnaukseen|niitlahti/i.test(t.text) && t.key !== 'address'), 'no hardcoded wording or host');
});

test('fileName, address and hexagon helpers', () => {
    assert.strictEqual(Invite.fileName('K7PM3RQX'), 'kutsu-K7PM3RQX.pdf');
    assert.strictEqual(Invite.addressOf('http://localhost:8080/login.html?referralCode=AB'), 'localhost:8080/login.html');
    const flat = Invite.hexagon(0, 0, 10, false);
    assert.ok(Math.abs(flat[0][0] - 10) < 1e-9 && Math.abs(flat[0][1]) < 1e-9, 'flat-top hex starts at the right vertex');
    const pointy = Invite.hexagon(0, 0, 10, true);
    assert.ok(pointy.every(([, py]) => Math.abs(Math.abs(py) - 5) < 1e-9 || Math.abs(Math.abs(py) - 10) < 1e-9), 'pointy-top hex has a top vertex');
});

test('home.html loads jsPDF, the QR encoder and the invite module, fonts only on demand', () => {
    const html = fs.readFileSync(path.join(ROOT, 'full/home.html'), 'utf8');
    for (const f of ['shared/vendor/jspdf.umd.min.js', 'shared/vendor/qrcode-generator.js', 'shared/scripts/referral-invite-pdf.js']) {
        assert.ok(new RegExp(`<script[^>]*src="\\.\\./${f.replace(/\./g, '\\.')}"`).test(html), `${f} script tag`);
    }
    assert.ok(!/<script[^>]*invite-fonts.js/.test(html), 'the 100 KB font file is not on the page load path');
    assert.ok(html.includes('window.downloadReferralPdf'), 'handler defined');
    const wired = html.split("downloadReferralPdf(event, '${c.code}')").length - 1;
    assert.strictEqual(wired, 2, 'button wired on the open shared-link card and on the available-code card');
});
