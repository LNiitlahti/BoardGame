# Scoring — how `team.points` is calculated

> **Written 2026-08-04 by reading the code, not from design docs.**
>
> Three earlier scoring specs existed in `.plan/` and **all three were wrong**
> (a cluster-`n²` formula, and twice "+1 victory point per tile placed").
> They have been deleted. This file is the only scoring documentation, and it
> describes what the code actually does. If you change any function named
> below, update this file in the same commit.

---

## The formula

A team's score is the single field **`team.points`**. Every write to it goes
through **`PointsLedger.change()`** (`shared/scripts/points-ledger.js`), which
also produces the `points_changed` log entry described under "Ledger" below.
It accumulates from exactly **two** sources:

| Source | Amount | When |
|---|---|---|
| **Match win** | **+1** | The moment the TD confirms a match result |
| **Heart hex income** | **+1** per side heart, **+2** for the mountain heart — **per scoring match the heart was held through** | Paid once per round, on leaving the `scoring_hex` phase |

**Win condition:** first team to reach `gameState.winCondition` points.
Default **50**, set in the setup wizard (`setup.html` `#winCondition`) and
editable live from admin.html's "Win At" badge. The Pace badge beside it shows
what the current target costs in rounds at current heart control.

`points` is the **single source of truth for standings everywhere**. Nothing
that displays a ranking may add anything on top of it.

---

## 1. Match win: +1

**Where:** `confirmResult()` in `full/scripts/admin.js`, and the mirrored
`ResultManager.confirmResult()` / result-correction path in
`full/scripts/result-manager.js` (god.html).

```js
teamsWithFullCredit.forEach(teamId => {
    team.gamesWon    = (team.gamesWon || 0) + 1;
    team.gamesPlayed = (team.gamesPlayed || 0) + 1;
    ledgerEntries.push(PointsLedger.change(team, {        // the victory point
        delta: 1, source: 'match', reason: `Match #N win`, ref: { matchId, matchNumber }
    }));
});
// after saveGameState(): PointsLedger.log(entry, logAction, { undoable: false })
// for each entry, then the match_result_confirmed entry.
```

Three conditions gate it:

- **Challenge matches award nothing.** `if (!isChallenge)` wraps the whole
  block — a heart-hex dispute changes who controls the hex, not the score, and
  does not touch `gamesWon`/`gamesLost` either.
- **The team's FULL roster must be on the winning side** to get credit
  (`teamsWithFullCredit` = teams with `count >= 2`). This is the split-team
  rule: if a team is split across both sides, it earns neither the win nor the
  point. The same threshold applies to losses (`teamsWithFullLoss`).

  > `count >= 2` is a **proxy** for "the full team", exact only because
  > `MAX_PLAYERS_PER_TEAM = 2` (duplicated in `team-manager.js` and
  > `admin.js`). Raising that cap without revisiting the literal `2` would let
  > a 2-of-3 split team collect full credit — the exact case the rule exists to
  > deny. The literal appears in `admin.js` (`confirmResult()` and
  > `recalculateTeamStats()`), `result-manager.js` (`confirmResult()` and the
  > four filters in the result-correction path), `stats-manager.js`
  > (`recalculateTeamStats()`), and `phase-manager.js` (the "All teams have
  > players" gate). Do not read "2+ players" as the rule; the rule is "all of
  > them".

  A practical consequence at the current roster size: because both match slots
  run in parallel with non-overlapping players, a 2-player team cannot field
  both players in both matches, so **a team's maximum match-win income is +1
  per round**, not +2.
- Losing teams get `gamesLost`/`gamesPlayed` only — no point change.

> **History note:** until 2026-08-04 admin.html incremented `gamesWon` **without**
> awarding the point, while god.html awarded both. The same match win was worth
> a different amount depending on which page confirmed it. Both now award +1.

---

## 2. Heart hex income: +1 / +2 per match held through

**Where:** `calculateHeartIncome()` in `shared/scripts/board-module.js` — the
one shared script all four pages (admin/god/view/replay) load. Everything that
awards or previews heart income calls it; nothing recomputes it. The payout
itself is `awardRoundPoints()` in `full/scripts/admin.js`, invoked via
`_awardPointsForRound()` in `admin-improved-adapter.js`, which is wired to
PhaseManager's `_onAwardPoints` hook.

```js
const HEART_INCOME = Object.freeze({   // points per MATCH HELD THROUGH
    'mountain-heart': 2,
    'side-heart': 1
});
// → { roundPlayed, matchesPlayed, byTeam: { [id]: { points, mountainCount, sideCount } } }
```

**The rule: a heart pays for every scoring match it was held through.**
"Held through" is judged per match, by the `heartControlSnapshot` that
`confirmResult()` stamps onto each history entry at confirm time:

- Hold a side heart through a normal two-match round → **+2** (+1 × 2 matches).
- Capture it in the placement after match 1 → **+1** (held during match 2 only).
- Heart changes hands mid-round → **each holder is paid for their own matches**.
- Mountain heart through a two-match round → **+4**. All seven hearts → **+16**.

The total is still paid as **one lump sum per round**, at the `scoring_hex`
phase — the snapshots only decide its size. History entries without a
snapshot (confirmed before stamping existed) are judged by current control.

> **History note:** this rule is the third iteration. Income was first
> `value × matchesPlayed` with control read **once at payout** — which paid a
> team for matches it had NOT held the heart through, and lived in six
> drifting copies. It was then briefly flat per round (2026-08-05), which
> underpaid a heart held all round. The snapshot rule (2026-08-06, decided
> after tournament "perseenkulli") pays exactly for what was held, when.

Timing and edge cases that are easy to get wrong:

- **Fires on leaving `scoring_hex`**, once per round — `phase-manager.js`:
  `if (current === 'scoring_hex' && this._onAwardPoints && newRound > 1)`.
- **The round paid for is `currentPhase.roundNumber - 1`.** `scoring_hex` sits
  at the *top* of the new round, so the payout settles the round that just
  ended. Both status messages lead with *that* round number, not the one the
  TD has just entered.
- **Round 1 awards no heart income.** The `newRound > 1` guard is deliberate:
  income is paid for a *completed* round, and at the start of round 1 no round
  has been played.
- **A round where nothing was played pays nothing.** This is an explicit gate
  (`roundPlayed === false`), not arithmetic. `countScoringMatchesInRound()`
  supplies the count; challenge matches and breaks don't count toward it, so a
  round of nothing but challenge games pays nobody. Both status messages and
  view.html's live panel say so out loud, so an unpaid round is never silent.
- **Untagged history entries belong to no round.** Matches confirmed before
  phase-flow tagging existed carry `roundNumber: null`, and `Number(null) === 0`
  would otherwise match them all whenever the round being counted is 0 — which
  is exactly what the previews pass during round 1.
- **Control is read per match, from the snapshot** — not from the board as it
  stands at payout time. A heart lost mid-round pays the old holder for the
  matches before the loss and the new holder for the matches after.
- **Contested hearts are frozen for the whole round.** Any heart hex that is
  the subject of a `pending` or `ongoing` challenge match at payout time pays
  nobody that round, even for matches it was held through. The freeze wins
  over the snapshots; the team's other hearts pay normally.
- **A match is a slot, not a history entry.** A slot split into several
  smaller games produces one history entry per game (perseenkulli round 5:
  entries at slots `[1, 2, 2]`), and those collapse into ONE heart-match,
  judged by the slot's first-confirmed snapshot. This is also why the old
  `slots [1,1,2,2]` data paid hearts double before the grouping existed.
  Entries with no slot tag can't be grouped and each count as one match.
- **Double-award guard.** `_awardPointsForRound()` records each payout in
  `gameState.pointsHistory` keyed by round number and returns early if that
  round is already present, so re-entering the phase cannot pay twice.

### Where the matches come from

`scoringMatchesInRound(gameState, roundNumber)` in
`shared/scripts/board-module.js` returns the non-challenge, non-break,
round-tagged entries in `gameState.gameHistory` whose `roundNumber` matches
(`countScoringMatchesInRound()` is its length). `calculateHeartIncome()`
iterates those entries and reads each one's `heartControlSnapshot`.

Two fields are stamped onto each history entry at confirm time, in **both**
`confirmResult()` (admin.js) and `ResultManager.confirmResult()`
(result-manager.js):

- `roundNumber` (+ `slot`), copied from the queue entry's own tag. The
  pre-existing `tournamentRound` field is **not** usable for this: it reads
  the legacy `gameState.currentRound` counter, which phase-managed
  tournaments deliberately never advance.
- `heartControlSnapshot`, a copy of `gameState.heartHexControl` as it stood
  when the result was confirmed — the record of who held what during that
  match. Follows the same pattern as the existing `teamStatsSnapshot`.

### Callers

| File | Function | Role |
|---|---|---|
| `full/scripts/admin.js` | `awardRoundPoints()` | the payout (admin.html) |
| `full/scripts/stats-manager.js` | `awardRoundPoints()` | the payout (god.html) |
| `full/scripts/admin-improved-adapter.js` | `_computeRoundPointsPreview()` | the "Award Points ▶" confirmation dialog |
| `full/scripts/stats-manager.js` | `advanceRound()` | Next Round modal preview (god.html) |
| `full/scripts/admin.js` | `advanceRound()` | legacy Next Round preview — unreachable while `currentPhase` exists |
| `full/scripts/display-manager.js` | `_buildHexScoringHTML()` | view.html live preview |

> There were **six**, not the four an earlier version of this file listed. The
> two it missed were both previews with their own hardcoded +2/+1 and **no**
> multiplier — so admin's own "Award Points ▶" dialog promised +2 for the
> mountain heart and the payout then delivered +4. Shown ≠ paid. That is the
> strongest possible argument for the single-function rule below.

None of them contains the values or the loop — they call
`calculateHeartIncome()` and render or accumulate `byTeam`. **Keep it that
way.** An earlier version of this file had to warn "four places must agree on
this formula"; the point of the shared function is that no such warning is
needed. If you find yourself writing `+= 2` in one of these files, stop.

`replay-engine.js` replays the logged bulk `points_awarded` payload rather than
recomputing heart income, and therefore **skips** the per-team `points_changed`
income mirrors (see "Ledger").

### Pace projection

`projectRoundsToWin(gameState, boardModule)` in the same file estimates how
many rounds each team needs to reach `winCondition` **on heart income alone**,
assuming `TYPICAL_MATCHES_PER_ROUND` (= 2) matches per round and uninterrupted
control. Match wins and future heart captures are excluded, so it is a floor
rather than a forecast; the contested-heart freeze is ignored because a
projection is about steady state. Rendered on admin.html's Pace badge and in
the Win Condition modal. Display-only — it never touches `team.points`.

---

## What does NOT award points

- **Placing a hex/tile.** Placement is the *reward* for winning (and can draw a
  spell card in a room hex), but carries no points of its own. Two deleted
  design docs claimed "+1 per tile placed" — that was never implemented and is
  not the rule.
- **Cluster adjacency.** The `n²` connected-cluster formula in the deleted
  `phase-4-point-calculation.md` was never implemented anywhere.
- **Winning a challenge match.** Transfers heart-hex control (and therefore
  future income), but awards no points directly.
- **Being split across both sides of a match.** See the 2+ player rule above.

---

## Display rules

Every ranking surface must sort by **`points` alone**. `gamesWon` may be used
as a **tiebreaker**, never added into the total — doing so double-counts every
win, because the win's point is already inside `points`.

| File | Function |
|---|---|
| `full/scripts/display-manager.js` | `_getTeamTotalPoints()` — returns `team.points` |
| `full/scripts/statistics.js` | standings sort, trend chart datasets |
| `full/scripts/stats-manager.js` | standings sort, chart datasets |
| `shared/scripts/pdf-generator.js` | standings table |

> This was a live bug: every one of these summed `points + gamesWon` while
> admin.html's own Teams column showed raw `points`, so the spectator screen
> disagreed with the TD's screen. Fixed 2026-08-04.

**Regression guards:**
- `dev/tests/heart-income.test.js` — unit coverage for `calculateHeartIncome()`
  and `projectRoundsToWin()`: per-match snapshot crediting (including
  mid-round capture and change of hands), the zero-match gate, the untagged-
  entry guard, the contested freeze, and view.html's panel rendering the same
  numbers as the payout.
- `dev/tests/e2e-full-flow.js` —
  1. every team must satisfy `points >= gamesWon` (proves each win awarded its +1);
  2. no heart payout may exceed 8 × the settled round's match count (all
     seven hearts held through every match) — a higher figure means income is
     being paid more than once per heart-match;
  3. the number rendered in `.dm-winner-points` on view.html is compared
     directly against admin's `gameState`.

---

## Ledger: every change is logged

Since 2026-12-05 (research Round 2, item 3) no code assigns `team.points`
directly. `PointsLedger.change(team, {delta | set, source, reason, ref})` in
`shared/scripts/points-ledger.js` mutates the team, floors at 0, and returns
an entry `{teamId, teamName, delta, before, after, reason, source, ref}`;
`PointsLedger.log(entry, logAction, {undoable})` writes it as one
`points_changed` action-log record (category `points`, `previousState:
{points: before}`). `PointsLedger.diff(beforeTeams, afterTeams, ...)` makes
entries for whatever an undo moved.

| source | written by | undoable | why |
|---|---|---|---|
| `match` | `confirmResult()` in admin.js and result-manager.js | no (mirror) | `match_result_confirmed` is the undo handle; it restores the pre-match team snapshot |
| `income` | `awardRoundPoints()` in admin.js and stats-manager.js | no (mirror) | the bulk `points_awarded` entry is the undo handle |
| `spell` | spell-engine.js (three effects) and the admin Spell Log bar | yes | one card, one entry |
| `correction` | `changeTeamPointsTx()` / `setTeamPoints()` in admin.js, stats-manager.js, team-manager.js, result-correction in result-manager.js | yes (result correction: mirror of `match_result_corrected`) | |
| `undo` | `UndoManager.executeUndo()` via `PointsLedger.diff` | no (mirror) | `action_undone` is the record of the undo |

Rules that follow from the table:

- **Undo** (`undo-manager.js`): `points_changed` is undoable, but `canUndo()`
  refuses an entry whose `payload.undoable === false` ("Mirror entry: undo the
  original action instead"). "Undo Last Action" skips such entries.
- **Replay** (`replay-engine.js` `_applyPointsChanged`): sets `team.points =
  after` for match, spell and correction entries; skips `income` (the bulk
  `points_awarded` entry pays it) and `undo` mirrors (the undone original is
  skipped by its `undone` flag), and skips any other entry with `undoable:
  false` (the reversal written when a Spell Log line is removed). Match wins
  must be applied here: `_applyMatchResultConfirmed` touches win/loss counts
  only.
- **Order**: a match's ledger entries are awaited before
  `match_result_confirmed` is logged, so the undo handle has the higher
  sequence number.
- **Manual Spell Log** (admin.html, spell windows): the bar has a typed spell
  name, a target team, a hex and a points change. The card list
  (`spell-log.js` cardOptions, every card in `data/spells.json` by series)
  is filled but hidden, with Other selected, until a search bar and the
  per-team spell inventory exist (owner's call, 2026-12-05); a typed name is
  logged with spellId `__other__`. The hex is never typed: "Pick hex on board" enters
  the board pick mode, the admin clicks the hex and confirms "Is this the
  right hex?"; the entry carries the coordinate as id and the label the admin
  confirmed (`hexLabel`, e.g. "Side Heart hex held by Azure Hawks"), and the
  bar and the event log show the label. The points change goes to the caster
  unless the admin picks "to the target" (`pointsTeamId`/`pointsTeamName` on
  the entry and in the payload; Remove reverses the same team). Adding a line writes
  `spell_used_manual` at once (card id, target, hex, points, phase, round) and, when points moved, a
  `points_changed` entry with source `spell` through `changeTeamPointsTx`.
  Removing the line reverses the points (a second `points_changed`, source
  `spell`, `undoable: false`) and marks both original entries `undone`.
  `phase-manager.js` `_clearSpellPhaseState()` only clears the list.
- **Board**: `plate_removed` carries `cause` (`correction` | `spell` |
  `challenge`) from the three Clear buttons in the team picker on admin.html
  and god.html. It changes no points; it is listed here because it is the
  other place a ruling is recorded.

Regression guards: `dev/tests/points-ledger.test.js`,
`dev/tests/undo-manager-points-changed.test.js`,
`dev/tests/replay-points-changed.test.js`, `dev/tests/spell-log-immediate.test.js`,
`dev/tests/phase-manager-spell-log-finalize.test.js`, and
`research/round2/check-admin.js --item=3` on the mock Firebase.

## Manual adjustment and undo

- `adjustTeamPoints(teamId, delta)` — the ± buttons on admin.html's team cards.
  Calls `changeTeamPointsTx(teamId, {delta, source: 'correction', ...})`, which
  runs inside a Firestore **transaction** so two admins adjusting the same team
  concurrently accumulate instead of clobbering each other. Clamped at 0.
- `setTeamPoints(teamId, value)` — absolute set; inherently last-write-wins.
- Both write a `points_changed` entry, so **Undo Last Action** on admin.html
  can revert them, as it can a confirmed match result (which restores the full
  pre-match `teamStats` snapshot including `points`).

## Recalculation — deliberately absent

There is **no** "recalculate all points" function. `calculateAllPoints()`
existed in both `admin.js` and `stats-manager.js` and was **deleted 2026-08-04**:
it rebuilt `points` from heart-hex control alone, which silently erased every
match-win point. It had no callers and no button.

If a rebuild tool is ever needed, it must replay **both** sources — match wins
from `gameState.gameHistory` **and** heart income for each completed round —
not just the board state.

### Board-derived scoring: deleted 2026-08-04

An alternative, board-derived scoring path used to exist alongside the real one
and has been removed:

| Deleted | File |
|---|---|
| `BoardManager.placePlate()` | `full/scripts/board-manager.js` |
| `BoardManager.calculatePoints()` | `full/scripts/board-manager.js` |
| `BoardManager.checkWinCondition()` | `full/scripts/board-manager.js` |
| `BoardModule.calculateTeamPoints()` | `shared/scripts/board-module.js` |

All four were verified unreachable before removal — no callers, not exposed on
`window`, no button on god.html or admin.html. They were also wrong twice over:
`calculatePoints()` **replaced** `team.points` with a board-derived total (which
would have erased every match-win point), and it counted heart hexes twice —
once via `calculateTeamPoints()` summing `getHexValue()` over owned hexes, then
again from `heartHexControl`.

Kept deliberately: `BoardManager.canPlaceAt()` and `highlightValidPlacements()`
(the latter is wired to god.html's "Valid Placements" button), and
`BoardModule.getHexValue()` (used by `getValidPlacements()` and
`tools/spell-generator.html`).

If board-driven scoring is ever genuinely wanted, write it against this document
rather than resurrecting the old functions from git history.
