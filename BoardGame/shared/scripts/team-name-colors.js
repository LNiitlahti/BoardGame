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
    /** Escape plain text and wrap every known team name (longest first, one pass). */
    function html(text, teams) {
        const list = teamsOf(teams).filter(t => t && typeof t.name === 'string' && t.name.trim());
        const safe = esc(text);
        if (list.length === 0) return safe;
        const byName = new Map(list.map(t => [esc(t.name), t]));
        const pattern = [...byName.keys()].sort((a, b) => b.length - a.length).map(reEsc).join('|');
        return safe.replace(new RegExp(pattern, 'g'), m => span(byName.get(m).name, colorOf(byName.get(m))));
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
