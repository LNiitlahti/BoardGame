/**
 * TeamNameColors: a team's name is always shown in that team's colour, even
 * inside text of another colour (status lines, toasts, prompts, log lines),
 * and who-plays-whom is told with player names in their team colours.
 * Owner's rules, 2026-12-05. Pure, escapes everything it wraps.
 *
 *   TeamNameColors.html('Azure Hawks won', teams)  -> 'Azure Hawks' wrapped in a coloured span
 *   TeamNameColors.teamSpan(team | id, teams)
 *   TeamNameColors.playerSpan(player, teams)        -> player name in the colour of their team
 *   TeamNameColors.playersHtml(players, teams)      -> 'A, B, C' coloured
 */
(function () {
    'use strict';
    const HEX = /^#[0-9a-fA-F]{3,8}$/;
    const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);
    const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    function teamsOf(teams) {
        if (Array.isArray(teams)) return teams;
        // Page globals declared with let/const (admin.js gameState, team-controls.js
        // gameData) are visible here lexically but not on window.
        try { if (typeof gameState !== 'undefined' && gameState && Array.isArray(gameState.teams)) return gameState.teams; } catch (e) { /* not on this page */ }
        try { if (typeof gameData !== 'undefined' && gameData && Array.isArray(gameData.teams)) return gameData.teams; } catch (e) { /* not on this page */ }
        const g = typeof window !== 'undefined' ? (window.gameState || window.gameData) : null;
        return (g && Array.isArray(g.teams)) ? g.teams : [];
    }
    function colorOf(team) {
        if (team && typeof team.color === 'string' && HEX.test(team.color)) return team.color;
        try {
            if (team && typeof getTeamColor === 'function') {
                const c = getTeamColor(team.id);
                if (typeof c === 'string' && HEX.test(c)) return c;
            }
        } catch (e) { /* no colour helper on this page */ }
        return '';
    }
    const span = (name, color) => `<span class="team-name"${color ? ` style="color:${color}"` : ''}>${esc(name)}</span>`;

    function findTeam(teamOrId, teams) {
        if (teamOrId && typeof teamOrId === 'object') return teamOrId;
        return teamsOf(teams).find(t => String(t.id) === String(teamOrId)) || null;
    }
    function teamSpan(teamOrId, teams) {
        const team = findTeam(teamOrId, teams);
        if (!team) return esc(teamOrId == null ? '' : `Team ${teamOrId}`);
        return span(team.name || `Team ${team.id}`, colorOf(team));
    }
    /**
     * Escape plain text and wrap every known team name in its colour, and
     * every known player name (teams[].players[].name) in their team's
     * colour. Longest name first, whole words only, one pass.
     */
    function html(text, teams) {
        const list = teamsOf(teams).filter(t => t && typeof t.name === 'string' && t.name.trim());
        const safe = esc(text);
        if (list.length === 0) return safe;
        const byName = new Map();
        list.forEach(t => {
            byName.set(esc(t.name), { name: t.name, color: colorOf(t), cls: 'team-name' });
            (t.players || []).forEach(p => {
                const n = p && typeof p.name === 'string' ? p.name.trim() : '';
                if (n && !byName.has(esc(n))) byName.set(esc(n), { name: n, color: colorOf(t), cls: 'player-name' });
            });
        });
        const pattern = [...byName.keys()].sort((a, b) => b.length - a.length).map(reEsc).join('|');
        const re = new RegExp('(?<![\\w])(?:' + pattern + ')(?![\\w])', 'g');
        return safe.replace(re, m => {
            const hit = byName.get(m);
            return `<span class="${hit.cls}"${hit.color ? ` style="color:${hit.color}"` : ''}>${esc(hit.name)}</span>`;
        });
    }
    function playerSpan(p, teams) {
        if (!p) return '';
        const name = p.name || p.displayName || 'Unknown';
        let color = [p.teamColor, p.originalTeamColor].find(c => typeof c === 'string' && HEX.test(c)) || '';
        if (!color) color = colorOf(findTeam(p.teamId != null ? p.teamId : p.originalTeamId, teams));
        return `<span class="player-name"${color ? ` style="color:${color}"` : ''}>${esc(name)}</span>`;
    }
    const playersHtml = (players, teams, sep = ', ') => (players || []).filter(Boolean).map(p => playerSpan(p, teams)).join(sep);

    const api = { html, teamSpan, playerSpan, playersHtml, esc };
    if (typeof window !== 'undefined') window.TeamNameColors = api;
    if (typeof globalThis !== 'undefined') globalThis.TeamNameColors = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
