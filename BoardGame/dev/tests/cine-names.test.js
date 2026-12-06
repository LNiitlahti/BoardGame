const test = require('node:test');
const assert = require('node:assert');
const CineNames = require('../../full/scripts/cinematic/cine-names.js');

test('single window reproduces the old live behaviour', () => {
    const ev = CineNames.schedule({
        windows: [{ startMs: 1000, endMs: 10000 }],
        intervalMs: 4000, title: 'Sota Jatkuu', names: ['A', 'B'],
        vocalBeats: [500, 1000, 7000, 10000, 12000]
    });
    assert.deepStrictEqual(ev, [
        { at: 1000, type: 'text', text: 'Sota Jatkuu', color: '' },
        { at: 1000, type: 'flicker' },
        { at: 5000, type: 'text', text: 'A', color: '' },
        { at: 7000, type: 'flicker' },
        { at: 9000, type: 'text', text: 'B', color: '' },
        { at: 10000, type: 'flicker' },
        { at: 10000, type: 'clear' }
    ]);
});

test('two windows: the cycle continues across windows; beats outside windows ignored', () => {
    const ev = CineNames.schedule({
        windows: [{ startMs: 0, endMs: 5000 }, { startMs: 20000, endMs: 22000 }],
        intervalMs: 4000, title: 'T', names: ['A', 'B'],
        vocalBeats: [15000, 21000]
    });
    assert.deepStrictEqual(ev.filter(e => e.type === 'text').map(e => [e.at, e.text]),
        [[0, 'T'], [4000, 'A'], [20000, 'B']]);
    assert.deepStrictEqual(ev.filter(e => e.type === 'flicker').map(e => e.at), [21000]);
    assert.deepStrictEqual(ev.filter(e => e.type === 'clear').map(e => e.at), [5000, 22000]);
});

test('no names -> title only; empty windows -> no events', () => {
    const ev = CineNames.schedule({
        windows: [{ startMs: 0, endMs: 9000 }], intervalMs: 4000, title: 'T', names: [], vocalBeats: []
    });
    assert.deepStrictEqual(ev.filter(e => e.type === 'text').map(e => e.text), ['T', 'T', 'T']);
    assert.deepStrictEqual(CineNames.schedule({ windows: [], intervalMs: 4000, title: 'T', names: [], vocalBeats: [1] }), []);
});

test('namesFromGameState flattens team players with their team colour and drops empties', () => {
    assert.deepStrictEqual(CineNames.namesFromGameState({
        teams: [{ color: '#ff8800', players: [{ name: 'Wustra' }, { name: '' }] }, { color: 'red', players: [{ name: 'Touch' }] }, {}]
    }), [{ text: 'Wustra', color: '#ff8800' }, { text: 'Touch', color: '' }]);
    assert.deepStrictEqual(CineNames.namesFromGameState(null), []);
});

test('a name event carries its colour into setText; the title stays white', () => {
    const ev = CineNames.schedule({
        windows: [{ startMs: 0, endMs: 8000 }], intervalMs: 4000, title: 'T',
        names: [{ text: 'Wustra', color: '#ff8800' }], vocalBeats: []
    });
    assert.deepStrictEqual(ev.filter(e => e.type === 'text').map(e => [e.text, e.color]), [['T', ''], ['Wustra', '#ff8800']]);
    const calls = [];
    const text = { setText: (s, c) => calls.push(['set', s, c]), triggerFlicker: () => {} };
    ev.filter(e => e.type === 'text').forEach(e => CineNames.apply(text, e, () => 1));
    assert.deepStrictEqual(calls, [['set', 'T', ''], ['set', 'Wustra', '#ff8800']]);
});

test('apply dispatches to the text object', () => {
    const calls = [];
    const text = { setText: (s, c) => calls.push(['set', s, c]), triggerFlicker: f => calls.push(['flicker', f]) };
    CineNames.apply(text, { at: 0, type: 'text', text: 'X' }, () => 1.5);
    CineNames.apply(text, { at: 0, type: 'flicker' }, () => 1.5);
    CineNames.apply(text, { at: 0, type: 'clear' }, () => 1.5);
    assert.deepStrictEqual(calls, [['set', 'X', ''], ['flicker', 1.5], ['set', '', '']]);
});
