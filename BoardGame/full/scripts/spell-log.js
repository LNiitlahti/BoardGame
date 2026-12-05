/**
 * SpellLog — pure helpers for admin.html's manual Spell Log bar
 * (admin-improved-adapter.js: _renderSpellLogBar / addSpellLogEntry /
 * removeSpellLogEntry).
 *
 * The bar logs a physical spell card the moment the admin adds it: one
 * spell_used_manual actionLog entry with the card id, target, hex and
 * points change, plus (when the card moved points) one points_changed
 * entry through PointsLedger. Removing a line marks both entries undone
 * and reverses the points. The window's list in gameState.spellWindowLog
 * is only a display list; phase-manager clears it when the window closes
 * and writes nothing.
 *
 * Plain script (window.SpellLog) and CommonJS for the unit tests.
 */
(function () {
    'use strict';

    const OTHER = '__other__';

    const DECK_LABELS = {
        sarja1: 'Series 1', sarja2: 'Series 2', sarja3: 'Series 3',
        sarja4: 'Series 4', sarja5: 'Series 5', sarja6: 'Series 6',
        named: 'Named cards'
    };

    function deckLabel(deck) {
        return DECK_LABELS[deck] || (deck ? String(deck) : 'Cards');
    }

    /**
     * Card picker groups: one per deck in data/spells.json order, cards
     * sorted by cardNumber, plus the Other group with one free-text option.
     * @returns {Array<{label: string, options: Array<{value: string, label: string}>}>}
     */
    function cardOptions(defs) {
        const groups = [];
        const byDeck = new Map();
        (defs || []).forEach(def => {
            const key = def.deck || 'cards';
            if (!byDeck.has(key)) {
                const g = { label: deckLabel(key), options: [], _cards: [] };
                byDeck.set(key, g);
                groups.push(g);
            }
            byDeck.get(key)._cards.push(def);
        });
        groups.forEach(g => {
            g._cards.sort((a, b) => (Number(a.cardNumber) || 0) - (Number(b.cardNumber) || 0));
            g.options = g._cards.map(def => ({
                value: def.id,
                label: def.nameEn && def.nameEn !== def.name ? `${def.name} (${def.nameEn})` : def.name || def.id
            }));
            delete g._cards;
        });
        groups.push({ label: 'Other', options: [{ value: OTHER, label: 'Other (type the name)' }] });
        return groups;
    }

    /** HTML for a <select>: optgroups from cardOptions(). `esc` escapes text. */
    function cardOptionsHtml(defs, esc) {
        const e = typeof esc === 'function' ? esc : (s => String(s));
        return cardOptions(defs).map(g =>
            `<optgroup label="${e(g.label)}">` +
            g.options.map(o => `<option value="${e(o.value)}">${e(o.label)}</option>`).join('') +
            '</optgroup>'
        ).join('');
    }

    /**
     * One list entry and its spell_used_manual payload.
     * @param {Object} a
     * @param {Object}  a.team        casting team {id, name}
     * @param {string}  a.cardId      spells.json id, or OTHER
     * @param {Array}   [a.defs]      spells.json cards
     * @param {string}  [a.otherName] free text when cardId === OTHER
     * @param {Object}  [a.targetTeam]
     * @param {string}  [a.hexCoord]   internal id of the hex picked on the board
     * @param {string}  [a.hexLabel]   what the admin saw when confirming it ("Side Heart hex held by Azure Hawks")
     * @param {number}  [a.pointsDelta]
     * @param {Object}  [a.phase]     gameState.currentPhase
     * @param {Date}    [a.now]
     * @param {string}  [a.id]
     */
    function buildEntry({ team, cardId, defs = [], otherName = '', targetTeam = null, hexCoord = '', hexLabel = '', pointsDelta = 0, phase = null, now = new Date(), id } = {}) {
        if (!team) throw new Error('SpellLog.buildEntry: team required');
        const def = cardId && cardId !== OTHER ? (defs || []).find(d => d.id === cardId) : null;
        if (!def && cardId !== OTHER) throw new Error('SpellLog.buildEntry: unknown card ' + cardId);
        const spellName = def ? (def.name || def.id) : String(otherName || '').trim();
        if (!spellName) throw new Error('SpellLog.buildEntry: a name is required for Other');
        const entry = {
            id: id || `sl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            teamId: String(team.id),
            teamName: team.name || `Team ${team.id}`,
            spellId: def ? def.id : OTHER,
            spellName,
            spellNameEn: def ? (def.nameEn || null) : null,
            deck: def ? (def.deck || null) : null,
            targetTeamId: targetTeam ? String(targetTeam.id) : null,
            targetTeamName: targetTeam ? (targetTeam.name || `Team ${targetTeam.id}`) : null,
            hexCoord: String(hexCoord || '').trim() || null,
            hexLabel: String(hexLabel || '').trim() || null,
            pointsDelta: Math.trunc(Number(pointsDelta) || 0),
            actionLogId: null,
            pointsLogId: null,
            addedAt: now.toISOString()
        };
        const payload = {
            teamId: entry.teamId,
            teamName: entry.teamName,
            spellId: entry.spellId,
            spellName: entry.spellName,
            spellNameEn: entry.spellNameEn,
            deck: entry.deck,
            targetTeamId: entry.targetTeamId,
            targetTeamName: entry.targetTeamName,
            hexCoord: entry.hexCoord,
            hexLabel: entry.hexLabel,
            pointsDelta: entry.pointsDelta,
            spellLogId: entry.id,
            phase: phase ? (phase.name || null) : null,
            roundNumber: phase ? (phase.roundNumber ?? null) : null
        };
        return { entry, payload };
    }

    /** One line for the bar: team, card, and whatever extras were given. */
    function describeEntry(entry) {
        const extras = [];
        if (entry.targetTeamName) extras.push(`on ${entry.targetTeamName}`);
        if (entry.hexCoord) extras.push(`at ${entry.hexLabel || entry.hexCoord}`);
        const d = Number(entry.pointsDelta) || 0;
        if (d) {
            const to = entry.pointsTeamName && entry.pointsTeamName !== entry.teamName ? ` to ${entry.pointsTeamName}` : '';
            extras.push(`${d > 0 ? '+' : ''}${d} points${to}`);
        }
        return `${entry.teamName} — ${entry.spellName}${extras.length ? ' · ' + extras.join(', ') : ''}`;
    }

    const api = { OTHER, cardOptions, cardOptionsHtml, buildEntry, describeEntry, deckLabel };
    if (typeof window !== 'undefined') window.SpellLog = api;
    if (typeof globalThis !== 'undefined') globalThis.SpellLog = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
