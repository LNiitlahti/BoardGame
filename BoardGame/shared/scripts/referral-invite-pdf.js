// BoardGame/shared/scripts/referral-invite-pdf.js
// Printable A4 invite for one referral code, in the app's look: the hex-cluster
// logo, the registration-link QR inside a gold hex frame, the code in Russo One,
// Finnish instructions in Quantico. Colour where it helps, but every mark also
// reads on a black-and-white printer (dark outlines, black QR and text).
// layout() is pure (unit-tested); build()/download() need window.jspdf
// (shared/vendor/jspdf.umd.min.js), window.qrcode (shared/vendor/qrcode-generator.js)
// and the fonts (shared/vendor/invite-fonts.js, loaded on demand by download()).
// Dual export: window.ReferralInvitePdf in the page, module.exports in node.
(function (root) {
    'use strict';

    const PAGE = { w: 210, h: 297 };   // A4 portrait, mm
    const QR_SIZE = 100;               // mm, quiet zone included
    const QUIET = 4;                   // modules of white around the symbol (QR spec minimum)
    const SQRT3 = Math.sqrt(3);

    // App palette (shared/styles): outlines and text in brand-dark, logo in the
    // four board colours, frame in accent-gold.
    const COLOR = {
        dark: [34, 36, 29],       // #22241d
        gold: [200, 179, 126],    // #c8b37e
        red: [222, 57, 44],       // #de392c
        yellow: [247, 186, 50],   // #f7ba32
        green: [46, 145, 88],     // #2e9158
        blue: [34, 120, 163]      // #2278a3
    };

    const FONT_FILES = {
        'RussoOne-Regular.ttf': ['RussoOne', 'normal'],
        'Quantico-Regular.ttf': ['Quantico', 'normal'],
        'Quantico-Bold.ttf': ['Quantico', 'bold']
    };
    const FONTS_SRC = (function () {
        const self = typeof document !== 'undefined' && document.currentScript && document.currentScript.src;
        return self ? self.replace(/scripts\/referral-invite-pdf\.js(\?.*)?$/, 'vendor/invite-fonts.js') : '../shared/vendor/invite-fonts.js';
    })();

    function fileName(code) { return `kutsu-${code}.pdf`; }

    /** "https://host/login.html?referralCode=X" -> "host/login.html" (what a person types). */
    function addressOf(url) {
        const m = /^[a-z]+:\/\/([^/?#]+)([^?#]*)/i.exec(String(url));
        return m ? m[1] + m[2] : String(url);
    }

    /** Vertices of a regular hexagon: pointy-top when pointy, else flat-top. */
    function hexagon(cx, cy, r, pointy) {
        const pts = [];
        for (let i = 0; i < 6; i++) {
            const a = (Math.PI / 3) * i + (pointy ? Math.PI / 6 : 0);
            pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
        return pts;
    }

    /**
     * Page layout in mm. Everything is centred on the page's middle line.
     * @param {{code:string, url:string, modules:number}} o
     */
    function layout(o) {
        const cx = PAGE.w / 2;

        // Logo: the app icon's 1-2-3-2 stack of pointy-top hexes, red / yellow / green / blue.
        const r = 6.5;                       // hex circumradius, mm
        const w = SQRT3 * r;                 // pointy-top hex width
        const logoTop = 20;
        const rows = [[COLOR.red, [0]], [COLOR.yellow, [-0.5, 0.5]], [COLOR.green, [-1, 0, 1]], [COLOR.blue, [-0.5, 0.5]]];
        const hexes = [];
        rows.forEach(([color, cols], row) => {
            const y = logoTop + r + row * 1.5 * r;
            for (const c of cols) hexes.push({ x: cx + c * w, y, r: r * 0.93, color, points: hexagon(cx + c * w, y, r * 0.93, true) });
        });
        const logo = { cx, top: logoTop, bottom: logoTop + 2 * r + 3 * 1.5 * r, width: 3 * w, stroke: 0.9, hexes };

        // Frame: a flat-top hexagon around the QR square. A square of side s fits a
        // flat-top hexagon of circumradius R when s <= 2*sqrt(3)/(1+sqrt(3)) * R.
        const R = 84;
        const frameCy = logo.bottom + 13 + (SQRT3 / 2) * R;
        const frame = {
            cx, cy: frameCy, R,
            top: frameCy - (SQRT3 / 2) * R, bottom: frameCy + (SQRT3 / 2) * R,
            rings: [
                { r: R + 1.3, width: 0.4, color: COLOR.dark },
                { r: R, width: 1.6, color: COLOR.gold },
                { r: R - 1.3, width: 0.4, color: COLOR.dark }
            ],
            points: (rr) => hexagon(cx, frameCy, rr, false)
        };

        const cell = QR_SIZE / (o.modules + 2 * QUIET);
        const qr = { x: cx - QR_SIZE / 2, y: frameCy - QR_SIZE / 2, size: QR_SIZE, modules: o.modules, quiet: QUIET, cell };

        const y0 = frame.bottom;
        const texts = [
            { key: 'code', text: o.code, x: cx, y: y0 + 17, font: 'RussoOne', style: 'normal', size: 30, charSpace: 2, align: 'center' },
            { key: 'line1', text: 'Skannaa koodi puhelimella ja rekisteröidy.', x: cx, y: y0 + 32, font: 'Quantico', style: 'normal', size: 12, charSpace: 0, align: 'center' },
            { key: 'line2', text: 'Tai avaa osoite ja kirjoita koodi:', x: cx, y: y0 + 39, font: 'Quantico', style: 'normal', size: 12, charSpace: 0, align: 'center' },
            { key: 'address', text: addressOf(o.url), x: cx, y: y0 + 50, font: 'Quantico', style: 'bold', size: 13, charSpace: 0, align: 'center' }
        ];
        return { page: { ...PAGE }, logo, frame, qr, texts };
    }

    /** Encodes the link (error correction M) and returns the module grid reader. */
    function encode(url) {
        const q = (root && root.qrcode) || (typeof require === 'function' ? require('../vendor/qrcode-generator.js') : null);
        if (!q) throw new Error('QR encoder not loaded (shared/vendor/qrcode-generator.js)');
        const qr = q(0, 'M');
        qr.addData(String(url));
        qr.make();
        return qr;
    }

    /** The base64 TTFs, from the page (window.InviteFonts) or node. */
    function fontsNow() {
        return (root && root.InviteFonts) || (typeof require === 'function' ? require('../vendor/invite-fonts.js') : null);
    }

    /** Resolves with the fonts, injecting shared/vendor/invite-fonts.js on first use in the page. */
    function ensureFonts() {
        const have = fontsNow();
        if (have) return Promise.resolve(have);
        return new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = FONTS_SRC;
            s.onload = () => root.InviteFonts ? resolve(root.InviteFonts) : reject(new Error('Fonts script loaded but window.InviteFonts is missing'));
            s.onerror = () => reject(new Error('Could not load ' + FONTS_SRC));
            document.head.appendChild(s);
        });
    }

    function pathOps(points) {
        return points.map((p, i) => ({ op: i ? 'l' : 'm', c: p })).concat([{ op: 'h' }]);
    }

    /** Builds the jsPDF document (needs window.jspdf and the fonts already loaded). */
    function build(o) {
        const jspdf = root && root.jspdf;
        if (!jspdf || !jspdf.jsPDF) throw new Error('jsPDF not loaded (shared/vendor/jspdf.umd.min.js)');
        const fonts = fontsNow();
        if (!fonts) throw new Error('Invite fonts not loaded (shared/vendor/invite-fonts.js)');
        const qr = encode(o.url);
        const L = layout({ ...o, modules: qr.getModuleCount() });
        const doc = new jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
        for (const [file, [family, style]] of Object.entries(FONT_FILES)) {
            doc.addFileToVFS(file, fonts[file]);
            doc.addFont(file, family, style);
        }

        // Logo: filled hexes with the dark outline, like the app icon.
        doc.setLineJoin('round');
        doc.setDrawColor(...COLOR.dark);
        doc.setLineWidth(L.logo.stroke);
        for (const h of L.logo.hexes) {
            doc.setFillColor(...h.color);
            doc.path(pathOps(h.points)).fillStroke();
        }

        // Frame: gold band between two thin dark lines.
        for (const ring of L.frame.rings) {
            doc.setDrawColor(...ring.color);
            doc.setLineWidth(ring.width);
            doc.path(pathOps(L.frame.points(ring.r))).stroke();
        }

        // QR: the whole symbol is ONE filled path (one subpath per horizontal run of
        // dark modules). Separate rectangles leave anti-aliased hairlines where they
        // touch; a single nonzero fill renders touching subpaths seamlessly.
        doc.setFillColor(0, 0, 0);
        const { x, y, cell, quiet, modules } = L.qr;
        const ops = [];
        for (let r = 0; r < modules; r++) {
            let c = 0;
            while (c < modules) {
                if (!qr.isDark(r, c)) { c++; continue; }
                let end = c;
                while (end < modules && qr.isDark(r, end)) end++;
                const x0 = x + (c + quiet) * cell, x1 = x + (end + quiet) * cell;
                const y0 = y + (r + quiet) * cell, y1 = y0 + cell;
                ops.push({ op: 'm', c: [x0, y0] }, { op: 'l', c: [x1, y0] }, { op: 'l', c: [x1, y1] }, { op: 'l', c: [x0, y1] }, { op: 'h' });
                c = end;
            }
        }
        doc.path(ops).fill();

        doc.setTextColor(...COLOR.dark);
        for (const t of L.texts) {
            doc.setFont(t.font, t.style);
            doc.setFontSize(t.size);
            if (t.charSpace > 0) {
                // jsPDF centres on the unspaced width: centre letter-spaced text by hand.
                const w = doc.getTextWidth(t.text) + t.charSpace * (t.text.length - 1);
                doc.text(t.text, t.x - w / 2, t.y, { charSpace: t.charSpace });
            } else {
                doc.text(t.text, t.x, t.y, { align: t.align });
            }
        }
        return doc;
    }

    /** Loads the fonts if needed, then saves kutsu-<CODE>.pdf. Resolves when the download starts. */
    function download(o) {
        return ensureFonts().then(() => build(o).save(fileName(o.code)));
    }

    const ReferralInvitePdf = { PAGE, QR_SIZE, COLOR, fileName, addressOf, hexagon, layout, encode, ensureFonts, build, download };
    if (typeof module !== 'undefined' && module.exports) module.exports = ReferralInvitePdf;
    if (root) root.ReferralInvitePdf = ReferralInvitePdf;
})(typeof window !== 'undefined' ? window : null);
