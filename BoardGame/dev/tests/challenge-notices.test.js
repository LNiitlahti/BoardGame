/**
 * ChallengeNotices.compute(): which challenge notices a team should see
 * (challenger: "your challenge is queued"; defender: "you have been
 * challenged"). research/round2/PLAN.md item 2.
 */
const test = require('node:test');
const assert = require('node:assert');

const ChallengeNotices = require('../../full/scripts/challenge-notices.js');

const getHexType = (q, r) => (q === 0 && r === 0 ? 'mountain-heart' : 'side-heart');

function gameData(queue) {
    return {
        teams: [{ id: 1, name: 'Red', color: '#de392c' }, { id: 2, name: 'Blue', color: '#2278a3' }, { id: 3, name: 'Green' }],
        gameQueue: queue,
        gameDefinitions: { aoe4: { id: 'aoe4', name: 'Age of Empires IV' } }
    };
}

const pending = {
    id: 77, matchNumber: 6, isChallenge: true, status: 'pending', game: 'aoe4',
    challengeHexCoord: 'q0r0', disputingSideA: [1], disputingSideB: [2]
};

test('challenger and defender each get one notice, a third team none', () => {
    const gd = gameData([pending]);
    const red = ChallengeNotices.compute(gd, 1, { getHexType });
    const blue = ChallengeNotices.compute(gd, 2, { getHexType });
    const green = ChallengeNotices.compute(gd, 3, { getHexType });
    assert.strictEqual(red.length, 1);
    assert.strictEqual(red[0].kind, 'challenger');
    assert.strictEqual(red[0].otherTeamName, 'Blue');
    assert.strictEqual(blue.length, 1);
    assert.strictEqual(blue[0].kind, 'defender');
    assert.strictEqual(blue[0].otherTeamName, 'Red');
    assert.deepStrictEqual(green, []);
});

test('notice carries match number, hex label, coord, status and game name', () => {
    const [n] = ChallengeNotices.compute(gameData([pending]), 2, { getHexType, getGameDisplayName: (id) => id === 'aoe4' ? 'Age of Empires IV' : id });
    assert.strictEqual(n.matchId, 77);
    assert.strictEqual(n.matchNumber, 6);
    assert.strictEqual(n.hexCoord, 'q0r0');
    assert.strictEqual(n.hexLabel, 'Mountain Heart');
    assert.strictEqual(n.status, 'pending');
    assert.strictEqual(n.game, 'Age of Empires IV');
});

test('side heart label and a generic fallback without a board', () => {
    const side = { ...pending, challengeHexCoord: 'q3r-3' };
    assert.strictEqual(ChallengeNotices.compute(gameData([side]), 1, { getHexType })[0].hexLabel, 'Side Heart');
    assert.strictEqual(ChallengeNotices.compute(gameData([side]), 1, {})[0].hexLabel, 'Heart');
});

test('completed challenges produce no notice; ongoing ones still do', () => {
    assert.deepStrictEqual(ChallengeNotices.compute(gameData([{ ...pending, status: 'completed' }]), 1, {}), []);
    assert.strictEqual(ChallengeNotices.compute(gameData([{ ...pending, status: 'ongoing' }]), 1, {})[0].status, 'ongoing');
});

test('ordinary matches and string team ids are handled', () => {
    const normal = { id: 1, status: 'pending', isChallenge: false, teams: [] };
    const stringy = { ...pending, disputingSideA: ['1'], disputingSideB: ['2'] };
    const out = ChallengeNotices.compute(gameData([normal, stringy]), '2', {});
    assert.strictEqual(out.length, 1);
    assert.strictEqual(out[0].kind, 'defender');
});
