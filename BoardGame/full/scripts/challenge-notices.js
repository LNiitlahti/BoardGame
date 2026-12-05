/**
 * ChallengeNotices — which challenge notices a team should see right now.
 *
 * Pure: reads the tournament document, returns plain objects. team.html's
 * renderChallengeNotices() turns them into the two cards (research/round2
 * item 2), and TeamAttention (item 5) reuses the defender kind to say
 * "you have been challenged".
 *
 * A queue entry counts while it is a challenge that is still pending or
 * ongoing. Both the admin flow (admin.js confirmChallengeSetup) and the
 * player flow (team-controls.js submitChallenge) write disputingSideA
 * (the challengers) and disputingSideB (the holders of the heart).
 */
(function () {
    const OPEN = new Set(['pending', 'ongoing', 'queued', undefined]);

    function hexLabel(coord, getHexType) {
        const m = typeof coord === 'string' ? coord.match(/q(-?\d+)r(-?\d+)/) : null;
        if (m && typeof getHexType === 'function') {
            try {
                const type = getHexType(parseInt(m[1], 10), parseInt(m[2], 10));
                if (type === 'mountain-heart') return 'Mountain Heart';
                if (type === 'side-heart') return 'Side Heart';
            } catch (e) { /* board not ready: generic label */ }
        }
        return 'Heart';
    }

    /**
     * @param {Object} gameData   tournament document
     * @param {string|number} teamId
     * @param {Object} [opts]
     * @param {Function} [opts.getHexType]         (q, r) => 'mountain-heart' | 'side-heart' | ...
     * @param {Function} [opts.getGameDisplayName] (gameId) => name
     * @returns {Array<{kind, matchId, matchNumber, hexCoord, hexLabel, otherTeamId, otherTeamName, otherTeamColor, status, game}>}
     */
    function compute(gameData, teamId, opts = {}) {
        const tid = String(teamId);
        const teams = (gameData && gameData.teams) || [];
        const queue = (gameData && gameData.gameQueue) || [];
        const nameOf = (id) => {
            const t = teams.find(x => String(x.id) === String(id));
            return t ? (t.name || `Team ${id}`) : `Team ${id}`;
        };
        const colorOf = (id) => {
            const t = teams.find(x => String(x.id) === String(id));
            return t && typeof t.color === 'string' ? t.color : null;
        };
        const gameName = (id) => {
            if (!id) return 'to be decided';
            if (typeof opts.getGameDisplayName === 'function') return opts.getGameDisplayName(id);
            const def = gameData && gameData.gameDefinitions && gameData.gameDefinitions[id];
            return (def && def.name) || id;
        };

        const out = [];
        queue.forEach(entry => {
            if (!entry || entry.isChallenge !== true || !OPEN.has(entry.status)) return;
            const a = (entry.disputingSideA || []).map(String);
            const b = (entry.disputingSideB || []).map(String);
            let kind = null, others = [];
            if (a.includes(tid)) { kind = 'challenger'; others = b; }
            else if (b.includes(tid)) { kind = 'defender'; others = a; }
            if (!kind) return;
            const otherId = others[0];
            out.push({
                kind,
                matchId: entry.id,
                matchNumber: entry.matchNumber,
                hexCoord: entry.challengeHexCoord || null,
                hexLabel: hexLabel(entry.challengeHexCoord, opts.getHexType),
                otherTeamId: otherId === undefined ? null : otherId,
                otherTeamName: otherId === undefined ? 'another team' : nameOf(otherId),
                otherTeamColor: otherId === undefined ? null : colorOf(otherId),
                status: entry.status || 'pending',
                game: gameName(entry.game || entry.gameId || entry.gameType)
            });
        });
        return out;
    }

    const api = { compute, hexLabel };
    if (typeof window !== 'undefined') window.ChallengeNotices = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
