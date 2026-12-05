const test = require('node:test');
const assert = require('node:assert');
const TeamNameColors = require('../../shared/scripts/team-name-colors.js');

const teams = [
    { id: 1, name: 'Wolves', color: '#ff0000' },
    { id: 2, name: 'Crimson Wolves', color: '#00ff00' },
    { id: 3, name: 'A&B', color: 'red' },
];

test('html wraps every team name in its colour, longest name first, and escapes the text', () => {
    const out = TeamNameColors.html('Crimson Wolves beat Wolves <now>', teams);
    assert.strictEqual(out,
        '<span class="team-name" style="color:#00ff00">Crimson Wolves</span> beat ' +
        '<span class="team-name" style="color:#ff0000">Wolves</span> &lt;now&gt;');
});

test('html matches names that contain HTML characters, drops non-hex colours, and leaves unknown text alone', () => {
    assert.strictEqual(TeamNameColors.html('A&B lead', teams), '<span class="team-name">A&amp;B</span> lead');
    assert.strictEqual(TeamNameColors.html('nobody', teams), 'nobody');
    assert.strictEqual(TeamNameColors.html('Wolves', []), 'Wolves');
});

test('teamSpan by id or object; unknown id falls back to Team N', () => {
    assert.strictEqual(TeamNameColors.teamSpan(1, teams), '<span class="team-name" style="color:#ff0000">Wolves</span>');
    assert.strictEqual(TeamNameColors.teamSpan(teams[1]), '<span class="team-name" style="color:#00ff00">Crimson Wolves</span>');
    assert.strictEqual(TeamNameColors.teamSpan(9, teams), 'Team 9');
});

test('playerSpan uses the embedded team colour, else the team by id; playersHtml joins', () => {
    assert.strictEqual(TeamNameColors.playerSpan({ name: 'Lansen', teamColor: '#123456' }, teams), '<span class="player-name" style="color:#123456">Lansen</span>');
    assert.strictEqual(TeamNameColors.playerSpan({ name: 'Nira', originalTeamId: 2 }, teams), '<span class="player-name" style="color:#00ff00">Nira</span>');
    assert.strictEqual(TeamNameColors.playersHtml([{ name: 'A', teamId: 1 }, null, { name: 'B<' }], teams),
        '<span class="player-name" style="color:#ff0000">A</span>, <span class="player-name">B&lt;</span>');
});

test('html colours player names by their team and only matches whole words', () => {
    const t = [{ id: 1, name: 'Wolves', color: '#ff0000', players: [{ name: 'Dusk' }, { name: 'Al' }] }];
    assert.strictEqual(TeamNameColors.html('Dusk at dusk; Alpha and Al', t),
        '<span class="player-name" style="color:#ff0000">Dusk</span> at dusk; Alpha and <span class="player-name" style="color:#ff0000">Al</span>');
    assert.strictEqual(TeamNameColors.html('Wolvesx', t), 'Wolvesx');
});
