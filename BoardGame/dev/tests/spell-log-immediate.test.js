/**
 * The manual Spell Log logs each card the moment it is added
 * (full/scripts/spell-log.js helpers, used by admin-improved-adapter.js).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SpellLog = require('../../full/scripts/spell-log.js');
const DEFS = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/spells.json'), 'utf8')).spells;

test('cardOptions lists every card from data/spells.json grouped by deck, plus Other', () => {
    const groups = SpellLog.cardOptions(DEFS);
    const cards = groups.flatMap(g => g.options).filter(o => o.value !== SpellLog.OTHER);
    assert.strictEqual(cards.length, DEFS.length, 'one option per card');
    assert.strictEqual(new Set(cards.map(c => c.value)).size, DEFS.length, 'ids unique');
    assert.strictEqual(groups[groups.length - 1].label, 'Other');
    assert.deepStrictEqual(groups[groups.length - 1].options, [{ value: '__other__', label: 'Other (type the name)' }]);
    const decks = new Set(DEFS.map(d => d.deck));
    assert.strictEqual(groups.length, decks.size + 1, 'one group per deck + Other');
    // within a deck, by card number
    const s1 = groups.find(g => g.label === 'Series 1');
    const nums = s1.options.map(o => DEFS.find(d => d.id === o.value).cardNumber);
    assert.deepStrictEqual(nums, [...nums].sort((a, b) => a - b));
});

test('cardOptionsHtml escapes text through the given function and emits optgroups', () => {
    const html = SpellLog.cardOptionsHtml([{ id: 'x<y', name: 'A & B', nameEn: 'C', deck: 'named' }], s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'));
    assert.ok(html.startsWith('<optgroup label="Named cards">'));
    assert.ok(html.includes('<option value="x&lt;y">A &amp; B (C)</option>'));
    assert.ok(html.includes('<optgroup label="Other">'));
});

test('buildEntry from a card: entry and payload carry card, target, hex and points', () => {
    const def = DEFS.find(d => d.id === 'get-away');
    const { entry, payload } = SpellLog.buildEntry({
        team: { id: 1, name: 'Red' }, cardId: 'get-away', defs: DEFS,
        targetTeam: { id: 2, name: 'Blue' }, hexCoord: ' q1r0 ', pointsDelta: '2',
        phase: { name: 'spell_window_1', roundNumber: 3 }, now: new Date('2026-12-05T10:00:00Z'), id: 'sl_test'
    });
    assert.deepStrictEqual(entry, {
        id: 'sl_test', teamId: '1', teamName: 'Red',
        spellId: 'get-away', spellName: def.name, spellNameEn: def.nameEn, deck: def.deck,
        targetTeamId: '2', targetTeamName: 'Blue', hexCoord: 'q1r0', hexLabel: null, pointsDelta: 2,
        actionLogId: null, pointsLogId: null, addedAt: '2026-12-05T10:00:00.000Z'
    });
    assert.strictEqual(payload.spellId, 'get-away');
    assert.strictEqual(payload.spellName, def.name);
    assert.strictEqual(payload.targetTeamName, 'Blue');
    assert.strictEqual(payload.hexCoord, 'q1r0');
    assert.strictEqual(payload.pointsDelta, 2);
    assert.strictEqual(payload.phase, 'spell_window_1');
    assert.strictEqual(payload.roundNumber, 3);
    assert.strictEqual(payload.spellLogId, 'sl_test');
    assert.ok(!Object.values(payload).includes(undefined), 'no undefined in a Firestore payload');
    assert.ok(!Object.values(entry).includes(undefined), 'no undefined in a Firestore array element');
});

test('buildEntry with Other uses the typed name and null card fields', () => {
    const { entry, payload } = SpellLog.buildEntry({ team: { id: 3, name: 'Green' }, cardId: '__other__', otherName: '  House rule  ' });
    assert.strictEqual(entry.spellId, '__other__');
    assert.strictEqual(entry.spellName, 'House rule');
    assert.strictEqual(entry.deck, null);
    assert.strictEqual(entry.targetTeamId, null);
    assert.strictEqual(entry.hexCoord, null);
    assert.strictEqual(entry.pointsDelta, 0);
    assert.strictEqual(payload.roundNumber, null);
});

test('buildEntry refuses an unknown card and an empty Other name', () => {
    assert.throws(() => SpellLog.buildEntry({ team: { id: 1 }, cardId: 'nope', defs: DEFS }), /unknown card/);
    assert.throws(() => SpellLog.buildEntry({ team: { id: 1 }, cardId: '__other__', otherName: '   ' }), /name is required/);
    assert.throws(() => SpellLog.buildEntry({ cardId: '__other__', otherName: 'x' }), /team required/);
});

test('describeEntry shows team, card and only the extras that were given', () => {
    assert.strictEqual(SpellLog.describeEntry({ teamName: 'Red', spellName: 'Fireball' }), 'Red — Fireball');
    assert.strictEqual(
        SpellLog.describeEntry({ teamName: 'Red', spellName: 'Fireball', targetTeamName: 'Blue', hexCoord: 'q1r0', pointsDelta: -1 }),
        'Red — Fireball · on Blue, at q1r0, -1 points'
    );
    assert.strictEqual(SpellLog.describeEntry({ teamName: 'Red', spellName: 'Gift', pointsDelta: 2 }), 'Red — Gift · +2 points');
});

test('the hex is shown by its label, never by its coordinate, when a label was captured at pick time', () => {
    const { entry, payload } = SpellLog.buildEntry({
        team: { id: 1, name: 'Red' }, cardId: '__other__', otherName: 'Quake',
        hexCoord: 'q1r0', hexLabel: 'Side Heart hex held by Blue'
    });
    assert.strictEqual(entry.hexCoord, 'q1r0');
    assert.strictEqual(entry.hexLabel, 'Side Heart hex held by Blue');
    assert.strictEqual(payload.hexLabel, 'Side Heart hex held by Blue');
    assert.strictEqual(SpellLog.describeEntry(entry), 'Red — Quake · at Side Heart hex held by Blue');
    assert.strictEqual(SpellLog.buildEntry({ team: { id: 1, name: 'Red' }, cardId: '__other__', otherName: 'Quake' }).entry.hexLabel, null);
});
