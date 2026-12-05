/**
 * TeamAttention — which "it is your move" events exist for a team right
 * now, from the tournament document alone. team-controls.js turns new
 * events into the popup that stays, the "YOUR TURN · " tab title and, when
 * the player opted in and the tab is hidden, a silent browser
 * notification. No sound, no vibration.
 *
 *   TeamAttention.compute(gameData, ctx) -> [{ key, type, title, body, target }]
 *   ctx: { teamId, uid, myPlayerIds (Set), matchInvolvesUs(m), historyInvolvesUs(h),
 *          belongsToCurrentRound(m), lobbyConfirmRequired, challengeNotices (ChallengeNotices.compute output),
 *          getGameDisplayName(id), now }
 *
 * Keys are stable for as long as the condition holds, so the page can tell
 * a new event from one it already showed:
 *   spell_turn          spell:{round}:{phase}
 *   lobby_confirm       lobby:{round}:{slot}
 *   challenge_received  challenge:{matchId}
 *   match_live          live:{matchId}
 *   result_confirmed    result:{historyEntryId}   (entries from the last 10 minutes)
 *
 * Plain script (window.TeamAttention) and CommonJS for the unit tests.
 */
(function () {
    'use strict';

    const RESULT_WINDOW_MS = 10 * 60 * 1000;
    const TITLE_PREFIX = 'YOUR TURN · ';

    function toMs(v) {
        if (!v) return 0;
        if (typeof v === 'number') return v;
        if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; }
        if (typeof v.toMillis === 'function') return v.toMillis();
        if (typeof v.toDate === 'function') return v.toDate().getTime();
        if (typeof v.seconds === 'number') return v.seconds * 1000;
        return 0;
    }

    function gameName(gd, id, getGameDisplayName) {
        if (typeof getGameDisplayName === 'function') {
            try { const n = getGameDisplayName(id); if (n) return n; } catch (e) { /* fall through */ }
        }
        return (gd.gameDefinitions && gd.gameDefinitions[id] && gd.gameDefinitions[id].name) || id || 'game';
    }

    function same(a, b) { return a != null && b != null && String(a) === String(b); }

    function compute(gd, ctx = {}) {
        const out = [];
        if (!gd) return out;
        const teamId = ctx.teamId;
        const now = typeof ctx.now === 'number' ? ctx.now : Date.now();
        const involves = typeof ctx.matchInvolvesUs === 'function' ? ctx.matchInvolvesUs : () => false;
        const histInvolves = typeof ctx.historyInvolvesUs === 'function' ? ctx.historyInvolvesUs : () => false;
        const inRound = typeof ctx.belongsToCurrentRound === 'function' ? ctx.belongsToCurrentRound : () => true;
        const phase = gd.currentPhase || {};
        const round = phase.roundNumber != null ? phase.roundNumber : 0;

        // 1. Spell turn (digital spells): the turn order points at us and we have not finished.
        if (typeof phase.name === 'string' && phase.name.startsWith('spell_window') && gd.spellsActive === true) {
            const sp = gd.spellPhase;
            if (sp && sp.isActive) {
                const current = sp.turnOrder ? sp.turnOrder[sp.currentTeamIndex] : null;
                const done = (sp.teamsCompleted || []).some(t => same(t, teamId));
                if (!done && same(current, teamId)) {
                    out.push({
                        key: `spell:${round}:${phase.name}`, type: 'spell_turn',
                        title: 'Your spell turn',
                        body: 'Cast a spell or pass. The other teams are waiting for you.',
                        target: 'spellPhaseOverlay'
                    });
                }
            }
        }

        // Our active (not completed) non-challenge match this round.
        const queue = gd.gameQueue || [];
        const mine = queue.filter(m => m && !m.isBreak && !m.isChallenge && m.status !== 'completed' && inRound(m) && involves(m));
        const live = mine.find(m => m.status === 'ongoing') || null;
        const active = live || mine[0] || null;

        // 2. Lobby confirm: our slot is in its lobby sub-phase and we have not confirmed.
        if (phase.name === 'matches_in_progress' && active && active.slot !== undefined &&
            phase.slots && phase.slots[active.slot] === 'lobby' && ctx.lobbyConfirmRequired === true) {
            const r = (gd.lobbyReady || {})[ctx.uid] || {};
            if (!(r.gameLobby === true || r.ready === true)) {
                out.push({
                    key: `lobby:${round}:${active.slot}`, type: 'lobby_confirm',
                    title: 'Join the game lobby',
                    body: `Match #${active.matchNumber != null ? active.matchNumber : '?'}: ${gameName(gd, active.game, ctx.getGameDisplayName)}. Confirm you are in the lobby so the match can start.`,
                    target: 'matchPanelSection'
                });
            }
        }

        // 3. Challenge received: we hold a heart someone has challenged (ChallengeNotices defender entry).
        (ctx.challengeNotices || []).forEach(n => {
            if (n.kind !== 'defender') return;
            if (n.status && n.status !== 'pending' && n.status !== 'queued') return;
            out.push({
                key: `challenge:${n.matchId}`, type: 'challenge_received',
                title: 'You have been challenged',
                body: `${n.otherTeamName || 'Another team'} challenged your ${n.hexLabel || 'heart'}. Until the challenge game is settled it pays nobody. Game: ${n.game || 'to be decided'}.`,
                target: 'challengeNotices'
            });
        });

        // 4. Our match is live.
        if (live) {
            out.push({
                key: `live:${live.id}`, type: 'match_live',
                title: 'Your match is live',
                body: `Match #${live.matchNumber != null ? live.matchNumber : '?'}: ${gameName(gd, live.game, ctx.getGameDisplayName)}. Vote on the result when it ends.`,
                target: 'currentMatchSection'
            });
        }

        // 5. A result involving us was recorded in the last 10 minutes.
        let newest = null, newestMs = 0;
        (gd.gameHistory || []).forEach(h => {
            if (!h || !histInvolves(h)) return;
            const ms = toMs(h.adminConfirmedAt || h.completedAt || h.timestamp);
            if (ms > newestMs) { newestMs = ms; newest = h; }
        });
        if (newest && now - newestMs <= RESULT_WINDOW_MS) {
            const ids = ctx.myPlayerIds instanceof Set ? ctx.myPlayerIds : null;
            const weWon = ids ? (newest.winningPlayerIds || []).some(id => ids.has(id)) : null;
            const verdict = weWon === null ? `Side ${newest.winningSide || '?'} won.` : (weWon ? 'You won.' : 'You lost.');
            out.push({
                key: `result:${newest.id != null ? newest.id : newestMs}`, type: 'result_confirmed',
                title: 'Result recorded',
                body: `Match #${newest.matchNumber != null ? newest.matchNumber : '?'}: ${gameName(gd, newest.game || newest.gameId, ctx.getGameDisplayName)}. ${verdict}`,
                target: 'recentEventsList'
            });
        }

        return out;
    }

    /** The tab title: a fixed prefix while anything needs the player. */
    function tabTitle(baseTitle, events) {
        const base = String(baseTitle || '');
        return events && events.length ? TITLE_PREFIX + base : base;
    }

    const api = { compute, tabTitle, TITLE_PREFIX, RESULT_WINDOW_MS };
    if (typeof window !== 'undefined') window.TeamAttention = api;
    if (typeof globalThis !== 'undefined') globalThis.TeamAttention = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
