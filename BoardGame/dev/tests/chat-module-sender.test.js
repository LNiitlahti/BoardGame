const test = require('node:test');
const assert = require('node:assert');

global.window = global.window || {};
global.document = global.document || { createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, querySelector: () => null }) };
const { ChatModule } = require('../../shared/scripts/chat-module.js');

test('senderName uses the resolver, then displayName, then the local part of the e-mail', () => {
    const withResolver = new ChatModule({ tournamentId: 't', resolveSenderName: () => 'Pelaaja02' });
    withResolver.currentUser = { uid: 'u1', displayName: null, email: 'player02@e2e.test' };
    assert.strictEqual(withResolver._senderName(), 'Pelaaja02');

    const noResolver = new ChatModule({ tournamentId: 't' });
    noResolver.currentUser = { uid: 'u1', displayName: 'Lassi', email: 'x@y.z' };
    assert.strictEqual(noResolver._senderName(), 'Lassi');

    noResolver.currentUser = { uid: 'u1', displayName: '', email: 'player02@e2e.test' };
    assert.strictEqual(noResolver._senderName(), 'player02');

    noResolver.currentUser = { uid: 'u1' };
    assert.strictEqual(noResolver._senderName(), 'Player');
});
