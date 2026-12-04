// BoardGame/shared/scripts/referral-invite-pdf.js
// Printable A4 invite for one referral code: a vector QR of the registration
// link, the code in big letters, Finnish instructions. Black on white so a
// mono laser prints it well. layout() is pure (unit-tested); build()/download()
// need window.jspdf (shared/vendor/jspdf.umd.min.js) and window.qrcode
// (shared/vendor/qrcode-generator.js). Dual export: window.ReferralInvitePdf
// in the page, module.exports in node.
(function (root) {
    'use strict';

    const PAGE = { w: 210, h: 297 };   // A4 portrait, mm
    const QR_SIZE = 110;               // mm, quiet zone included
    const QUIET = 4;                   // modules of white around the symbol (QR spec minimum)
    const FALLBACK_TITLE = 'Sota Vuoresta';

    function fileName(code) { return `kutsu-${code}.pdf`; }

    /** "https://host/login.html?referralCode=X" -> "host/login.html" (what a person types). */
    function addressOf(url) {
        const m = /^[a-z]+:\/\/([^/?#]+)([^?#]*)/i.exec(String(url));
        return m ? m[1] + m[2] : String(url);
    }

    /**
     * Page layout in mm. Every text is centred on the page's middle line.
     * @param {{code:string, url:string, title?:string, modules:number}} o
     */
    function layout(o) {
        const title = (o.title && String(o.title).trim()) || FALLBACK_TITLE;
        const cell = QR_SIZE / (o.modules + 2 * QUIET);
        const qr = { x: (PAGE.w - QR_SIZE) / 2, y: 72, size: QR_SIZE, modules: o.modules, quiet: QUIET, cell };
        const cx = PAGE.w / 2;
        const texts = [
            { key: 'label', text: 'KUTSU TURNAUKSEEN', x: cx, y: 40, font: 'helvetica', style: 'normal', size: 11, charSpace: 2, align: 'center' },
            { key: 'title', text: title, x: cx, y: 56, font: 'times', style: 'bold', size: 30, charSpace: 0, align: 'center', maxWidth: 180 },
            { key: 'code', text: o.code, x: cx, y: qr.y + qr.size + 24, font: 'courier', style: 'bold', size: 32, charSpace: 3, align: 'center' },
            { key: 'line1', text: 'Skannaa koodi puhelimella ja rekisteröidy.', x: cx, y: qr.y + qr.size + 44, font: 'helvetica', style: 'normal', size: 12, charSpace: 0, align: 'center' },
            { key: 'line2', text: 'Tai avaa osoite ja kirjoita koodi:', x: cx, y: qr.y + qr.size + 51, font: 'helvetica', style: 'normal', size: 12, charSpace: 0, align: 'center' },
            { key: 'address', text: addressOf(o.url), x: cx, y: qr.y + qr.size + 62, font: 'helvetica', style: 'bold', size: 13, charSpace: 0, align: 'center' }
        ];
        return { page: { ...PAGE }, qr, texts };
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

    /** Builds the jsPDF document (needs window.jspdf). */
    function build(o) {
        const jspdf = root && root.jspdf;
        if (!jspdf || !jspdf.jsPDF) throw new Error('jsPDF not loaded (shared/vendor/jspdf.umd.min.js)');
        const qr = encode(o.url);
        const L = layout({ ...o, modules: qr.getModuleCount() });
        const doc = new jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
        doc.setTextColor(0, 0, 0);
        doc.setFillColor(0, 0, 0);
        for (const t of L.texts) {
            doc.setFont(t.font, t.style);
            let size = t.size;
            if (t.maxWidth) {               // shrink a long title until it fits
                doc.setFontSize(size);
                while (size > 14 && doc.getTextWidth(t.text) > t.maxWidth) { size -= 1; doc.setFontSize(size); }
            }
            doc.setFontSize(size);
            if (t.charSpace > 0) {
                // jsPDF centres on the unspaced width: centre letter-spaced text by hand.
                const w = doc.getTextWidth(t.text) + t.charSpace * (t.text.length - 1);
                doc.text(t.text, t.x - w / 2, t.y, { charSpace: t.charSpace });
            } else {
                doc.text(t.text, t.x, t.y, { align: t.align });
            }
        }
        // The whole symbol is ONE filled path (one subpath per horizontal run of
        // dark modules). Separate rectangles leave anti-aliased hairlines where
        // they touch; a single nonzero fill renders touching subpaths seamlessly.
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
        return doc;
    }

    /** Builds and saves kutsu-<CODE>.pdf. */
    function download(o) {
        build(o).save(fileName(o.code));
    }

    const ReferralInvitePdf = { PAGE, QR_SIZE, FALLBACK_TITLE, fileName, addressOf, layout, encode, build, download };
    if (typeof module !== 'undefined' && module.exports) module.exports = ReferralInvitePdf;
    if (root) root.ReferralInvitePdf = ReferralInvitePdf;
})(typeof window !== 'undefined' ? window : null);
