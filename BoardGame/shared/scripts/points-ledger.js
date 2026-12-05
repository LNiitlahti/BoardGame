/**
 * PointsLedger — the one place a team's points change.
 *
 * `team.points` is the single source of truth for standings
 * (docs/architecture/scoring.md). Every write to it goes through
 * change(), which returns a ledger entry {teamId, teamName, delta, before,
 * after, reason, source, ref}; log() turns that entry into one
 * `points_changed` actionLog record (category 'points', previousState
 * {points: before}).
 *
 * Sources: match (win credit), income (heart income on leaving
 * scoring_hex), spell (spell engine or the manual spell log), correction
 * (manual +/- and set), undo (an undo changed points).
 *
 * `undoable: false` marks an entry that mirrors another, already undoable
 * log entry (a match win mirrors match_result_confirmed; income mirrors the
 * bulk points_awarded). The undo manager refuses to undo mirrors directly,
 * and replay skips them, so nothing is applied twice.
 *
 * Plain script for the browser (window.PointsLedger) and CommonJS for the
 * unit tests.
 */
(function () {
    'use strict';

    const SOURCES = ['match', 'income', 'spell', 'correction', 'undo'];
    const ACTION_TYPE = 'points_changed';

    function clampInt(v) {
        const n = Math.floor(Number(v) || 0);
        return n < 0 ? 0 : n;
    }

    /**
     * Mutate `team.points` and describe the change.
     * @param {Object} team                   the team object that is written back
     * @param {Object} change
     * @param {number} [change.delta]         added to the current total (negative allowed)
     * @param {number} [change.set]           replaces the total (wins over delta)
     * @param {string} change.reason          human text, e.g. 'Match #3 win'
     * @param {string} change.source          one of SOURCES
     * @param {Object} [change.ref]           ids to find the cause again
     * @returns {{teamId, teamName, delta, before, after, reason, source, ref}}
     */
    function change(team, { delta, set, reason, source, ref } = {}) {
        if (!team) throw new Error('PointsLedger.change: team required');
        if (!SOURCES.includes(source)) throw new Error('PointsLedger.change: unknown source ' + source);
        const before = Number(team.points) || 0;
        const after = set !== undefined ? clampInt(set) : clampInt(before + Math.floor(Number(delta) || 0));
        team.points = after;
        return {
            teamId: team.id,
            teamName: team.name || `Team ${team.id}`,
            delta: after - before,
            before,
            after,
            reason: reason || '',
            source,
            ref: ref || {}
        };
    }

    /**
     * Entries for every team whose points differ between two team arrays
     * (nothing is mutated). Used after an undo to record what it changed.
     */
    function diff(beforeTeams, afterTeams, { reason, source, ref } = {}) {
        const out = [];
        (afterTeams || []).forEach(after => {
            const before = (beforeTeams || []).find(t => String(t.id) === String(after.id));
            const b = Number(before && before.points) || 0;
            const a = Number(after.points) || 0;
            if (a === b) return;
            out.push({
                teamId: after.id,
                teamName: after.name || (before && before.name) || `Team ${after.id}`,
                delta: a - b,
                before: b,
                after: a,
                reason: reason || '',
                source,
                ref: ref || {}
            });
        });
        return out;
    }

    /**
     * Write one points_changed record for an entry.
     * @param {Object} entry        from change() or diff()
     * @param {Function} logAction  (actionType, category, payload, previousState) => Promise|any
     * @param {Object} [opts]
     * @param {boolean} [opts.undoable=true]
     * @returns {Promise<*>} whatever logAction resolves to (the log doc id)
     */
    function log(entry, logAction, { undoable = true } = {}) {
        if (typeof logAction !== 'function') return Promise.resolve(null);
        return Promise.resolve(logAction(ACTION_TYPE, 'points', { ...entry, undoable }, { points: entry.before }));
    }

    const api = { change, diff, log, SOURCES, ACTION_TYPE };
    if (typeof window !== 'undefined') window.PointsLedger = api;
    if (typeof globalThis !== 'undefined') globalThis.PointsLedger = api; // node unit tests
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
