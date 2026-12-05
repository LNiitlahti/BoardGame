/**
 * Coverage for admin.js's status line helpers: showActionsStatus (several
 * action buttons, stays 8 s) and showActionStatus (one button, the older
 * API match-dialog.js's queue-next toast uses). See
 * research/round2/PLAN.md item 1.
 *
 * Same Node loading pattern as admin-atomic-array-writes.test.js: a fake
 * document, admin.js required as a plain script, functions read back off
 * the test-only exports at the bottom of admin.js.
 */
const test = require('node:test');
const assert = require('node:assert');

function fakeElement(tag) {
    const classes = new Set();
    let text = '';
    const el = {
        tagName: (tag || 'div').toUpperCase(),
        innerHTML: '', style: {}, disabled: false, children: [],
        onclick: null,
        // Like the DOM: assigning textContent drops every child node.
        get textContent() { return text; },
        set textContent(v) { text = String(v); el.children.length = 0; },
        // innerHTML likewise; the status line now sets HTML so team names can be coloured.
        get innerHTML() { return text; },
        set innerHTML(v) { text = String(v).replace(/<[^>]*>/g, ''); el.children.length = 0; },
        get className() { return [...classes].join(' '); },
        set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            toggle: (c) => classes.has(c) ? classes.delete(c) : classes.add(c),
            contains: (c) => classes.has(c)
        },
        addEventListener() {}, remove() {},
        appendChild(child) { el.children.push(child); return child; },
        querySelector: () => null, querySelectorAll: () => []
    };
    return el;
}

const statusEl = fakeElement('div');
global.window = global.window || {};
global.document = {
    getElementById: (id) => (id === 'statusMessage' ? statusEl : fakeElement()),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    createElement: (tag) => fakeElement(tag)
};
global.firebase = { firestore: { FieldValue: { arrayUnion: (v) => v, arrayRemove: (v) => v, serverTimestamp: () => null } } };
global.GAMES_CONFIG = require('../../shared/scripts/games-config.js');
require('../../shared/scripts/icon-svgs.js');
global.ICON_SVGS = global.window.ICON_SVGS;
global.iconSvg = global.window.iconSvg;
require('../../full/scripts/action-logger.js');
global.ActionLogger = global.window.ActionLogger;
require('../../full/scripts/admin.js');

const showActionsStatus = global.window.showActionsStatus;
const showActionStatus = global.window.showActionStatus;

function reset() {
    statusEl.textContent = '';
    statusEl.className = '';
    statusEl.children.length = 0;
}

test('showActionsStatus renders one button per action and marks the line has-actions', () => {
    reset();
    showActionsStatus('Result confirmed: Red win Match #3.', [
        { label: 'Undo', className: 'danger', onAction: () => {} },
        { label: 'Place hex', className: 'primary', onAction: () => {} }
    ]);
    assert.strictEqual(statusEl.children.length, 2);
    assert.deepStrictEqual(statusEl.children.map(b => b.textContent), ['Undo', 'Place hex']);
    assert.ok(statusEl.children[0].className.includes('status-action'));
    assert.ok(statusEl.children[0].className.includes('danger'));
    for (const cls of ['status-message', 'success', 'visible', 'has-actions']) {
        assert.ok(statusEl.classList.contains(cls), `missing class ${cls} in "${statusEl.className}"`);
    }
    assert.ok(statusEl.textContent.startsWith('Result confirmed: Red win Match #3.'));
});

test('clicking an action disables its button, hides the line and runs the handler once', async () => {
    reset();
    let calls = 0;
    showActionsStatus('m', [{ label: 'Undo', onAction: async () => { calls++; } }]);
    const btn = statusEl.children[0];
    await btn.onclick();
    assert.strictEqual(calls, 1);
    assert.strictEqual(btn.disabled, true);
    assert.strictEqual(statusEl.classList.contains('visible'), false);
});

test('showActionStatus keeps its one-button shape for match-dialog.js', () => {
    reset();
    showActionStatus('Queued', 'Undo', () => {});
    assert.strictEqual(statusEl.children.length, 1);
    assert.strictEqual(statusEl.children[0].textContent, 'Undo');
    assert.ok(statusEl.classList.contains('visible'));
});

test('showStatus after an actions toast clears the buttons', () => {
    reset();
    showActionsStatus('m', [{ label: 'A', onAction: () => {} }]);
    global.window.showStatus('plain', 'info');
    assert.strictEqual(statusEl.children.length, 0, 'a later plain status must not leave stale buttons');
    assert.strictEqual(statusEl.classList.contains('has-actions'), false);
});
