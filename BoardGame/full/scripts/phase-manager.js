/**
 * PhaseManager — Tournament Phase State Machine
 *
 * Owns the tournament phase flow. Calculates advancement requirements
 * from gameState, provides UI rendering for the persistent phase
 * indicator bar, and logs all phase transitions via ActionLogger.
 *
 * Firestore field:
 *   gameState.currentPhase = { name, roundNumber, startedAt, returnToPhase?,
 *                              challengeGamesPlayed? }
 *
 * Requirements and canAdvance are computed client-side only (not persisted).
 *
 * Phase flow per round:
 *   SCORING_VP → SCORING_HEX → HEX_PLACEMENT_1 → SPELL_WINDOW_1
 *   → HEX_PLACEMENT_2 → CHALLENGES → SPELL_WINDOW_2 → CHALLENGE_GAME
 *   → SPELL_WINDOW_3 (loop→CHALLENGE_GAME up to 7×) → BOARD_RESOLVED
 *   → SPELL_WINDOW_4 (loop→CHALLENGES) → MATCH_1_SETUP → MATCH_1_LOBBY
 *   → MATCH_1_PLAYING → MATCH_2_SETUP → MATCH_2_LOBBY → MATCH_2_PLAYING
 *   → ROUND_ADVANCE → (loop to SCORING_VP)
 *
 * Lobby readiness:
 *   gameState.lobbyReady = { [playerUid]: { gameLobby, discord, ... } }
 *   Two-status readiness: game lobby + Discord channel. Both must be true.
 *   Reset to {} when entering match_1_lobby or match_2_lobby.
 *   Auto-advances when all playing players are ready.
 *
 * Spell windows:
 *   Optional phases where admin can begin spell casting or skip.
 *   If spellPhase.isActive, requirements track turn completion.
 *   With digital spells (spellsActive) the turns start automatically on
 *   entering the window; beginSpells() remains as a manual restart.
 */

// ── Phase constants ──────────────────────────────────────────────

const PHASE_ORDER = [
    'pre_game_setup',
    'scoring_vp',
    'scoring_hex',
    'hex_placement_1',
    'spell_window_1',
    'hex_placement_2',
    'challenges',
    'spell_window_2',
    'challenge_game',
    'spell_window_3',
    'board_resolved',
    'spell_window_4',
    'matches_in_progress',
    'round_advance',
    'break',
    'tournament_end'
];

const PHASE_DISPLAY = {
    pre_game_setup:   { name: 'Pre-Game Setup',       icon: ICON_SVGS.settings },
    scoring_vp:       { name: 'Scoring: Victory Points', icon: ICON_SVGS.trophy },
    scoring_hex:      { name: 'Scoring: Hex',         icon: ICON_SVGS.hexagon },
    hex_placement_1:  { name: 'Hex Placement — Game 1', icon: ICON_SVGS.map },
    spell_window_1:   { name: 'Spell Window 1',       icon: ICON_SVGS.sparkles },
    hex_placement_2:  { name: 'Hex Placement — Game 2', icon: ICON_SVGS.map },
    challenges:       { name: 'Challenges Issued',    icon: ICON_SVGS.swords },
    spell_window_2:   { name: 'Spell Window 2',       icon: ICON_SVGS.sparkles },
    challenge_game:   { name: 'Challenge Game',       icon: ICON_SVGS.gamepad2 },
    spell_window_3:   { name: 'Spell Window 3',       icon: ICON_SVGS.sparkles },
    board_resolved:   { name: 'Board Resolved',       icon: ICON_SVGS.shield },
    spell_window_4:   { name: 'Spell Window 4',       icon: ICON_SVGS.sparkles },
    matches_in_progress: { name: 'Matches In Progress', icon: ICON_SVGS.gamepad2 },
    round_advance:    { name: 'Round Advance',        icon: ICON_SVGS.skipForward },
    break:            { name: 'Break',                icon: ICON_SVGS.pause },
    tournament_end:   { name: 'Tournament End',       icon: ICON_SVGS.trophy }
};

/** Phases that auto-advance immediately (no admin interaction needed) */
const AUTO_ADVANCE_PHASES = ['round_advance'];

/**
 * Phases that auto-advance only when all requirements are met. Slot lobby
 * readiness auto-advance is handled per-slot inside recheckRequirements()/
 * advanceSlot(), not through this generic whole-phase mechanism.
 */
const AUTO_ADVANCE_WHEN_MET = [];

/**
 * Match 1 and Match 2 progress independently within 'matches_in_progress'
 * (players don't overlap between the round's two match slots, so there's
 * no reason to force one to fully finish before the other can even start).
 * Each slot walks this same sub-phase sequence on its own.
 */
const SLOT_SUB_PHASES = ['setup', 'lobby', 'playing', 'done'];

const SLOT_SUB_PHASE_DISPLAY = {
    setup:   { name: 'Setup',   icon: ICON_SVGS.settings },
    lobby:   { name: 'Lobby',   icon: ICON_SVGS.gamepad2 },
    playing: { name: 'Playing', icon: ICON_SVGS.gamepad2 },
    done:    { name: 'Done',    icon: ICON_SVGS.circleCheck }
};

/**
 * Up to 4 challenges can now run concurrently during 'challenge_game',
 * exactly analogous to matches_in_progress's Match 1 / Match 2 slots. Each
 * pseudo-slot id below walks the SAME SLOT_SUB_PHASES sequence
 * independently, stored in the SAME gs.currentPhase.slots map
 * matches_in_progress already uses for its slots 1/2 — this never
 * collides, because every phase entry starts with a brand-new currentPhase
 * object (see advancePhase()/loopBack()) and matches_in_progress /
 * challenge_game are never the current phase at the same time. All the
 * generic slot machinery below (getSlotSubPhase, getSlotRequirements,
 * advanceSlot, _getPlayersWhoMustReadyForSlot, getSlotMatchDetails, ...)
 * accepts either a numeric match slot (1, 2) or one of these challenge
 * pseudo-slot ids.
 *
 * The OLD flat single-challenge-in-flight machinery (challengeLobbyState /
 * 'challenge' pseudo-slot / openChallengeLobby / isChallengeLobbyActive /
 * getChallengeLobbyRequirements / forceAllChallengeReady, further below)
 * is kept working UNCHANGED for backward compatibility with any code path
 * still calling it directly, and 'challenge'-tagged queue entries from
 * before this change alias onto challenge1 (see _slotTagMatches).
 */
const CHALLENGE_SLOT_IDS = ['challenge1', 'challenge2', 'challenge3', 'challenge4'];

function _isChallengeSlotId(slot) {
    return typeof slot === 'string' && CHALLENGE_SLOT_IDS.includes(slot);
}

/** True for any pseudo-slot (new 4-slot ids, or the old flat 'challenge' one) that should only match isChallenge===true queue entries. */
function _wantsChallengeMatches(slot) {
    return slot === 'challenge' || _isChallengeSlotId(slot);
}

/**
 * True if a queue entry's raw .slot tag should count toward pseudo-slot
 * `slot`. Exact match, OR the legacy-alias case: matches tagged plain
 * 'challenge' (written before 4-slot concurrency existed, or by the
 * still-untouched flat single-challenge admin-improved-adapter.js flow)
 * count toward challenge1 ONLY — never toward challenge2-4, so an old
 * tournament's single in-flight challenge doesn't ambiguously spread
 * across all 4 new slots.
 */
function _slotTagMatches(matchSlotValue, slot) {
    if (matchSlotValue === slot) return true;
    if (matchSlotValue === 'challenge' && slot === 'challenge1') return true;
    return false;
}

/** Human label for a slot id: "Match 1" / "Challenge 3". */
function _slotLabel(slot) {
    return _isChallengeSlotId(slot) ? `Challenge ${slot.slice('challenge'.length)}` : `Match ${slot}`;
}

/** Phases skipped in normal linear flow (only entered via dedicated methods) */
const SKIP_IN_LINEAR_FLOW = ['break'];

/** Valid loop-back targets from spell windows */
const LOOP_TARGETS = {
    spell_window_3: 'challenge_game',   // Loop back for another challenge game
    spell_window_4: 'challenges'        // Loop back for another challenge round
};

/** Maximum challenge games per round */
const MAX_CHALLENGE_GAMES = 7;

// Match ids we've already warned about for missing .slot tags. getSlotRequirements()
// is called from render loops (potentially on every state update/poll), so this
// dedupes the console.warn per match id instead of spamming it on every re-render.
const _warnedUntaggedSlotMatchIds = new Set();

function _warnUntaggedSlotMatch(m) {
    if (_warnedUntaggedSlotMatchIds.has(m.id)) return;
    _warnedUntaggedSlotMatchIds.add(m.id);
    console.warn(`[PhaseManager] Match ${m.id} has no .slot tag — counted toward BOTH slot 1 and slot 2 (ambiguous, by design — see getSlotRequirements()'s doc comment). Run e2e-cleanup-stale-queue.js to retag or purge stale queue entries.`);
}

// ── PhaseManager class ───────────────────────────────────────────

class PhaseManager {

    /**
     * Player ids in a queue entry, from either stored shape: `playerIds`
     * (manual / imported matches) or `players` objects (auto-generated
     * matches). Breaks have none. Used by the shared-player slot rule and
     * by the admin's "already in a live game" check.
     * @returns {Set<string>}
     */
    static matchPlayerIds(match) {
        const ids = new Set();
        if (!match || match.isBreak) return ids;
        for (const side of (match.teams || match.sides || [])) {
            for (const pid of (side.playerIds || [])) if (pid) ids.add(String(pid));
            for (const p of (side.players || [])) {
                const pid = p && (p.id ?? p.uid);
                if (pid) ids.add(String(pid));
            }
        }
        return ids;
    }

    /**
     * @param {Object} gameState  Shared mutable game state reference
     * @param {Object} deps
     * @param {UIManager}  deps.uiManager
     * @param {TeamManager} deps.teamManager
     * @param {Function}   deps.saveCallback        (triggerBtn?) => Promise<void>
     * @param {Function}   [deps.logActionCallback]  (actionType, category, payload, prev) => void
     * @param {Function}   [deps.onDisplayRefresh]   () => void
     * @param {Function}   [deps.resolveDiscordChannelName]  (slot, sideId) => string|null
     * @param {Function}   [deps.canSave]  () => boolean, false = refuse any state change
     */
    constructor(gameState, {
        uiManager,
        teamManager,
        saveCallback,
        logActionCallback,
        onDisplayRefresh,
        resolveDiscordChannelName,
        canSave
    }) {
        this._gameState = gameState;
        this._ui = uiManager;
        this._teams = teamManager;
        this._save = saveCallback;
        // Optional pre-flight check (admin.html passes () => !window._isOffline).
        // When it returns false the entry points below refuse before mutating
        // anything, so the screen can never run ahead of Firestore (KI-02).
        this._canSave = canSave || (() => true);
        this._logAction = logActionCallback || (() => {});
        this._refresh = onDisplayRefresh || (() => {});
        this._resolveDiscordChannelName = resolveDiscordChannelName || (() => null);

        // Injected later by GodApp (after ResultManager is created)
        this._getPendingHexCount = () => 0;

        // Cached requirements for the current phase
        this._cachedReqs = { items: [], allMet: false };

        // Guard flag to prevent duplicate auto-advance calls
        this._autoAdvancePending = false;

        // Re-entrancy guards: one in-flight advance at a time (a double-click
        // during the save used to re-pass the requirements gate against the
        // previous phase's cached allMet and skip a phase).
        this._advanceInFlight = false;
        this._slotAdvanceInFlight = false;
        this._pendingAutoAdvance = null;

        // ── Hooks (wired by GodApp) ──
        // this._onAwardPoints        — fire when leaving scoring_hex
        // this._onScoringCeremony    — fire when entering scoring_vp
        // this._onSpellPhaseEntered  — fire when admin begins spells
        // this._onRoundStartSpells   — fire at start of round (expire conditions, backup)
        // this._onRoundStartBackup   — fire at start of round
    }

    // ── Legacy phase migration ──────────────────────────────────

    /**
     * Migrate old phase names to new ones. Call once on load.
     * Handles tournaments mid-game with the old phase flow.
     */
    migratePhaseIfNeeded() {
        const gs = this._gameState;
        if (!gs.currentPhase?.name) return false;

        const oldName = gs.currentPhase.name;

        // Ancient single-phase 'matches_in_progress' (from before per-slot
        // tracking existed) happens to share its name with the current
        // slots-based phase — the only way to tell them apart is that the
        // ancient one has no `slots` object yet.
        if (oldName === 'matches_in_progress' && !gs.currentPhase.slots) {
            console.warn('[PhaseManager] Migrating ancient "matches_in_progress" phase to slot-based model');
            gs.currentPhase.slots = { 1: 'playing', 2: 'setup' };
            return true;
        }

        // A tournament caught mid challenge_game the moment 4-slot
        // concurrency shipped has no .slots yet — only the old flat
        // challengeLobbyState. Derive challenge1's sub-phase from it (best
        // effort) and seed challenge2-4 as unused 'setup', rather than
        // losing an in-flight challenge's progress.
        if (oldName === 'challenge_game' && !gs.currentPhase.slots) {
            const queue = gs.gameQueue || [];
            const currentRoundNumber = gs.currentPhase?.roundNumber;
            // Narrow to THIS round's challenges before deriving sub1, same
            // round-scoping policy as getSlotRequirements'/belongsToSlot's
            // (undefined roundNumber counts as "could be this round";
            // anything explicitly tagged for a different round doesn't) —
            // otherwise a stale prior-round challenge entry that was never
            // cleaned up out of the queue could make a fresh round_N
            // challenge_game look like it already has an ongoing/pending
            // challenge when it doesn't.
            const belongsToCurrentRound = m => m.roundNumber === undefined ||
                currentRoundNumber === undefined || m.roundNumber === currentRoundNumber;
            const hasOngoingChallenge = queue.some(m => m.isChallenge === true && m.status === 'ongoing' &&
                belongsToCurrentRound(m));
            const hasPendingChallenge = queue.some(m => m.isChallenge === true &&
                (m.status === 'pending' || m.status === undefined || m.status === 'queued') &&
                belongsToCurrentRound(m));
            let sub1 = 'setup';
            if (hasOngoingChallenge) {
                sub1 = 'playing';
            } else if (gs.currentPhase.challengeLobbyState === 'lobby' || gs.currentPhase.challengeLobbyState === 'ready') {
                sub1 = 'lobby';
            } else if (hasPendingChallenge) {
                sub1 = 'setup';
            }
            console.warn('[PhaseManager] Migrating ancient flat "challenge_game" phase to slot-based model (challenge1)');
            gs.currentPhase.slots = { challenge1: sub1, challenge2: 'setup', challenge3: 'setup', challenge4: 'setup' };
            return true;
        }

        const MIGRATION_MAP = {
            'round_start':           'scoring_vp',
            'challenge_selection':   'challenges',
            'pre_game_instructions': 'match_1_setup',
            'lobby_ready':           'match_1_lobby',
            'scoring_and_placement': 'scoring_vp',
            'spell_phase':           'spell_window_1',
            'round_end':             'round_advance'
        };

        // The six now-retired per-slot linear phase names collapse onto the
        // single 'matches_in_progress' phase + a `slots` object reflecting
        // where the tournament actually was (e.g. mid Match 1 playing, Match
        // 2 not started yet -> {1:'playing', 2:'setup'}).
        const OLD_MATCH_PHASE_SLOTS = {
            'match_1_setup':   { 1: 'setup',   2: 'setup' },
            'match_1_lobby':   { 1: 'lobby',   2: 'setup' },
            'match_1_playing': { 1: 'playing', 2: 'setup' },
            'match_2_setup':   { 1: 'done',    2: 'setup' },
            'match_2_lobby':   { 1: 'done',    2: 'lobby' },
            'match_2_playing': { 1: 'done',    2: 'playing' }
        };

        const resolvedName = MIGRATION_MAP[oldName] || oldName;

        if (OLD_MATCH_PHASE_SLOTS[resolvedName]) {
            console.warn(`[PhaseManager] Migrating phase "${oldName}" → "matches_in_progress" (slots)`);
            gs.currentPhase.name = 'matches_in_progress';
            gs.currentPhase.slots = OLD_MATCH_PHASE_SLOTS[resolvedName];
            return true;
        }

        if (MIGRATION_MAP[oldName]) {
            console.warn(`[PhaseManager] Migrating phase "${oldName}" → "${resolvedName}"`);
            gs.currentPhase.name = resolvedName;
            return true;
        }

        return false;
    }

    // ── Core API ─────────────────────────────────────────────────

    /** Current phase name string, or null */
    getCurrentPhase() {
        return this._gameState.currentPhase?.name || null;
    }

    /** Display name for current phase */
    getCurrentPhaseDisplayName() {
        const phase = this.getCurrentPhase();
        return phase ? (PHASE_DISPLAY[phase]?.name || phase) : '---';
    }

    /** Icon for current phase */
    getCurrentPhaseIcon() {
        const phase = this.getCurrentPhase();
        return phase ? (PHASE_DISPLAY[phase]?.icon || '') : '';
    }

    /** Next phase in sequence (skipping auto-skip phases) */
    getNextPhase() {
        const current = this.getCurrentPhase();
        if (!current) return null;
        return this._getEffectiveNextPhase(current);
    }

    /** Display name for the next phase */
    getNextPhaseDisplayName() {
        const next = this.getNextPhase();
        return next ? (PHASE_DISPLAY[next]?.name || next) : null;
    }

    // ── Phase identity helpers ───────────────────────────────────

    /**
     * Is the current phase a lobby phase? With independent match slots,
     * "lobby" isn't a single whole-tournament phase anymore — true if
     * EITHER slot is currently in its own lobby sub-phase.
     */
    isLobbyPhase(phase) {
        const p = phase || this.getCurrentPhase();
        if (p !== 'matches_in_progress') return false;
        return this.getSlotSubPhase(1) === 'lobby' || this.getSlotSubPhase(2) === 'lobby';
    }

    /** Is the current phase a playing/match-in-progress phase? */
    isPlayingPhase(phase) {
        const p = phase || this.getCurrentPhase();
        if (p === 'challenge_game') return true;
        if (p !== 'matches_in_progress') return false;
        return this.getSlotSubPhase(1) === 'playing' || this.getSlotSubPhase(2) === 'playing';
    }

    /** Is the current phase a spell window? */
    isSpellWindow(phase) {
        const p = phase || this.getCurrentPhase();
        return p && p.startsWith('spell_window');
    }

    /** Is the current phase a match setup phase? */
    isMatchSetup(phase) {
        const p = phase || this.getCurrentPhase();
        if (p === 'challenges') return true;
        if (p !== 'matches_in_progress') return false;
        return this.getSlotSubPhase(1) === 'setup' || this.getSlotSubPhase(2) === 'setup';
    }

    // ── Slot (Match 1 / Match 2) state ───────────────────────────
    //
    // Match 1 and Match 2 progress independently while currentPhase.name
    // is 'matches_in_progress': gameState.currentPhase.slots = { 1: sub,
    // 2: sub }, each sub one of SLOT_SUB_PHASES. round_advance only
    // becomes reachable once both slots reach 'done' (see
    // _calculateRequirements('matches_in_progress') below).

    /** Sub-phase for one slot (1 or 2): 'setup' | 'lobby' | 'playing' | 'done' */
    getSlotSubPhase(slot) {
        return this._gameState.currentPhase?.slots?.[slot] || 'setup';
    }

    /** {name, icon} for a slot's current sub-phase, e.g. "Match 1 — Lobby" */
    getSlotDisplayInfo(slot) {
        const sub = this.getSlotSubPhase(slot);
        const info = SLOT_SUB_PHASE_DISPLAY[sub] || SLOT_SUB_PHASE_DISPLAY.setup;
        return { name: `${_slotLabel(slot)} — ${info.name}`, icon: info.icon, subPhase: sub };
    }

    isSlotLobby(slot) {
        const expectedPhase = _isChallengeSlotId(slot) ? 'challenge_game' : 'matches_in_progress';
        return this.getCurrentPhase() === expectedPhase && this.getSlotSubPhase(slot) === 'lobby';
    }

    isSlotPlaying(slot) {
        const expectedPhase = _isChallengeSlotId(slot) ? 'challenge_game' : 'matches_in_progress';
        return this.getCurrentPhase() === expectedPhase && this.getSlotSubPhase(slot) === 'playing';
    }

    /** Are both match slots done? (the gate for leaving matches_in_progress) */
    bothSlotsDone() {
        return this.getSlotSubPhase(1) === 'done' && this.getSlotSubPhase(2) === 'done';
    }

    /**
     * Are all 4 challenge slots done (or never used this challenge_game
     * entry)? Mirrors bothSlotsDone(), but unlike Match 1/2 (mandatory
     * every round), 0-4 challenge slots being in play is legitimate — an
     * untouched slot (still 'setup', nothing ever assigned to it) doesn't
     * block leaving challenge_game.
     */
    allChallengeSlotsDone() {
        return CHALLENGE_SLOT_IDS.every(id => {
            const sub = this.getSlotSubPhase(id);
            return sub === 'done' || (sub === 'setup' && this.getSlotMatchDetails(id).length === 0);
        });
    }

    /**
     * Initialize phase for a tournament that has no currentPhase yet.
     * Called when admin transitions tournament status to 'playing'.
     */
    initializePhase() {
        const gs = this._gameState;
        if (gs.currentPhase) return;

        gs.currentPhase = {
            name: 'pre_game_setup',
            roundNumber: 0,
            startedAt: new Date().toISOString()
        };

        // Initialize break settings if not present
        if (!gs.breakSettings) {
            gs.breakSettings = {
                intervalRounds: 2,
                roundsSinceLastBreak: 0,
                lastBreakAt: null
            };
        }
    }

    /** True when a state change may proceed; shows the error and returns false otherwise. */
    _refuseIfOffline() {
        if (this._canSave()) return false;
        this._ui?.showStatus('You are offline: nothing was changed. Wait for the connection, then try again.', 'error');
        return true;
    }

    /**
     * Advance to the next phase.
     * @param {boolean} force  Skip requirements check (emergency override)
     * @returns {Promise<boolean>}  true if advanced
     */
    async advancePhase(force = false) {
        if (this._refuseIfOffline()) return false;
        if (this._advanceInFlight) return false;
        this._advanceInFlight = true;
        try {
            return await this._advancePhaseInner(force);
        } finally {
            this._advanceInFlight = false;
            // Auto-advance (round_advance) runs AFTER the guard is released
            // so its recursive advancePhase() call isn't swallowed by it.
            const auto = this._pendingAutoAdvance;
            this._pendingAutoAdvance = null;
            if (auto) await this._handleAutoAdvance(auto);
        }
    }

    /** Body of advancePhase — only ever called via the guarded wrapper above. */
    async _advancePhaseInner(force = false) {
        const gs = this._gameState;
        const current = this.getCurrentPhase();
        if (!current) {
            this._ui.showStatus('No active phase. Load a tournament first.', 'warning');
            return false;
        }

        if (current === 'tournament_end') {
            this._ui.showStatus('Tournament has ended. Cannot advance further.', 'warning');
            return false;
        }

        // Requirements gate — computed FRESH, never from _cachedReqs (the
        // cache can still describe the previous phase mid-save).
        if (!force) {
            const items = this._calculateRequirements(current);
            const allMet = items.length === 0 || items.every(r => r.met);
            if (!allMet) {
                this._ui.showStatus('Requirements not met. Use force advance to override.', 'warning');
                return false;
            }
        }

        const nextPhase = this._getEffectiveNextPhase(current);
        if (!nextPhase) {
            this._ui.showStatus('No next phase available.', 'warning');
            return false;
        }

        // Break interval check: when advancing into the matches segment, auto-insert break if due
        if (nextPhase === 'matches_in_progress' && this._isBreakDue()) {
            // This returns before the exit hooks below, and the break returns
            // to matches_in_progress rather than back here — so finalize the
            // spell window now or its manual log entries are orphaned.
            // gs.currentPhase still names the spell window, so the default
            // phaseContext attributes them correctly.
            if (this.isSpellWindow(current)) await this._clearSpellPhaseState();
            await this._autoInsertBreak('matches_in_progress');
            return true;
        }

        // ── Round number logic ──
        let newRound = gs.currentPhase?.roundNumber || 0;
        if (current === 'pre_game_setup' || current === 'round_advance') {
            newRound += 1;
        }

        // ── Preserve challenge game counter across phases within a round ──
        let challengeGamesPlayed = gs.currentPhase?.challengeGamesPlayed || 0;

        // Reset challenge counter at start of new round
        if (current === 'pre_game_setup' || current === 'round_advance') {
            challengeGamesPlayed = 0;
        }

        // Increment counter when entering challenge_game via linear flow
        // (loopBack from spell_window_3 handles its own increment separately)
        if (nextPhase === 'challenge_game') {
            challengeGamesPlayed++;
        }

        // ── Phase exit hooks ──

        // Award hex territory points when leaving scoring_hex (skip round 1 — no previous round)
        if (current === 'scoring_hex' && this._onAwardPoints && newRound > 1) {
            this._onAwardPoints();
        }

        // Clear spell phase state when leaving any spell window
        if (this.isSpellWindow(current)) {
            await this._clearSpellPhaseState();
        }

        // Increment break interval counter when completing a round
        if (current === 'round_advance' && gs.breakSettings) {
            gs.breakSettings.roundsSinceLastBreak =
                (gs.breakSettings.roundsSinceLastBreak || 0) + 1;
        }

        const previousPhase = { ...gs.currentPhase };

        // ── Update gameState ──
        gs.currentPhase = {
            name: nextPhase,
            roundNumber: newRound,
            startedAt: new Date().toISOString(),
            challengeGamesPlayed: challengeGamesPlayed
        };

        // ── Phase enter hooks ──

        // Match 1 and Match 2 start out independently in their own 'setup'
        // sub-phase; each progresses on its own via advanceSlot() from here on.
        if (nextPhase === 'matches_in_progress') {
            gs.currentPhase.slots = { 1: 'setup', 2: 'setup' };
        }

        // Same for challenge_game's 4 concurrent challenge slots — each
        // starts unused ('setup') and only gets populated as challenges
        // are assigned to it (see advanceSlot()/getSlotRequirements()).
        if (nextPhase === 'challenge_game') {
            gs.currentPhase.slots = { challenge1: 'setup', challenge2: 'setup', challenge3: 'setup', challenge4: 'setup' };
        }

        // Scoring ceremony when entering scoring_vp (skip round 1 — nothing to celebrate)
        if (nextPhase === 'scoring_vp' && this._onScoringCeremony && newRound > 1) {
            this._onScoringCeremony();
        }

        // Round start hooks (expire conditions, auto-backup)
        if (nextPhase === 'scoring_vp' && newRound > 0) {
            if (this._onRoundStartSpells) this._onRoundStartSpells();
        }

        // Digital spells (tournament Spells: On): the spell turns start on
        // their own when a spell window opens — no "Begin Spells" click.
        // Runs only on the client that advanced the phase, so two open
        // admin tabs can't both (re)start the turn order. Physical spells
        // (Off): nothing to start; the admin logs used spells in the Spell Log.
        if (this.isSpellWindow(nextPhase) && gs.spellsActive === true && this._onSpellPhaseEntered) {
            this._onSpellPhaseEntered();
        }

        // Keep top-level status in sync
        if (nextPhase !== 'pre_game_setup' && nextPhase !== 'tournament_end') {
            if (gs.status !== 'playing') gs.status = 'playing';
        }
        if (nextPhase === 'tournament_end') {
            gs.status = 'finished';
        }

        // Persist. A refused save (stale stateVersion: another page moved
        // the tournament on) means nothing changed on the server; the next
        // snapshot puts this page right.
        if ((await this._save()) === false) {
            this._ui.showStatus('Phase not changed: the tournament changed on another device. Check the phase and try again.', 'warning');
            return false;
        }

        // Log
        this._logAction('phase_advanced', 'phase', {
            fromPhase: current,
            toPhase: nextPhase,
            roundNumber: newRound,
            forced: !!force
        }, { currentPhase: previousPhase, status: this._gameState.status });

        if (force) {
            this._ui.showStatus(
                `Phase force-advanced to ${PHASE_DISPLAY[nextPhase]?.name || nextPhase}`,
                'warning'
            );
        } else {
            this._ui.showStatus(
                `Phase: ${PHASE_DISPLAY[nextPhase]?.name || nextPhase} (Round ${newRound})`,
                'success'
            );
        }

        // Auto-advance (round_advance) is deferred to the wrapper's finally
        // block so it runs after the in-flight guard is released.
        if (AUTO_ADVANCE_PHASES.includes(nextPhase)) {
            this._pendingAutoAdvance = nextPhase;
        }

        this.recheckRequirements();
        this.renderPhaseIndicator();
        return true;
    }

    // ── Spell Window Control ────────────────────────────────────

    /**
     * Begin the spell casting phase during a spell window.
     * Called by admin when they want teams to cast spells.
     * Can only be called during spell_window_* phases.
     */
    async beginSpells() {
        const phase = this.getCurrentPhase();
        if (!this.isSpellWindow(phase)) {
            this._ui.showStatus('Can only begin spells during a spell window.', 'warning');
            return;
        }

        if (this._onSpellPhaseEntered) {
            this._onSpellPhaseEntered();
            await this._save();
            this.recheckRequirements();
            this.renderPhaseIndicator();
            this._ui.showStatus('Spell phase started! Teams can now cast spells.', 'success');
        }
    }

    /**
     * Clear spell phase active state (called when leaving a spell window).
     * @param {{name?: string, roundNumber?: number}} [phaseContext] The phase
     *   the spell-log entries should be attributed to. Defaults to
     *   gs.currentPhase, which is correct for callers that clear BEFORE
     *   reassigning currentPhase; setPhaseDirect() clears afterwards and must
     *   pass its captured previousPhase.
     */
    async _clearSpellPhaseState(phaseContext) { // eslint-disable-line no-unused-vars
        const gs = this._gameState;

        // The manual spell log (admin-improved-adapter.js addSpellLogEntry)
        // writes its spell_used_manual entry the moment the admin adds it,
        // so nothing is flushed here: the window's list is only cleared.
        gs.spellWindowLog = null;

        if (gs.spellPhase?.isActive) {
            gs.spellPhase.isActive = false;
        }
    }

    // ── Challenge Game Loop ─────────────────────────────────────

    /**
     * Loop back from the current spell window to its loop target.
     * Only valid from spell_window_3 (→ challenge_game) and
     * spell_window_4 (→ challenges).
     * @returns {Promise<boolean>}
     */
    async loopBack() {
        if (this._refuseIfOffline()) return false;
        const current = this.getCurrentPhase();
        const target = LOOP_TARGETS[current];

        if (!target) {
            this._ui.showStatus('Cannot loop from this phase.', 'warning');
            return false;
        }

        const gs = this._gameState;
        const previousPhase = { ...gs.currentPhase };
        let challengeGamesPlayed = gs.currentPhase?.challengeGamesPlayed || 0;

        // Challenge game loop: check max, then increment for the next game
        if (current === 'spell_window_3') {
            // challengeGamesPlayed = games already played (including the one just finished)
            // Block if we've already played the max
            if (challengeGamesPlayed >= MAX_CHALLENGE_GAMES) {
                this._ui.showStatus(
                    `Maximum ${MAX_CHALLENGE_GAMES} challenge games per round reached.`,
                    'warning'
                );
                return false;
            }
            // Counter will be incremented by advancePhase when entering challenge_game next
            // But since loopBack sets phase directly (not via advancePhase),
            // we must increment here
            challengeGamesPlayed++;
        }

        // Challenge phase loop: reset game counter for new cycle
        if (current === 'spell_window_4') {
            challengeGamesPlayed = 0;
        }

        // Clear spell phase state before looping
        await this._clearSpellPhaseState();

        gs.currentPhase = {
            name: target,
            roundNumber: gs.currentPhase?.roundNumber || 0,
            startedAt: new Date().toISOString(),
            challengeGamesPlayed: challengeGamesPlayed
        };

        // Looping back into challenge_game (from spell_window_3) resets all
        // 4 challenge slots fresh, same as advancePhase()'s linear entry.
        if (target === 'challenge_game') {
            gs.currentPhase.slots = { challenge1: 'setup', challenge2: 'setup', challenge3: 'setup', challenge4: 'setup' };
        }

        if ((await this._save()) === false) {
            this._ui.showStatus('Phase not changed: the tournament changed on another device. Check the phase and try again.', 'warning');
            return false;
        }

        this._logAction('phase_loop', 'phase', {
            fromPhase: current,
            toPhase: target,
            challengeGamesPlayed: challengeGamesPlayed,
            roundNumber: gs.currentPhase.roundNumber
        }, { currentPhase: previousPhase });

        this._ui.showStatus(
            `Looped back to ${PHASE_DISPLAY[target]?.name || target}`,
            'info'
        );

        this.recheckRequirements();
        this.renderPhaseIndicator();
        return true;
    }

    /**
     * Can the current phase loop back?
     * @returns {{ canLoop: boolean, target: string|null, label: string|null }}
     */
    getLoopInfo() {
        const current = this.getCurrentPhase();
        const target = LOOP_TARGETS[current];
        if (!target) return { canLoop: false, target: null, label: null };

        const gs = this._gameState;
        const gamesPlayed = gs.currentPhase?.challengeGamesPlayed || 0;

        if (current === 'spell_window_3' && gamesPlayed >= MAX_CHALLENGE_GAMES) {
            return { canLoop: false, target, label: `Max ${MAX_CHALLENGE_GAMES} challenge games reached` };
        }

        const targetName = PHASE_DISPLAY[target]?.name || target;
        if (current === 'spell_window_3') {
            return { canLoop: true, target, label: `\u{1F501} Loop to ${targetName} (${gamesPlayed + 1}/${MAX_CHALLENGE_GAMES})` };
        }
        return { canLoop: true, target, label: `\u{1F504} Loop to ${targetName}` };
    }

    // ── Break System ────────────────────────────────────────────

    /**
     * Insert a break. Saves the current phase as returnToPhase.
     */
    async insertBreak() {
        const gs = this._gameState;
        const current = this.getCurrentPhase();
        if (!current || current === 'break' || current === 'tournament_end') {
            this._ui.showStatus('Cannot insert break in current state.', 'warning');
            return;
        }

        const previousPhase = { ...gs.currentPhase };
        gs.currentPhase = {
            name: 'break',
            roundNumber: gs.currentPhase?.roundNumber || 0,
            startedAt: new Date().toISOString(),
            returnToPhase: current,
            // Preserve each slot's progress across the break — a break taken
            // mid-match (e.g. Match 1 playing, Match 2 still in lobby), or
            // mid-challenge (some of the 4 challenge slots further along
            // than others), must resume exactly where it was, not reset
            // every slot to setup.
            returnSlots: (current === 'matches_in_progress' || current === 'challenge_game')
                ? { ...previousPhase.slots } : undefined,
            challengeGamesPlayed: gs.currentPhase?.challengeGamesPlayed || 0
        };

        await this._save();
        this._logAction('break_started', 'phase', {
            fromPhase: current,
            roundNumber: gs.currentPhase.roundNumber
        }, { currentPhase: previousPhase, status: this._gameState.status });

        this._ui.showStatus('Break started.', 'info');
        this.recheckRequirements();
        this.renderPhaseIndicator();
    }

    /**
     * End break and return to the interrupted phase.
     */
    async endBreak() {
        const gs = this._gameState;
        if (gs.currentPhase?.name !== 'break') return;

        const returnTo = gs.currentPhase.returnToPhase || 'scoring_vp';
        const returnSlots = gs.currentPhase.returnSlots;
        const challengeGamesPlayed = gs.currentPhase.challengeGamesPlayed || 0;
        const previousPhase = { ...gs.currentPhase };

        // Reset break interval counter. The 2-minute floor only guards
        // MANUAL breaks: a misclicked Insert Break + immediate End Break must
        // not silently cancel the next scheduled auto-break. An auto-inserted
        // break always resets — otherwise the counter stays at/above the
        // interval and the break re-fires on the very next round advance.
        const breakLastedMs = Date.now() - (Date.parse(gs.currentPhase.startedAt) || 0);
        const counterReset = !!gs.breakSettings &&
            (gs.currentPhase.autoInserted === true || breakLastedMs >= 2 * 60 * 1000);
        if (counterReset) {
            gs.breakSettings.roundsSinceLastBreak = 0;
            gs.breakSettings.lastBreakAt = new Date().toISOString();
        }

        gs.currentPhase = {
            name: returnTo,
            roundNumber: gs.currentPhase?.roundNumber || 0,
            startedAt: new Date().toISOString(),
            challengeGamesPlayed: challengeGamesPlayed
        };
        if ((returnTo === 'matches_in_progress' || returnTo === 'challenge_game') && returnSlots) {
            gs.currentPhase.slots = returnSlots;
        }

        await this._save();
        this._logAction('break_ended', 'phase', {
            toPhase: returnTo,
            roundNumber: gs.currentPhase.roundNumber,
            counterReset
        }, { currentPhase: previousPhase, status: this._gameState.status });

        this._ui.showStatus('Break ended.', 'success');
        this.recheckRequirements();
        this.renderPhaseIndicator();
    }

    // ── Break Interval System ──────────────────────────────────────

    _isBreakDue() {
        const s = this._gameState.breakSettings;
        if (!s || !s.intervalRounds || s.intervalRounds <= 0) return false;
        return (s.roundsSinceLastBreak || 0) >= s.intervalRounds;
    }

    async _autoInsertBreak(returnToPhase) {
        const gs = this._gameState;
        const previousPhase = { ...gs.currentPhase };

        gs.currentPhase = {
            name: 'break',
            roundNumber: gs.currentPhase?.roundNumber || 0,
            startedAt: new Date().toISOString(),
            returnToPhase: returnToPhase,
            autoInserted: true,
            // This path only fires when advancing INTO a fresh matches_in_progress
            // (see the call site's `nextPhase === 'matches_in_progress'` guard) —
            // no match slots exist yet. Explicitly seed 'setup' (rather than
            // leaving returnSlots undefined) so endBreak() writes a clean
            // { 1: 'setup', 2: 'setup' } instead of letting Firestore's merge
            // leave the previous round's stale 'done' slots in place (bug #0).
            returnSlots: returnToPhase === 'matches_in_progress' ? { 1: 'setup', 2: 'setup' } : undefined,
            challengeGamesPlayed: gs.currentPhase?.challengeGamesPlayed || 0
        };

        await this._save();
        this._logAction('break_auto_inserted', 'phase', {
            fromPhase: previousPhase.name,
            returnToPhase: returnToPhase,
            roundsSinceLastBreak: gs.breakSettings?.roundsSinceLastBreak || 0,
            intervalRounds: gs.breakSettings?.intervalRounds || 0,
            roundNumber: gs.currentPhase.roundNumber
        }, { currentPhase: previousPhase, status: this._gameState.status });

        this._ui.showStatus(
            `Automatic break \u2014 ${gs.breakSettings?.roundsSinceLastBreak || 0} rounds since last break.`,
            'info'
        );
        this.recheckRequirements();
        this.renderPhaseIndicator();
    }

    openBreakSettings() {
        const gs = this._gameState;
        const modal = document.getElementById('breakSettingsModal');
        if (!modal) return;

        const input = document.getElementById('breakIntervalInput');
        if (input) input.value = gs.breakSettings?.intervalRounds ?? 2;

        const counterEl = document.getElementById('roundsSinceBreak');
        if (counterEl) counterEl.textContent = gs.breakSettings?.roundsSinceLastBreak ?? 0;

        modal.style.display = 'flex';
    }

    closeBreakSettings() {
        const modal = document.getElementById('breakSettingsModal');
        if (modal) modal.style.display = 'none';
    }

    async saveBreakSettings(triggerBtn) {
        const gs = this._gameState;
        const input = document.getElementById('breakIntervalInput');
        const newInterval = parseInt(input?.value) || 0;

        if (!gs.breakSettings) {
            gs.breakSettings = { intervalRounds: 0, roundsSinceLastBreak: 0, lastBreakAt: null };
        }

        const prev = gs.breakSettings.intervalRounds;
        gs.breakSettings.intervalRounds = Math.max(0, newInterval);

        await this._save(triggerBtn);
        this._logAction('break_settings_changed', 'admin', {
            intervalRounds: gs.breakSettings.intervalRounds,
            previousInterval: prev
        }, { intervalRounds: prev });

        this.closeBreakSettings();
        this._ui.showStatus(
            newInterval > 0
                ? `Break every ${newInterval} round(s).`
                : 'Automatic breaks disabled.',
            'success'
        );
        this.renderPhaseIndicator();
    }

    async resetBreakCounter() {
        const gs = this._gameState;
        if (!gs.breakSettings) return;
        gs.breakSettings.roundsSinceLastBreak = 0;
        await this._save();
        this._ui.showStatus('Break counter reset to 0.', 'success');
        this.renderPhaseIndicator();

        const counterEl = document.getElementById('roundsSinceBreak');
        if (counterEl) counterEl.textContent = '0';
    }

    async skipNextBreak() {
        const gs = this._gameState;
        if (!gs.breakSettings) return;
        const prevCounter = gs.breakSettings.roundsSinceLastBreak;
        gs.breakSettings.roundsSinceLastBreak = 0;
        await this._save();
        this._logAction('break_skipped', 'admin', {
            intervalRounds: gs.breakSettings.intervalRounds
        }, { roundsSinceLastBreak: prevCounter });
        this._ui.showStatus('Next scheduled break will be skipped.', 'info');
        this.renderPhaseIndicator();
    }

    /**
     * End the tournament immediately. Direct jump to tournament_end.
     */
    async endTournament() {
        const gs = this._gameState;
        const current = this.getCurrentPhase();
        if (!current || current === 'tournament_end') return;

        const previousPhase = { ...gs.currentPhase };
        gs.currentPhase = {
            name: 'tournament_end',
            roundNumber: gs.currentPhase?.roundNumber || 0,
            startedAt: new Date().toISOString()
        };
        gs.status = 'finished';

        // Spell/casting state must not survive into the archived tournament.
        // currentPhase is already tournament_end here, so attribute any
        // spell-log entries to the window we just left (same as setPhaseDirect).
        await this._clearSpellPhaseState(previousPhase);

        await this._save();
        this._logAction('phase_advanced', 'phase', {
            fromPhase: current,
            toPhase: 'tournament_end',
            tournamentEnded: true,
            roundNumber: gs.currentPhase.roundNumber
        }, { currentPhase: previousPhase, status: 'playing' });

        this._ui.showStatus('Tournament ended.', 'info');
        this.recheckRequirements();
        this.renderPhaseIndicator();
    }

    /**
     * God-mode corrector: set the phase directly (any phase, any round).
     * The flow deliberately has no back button — this is the logged escape
     * hatch for recovering from misclicks and desyncs.
     */
    async setPhaseDirect({ name, roundNumber, slots }) {
        if (this._refuseIfOffline()) return false;
        const gs = this._gameState;
        if (!PHASE_ORDER.includes(name)) {
            this._ui.showStatus(`Unknown phase: ${name}`, 'error');
            return false;
        }
        const previousPhase = { ...gs.currentPhase };
        gs.currentPhase = {
            name,
            roundNumber: Math.max(0, parseInt(roundNumber, 10) || 0),
            startedAt: new Date().toISOString(),
            challengeGamesPlayed: 0
        };
        if (name === 'matches_in_progress') {
            gs.currentPhase.slots = slots || { 1: 'setup', 2: 'setup' };
        } else if (name === 'challenge_game') {
            gs.currentPhase.slots = slots || { challenge1: 'setup', challenge2: 'setup', challenge3: 'setup', challenge4: 'setup' };
        }
        if (name === 'tournament_end') gs.status = 'finished';
        else if (name !== 'pre_game_setup' && gs.status !== 'playing') gs.status = 'playing';

        // Spell/casting state must not leak into a phase that didn't start it.
        // currentPhase is already the destination here, so attribute any
        // spell-log entries to the window we just left.
        await this._clearSpellPhaseState(previousPhase);

        if ((await this._save()) === false) {
            this._ui.showStatus('Phase not changed: the tournament changed on another device. Check the phase and try again.', 'warning');
            return false;
        }
        this._logAction('phase_set_manual', 'admin', {
            fromPhase: previousPhase.name || null,
            toPhase: name,
            roundNumber: gs.currentPhase.roundNumber
        }, { currentPhase: previousPhase });

        this._ui.showStatus(
            `Phase set to ${PHASE_DISPLAY[name]?.name || name} (Round ${gs.currentPhase.roundNumber})`,
            'warning'
        );
        this.recheckRequirements();
        this.renderPhaseIndicator();
        return true;
    }

    // ── Requirements ─────────────────────────────────────────────

    recheckRequirements() {
        const phase = this.getCurrentPhase();
        if (!phase) {
            this._cachedReqs = { items: [], allMet: false };
            return;
        }
        const items = this._calculateRequirements(phase);
        this._cachedReqs = {
            items,
            allMet: items.length === 0 || items.every(r => r.met)
        };

        // Auto-advance lobby phases when all players are ready
        if (AUTO_ADVANCE_WHEN_MET.includes(phase) && this._cachedReqs.allMet && !this._autoAdvancePending) {
            this._autoAdvancePending = true;
            setTimeout(async () => {
                if (this.getCurrentPhase() === phase) {
                    await this.advancePhase();
                }
                this._autoAdvancePending = false;
            }, 100);
        }

        // Match slots auto-advance independently: each slot's own lobby ->
        // playing fires as soon as THAT slot's players are ready, regardless
        // of where the other slot currently is.
        if (phase === 'matches_in_progress') {
            [1, 2].forEach(slot => {
                if (this.getSlotSubPhase(slot) !== 'lobby') return;
                const guardKey = slot === 1 ? '_autoAdvanceSlot1Pending' : '_autoAdvanceSlot2Pending';
                if (this[guardKey]) return;
                if (!this.getSlotRequirements(slot).every(r => r.met)) return;
                this[guardKey] = true;
                setTimeout(async () => {
                    if (this.getSlotSubPhase(slot) === 'lobby') {
                        await this.advanceSlot(slot, false, { auto: true });
                    }
                    this[guardKey] = false;
                }, 100);
            });
        }

        // Challenge slots auto-advance independently, same pattern as
        // match slots — each of the (up to) 4 concurrent challenges fires
        // its own lobby -> playing the moment THAT slot's players are
        // ready, regardless of where the other challenge slots are.
        if (phase === 'challenge_game') {
            CHALLENGE_SLOT_IDS.forEach(id => {
                if (this.getSlotSubPhase(id) !== 'lobby') return;
                const guardKey = `_autoAdvanceSlot_${id}_Pending`;
                if (this[guardKey]) return;
                if (!this.getSlotRequirements(id).every(r => r.met)) return;
                this[guardKey] = true;
                setTimeout(async () => {
                    if (this.getSlotSubPhase(id) === 'lobby') {
                        await this.advanceSlot(id, false, { auto: true });
                    }
                    this[guardKey] = false;
                }, 100);
            });
        }

        // Challenge lobby auto-advances the same way: 'lobby' -> 'ready'
        // (not a Start yet — mirrors slots' lobby->playing, where the admin
        // still clicks Start on the actual match afterward) the moment
        // everyone's ready.
        if (phase === 'challenge_game' && this.isChallengeLobbyActive() && !this._autoAdvanceChallengeLobbyPending) {
            if (this.getChallengeLobbyRequirements().every(r => r.met)) {
                this._autoAdvanceChallengeLobbyPending = true;
                setTimeout(async () => {
                    if (this.isChallengeLobbyActive()) {
                        this._gameState.currentPhase.challengeLobbyState = 'ready';
                        if ((await this._save(undefined, { auto: true })) !== false) {
                            this._ui.showStatus('Challenge lobby ready — start the match.', 'success');
                        }
                        this.recheckRequirements();
                        this.renderPhaseIndicator();
                    }
                    this._autoAdvanceChallengeLobbyPending = false;
                }, 100);
            }
        }
    }

    getPhaseRequirements() {
        return this._cachedReqs;
    }

    /**
     * Requirements for one match slot's current sub-phase (setup/lobby/
     * playing/done). Mirrors the old per-phase match_N_setup/lobby/playing
     * logic, generalized by slot and filtered to that slot's own queue
     * entries (entry.slot === slot).
     *
     * Tagged entries (entry.slot set) are trusted for the slot number, but
     * ONLY for the round they were tagged for (entry.roundNumber undefined,
     * or equal to the round in progress) — otherwise a match tagged "slot 2"
     * in a long-past round that was left pending/ongoing and never resolved
     * would block every future round's slot 2 forever.
     *
     * Untagged entries (created before slot tagging existed, or via a path
     * that never tags — e.g. god.html's match creation has no tagging step
     * at all) count for either slot — safer than silently hiding a real
     * match — but ONLY if they were created at/after the CURRENT round's
     * matches phase began (entry.createdAt >= currentPhase.startedAt).
     * Checking "roundNumber is undefined" alone is NOT a safe stand-in for
     * "created this round": it's true forever for legacy leftovers with no
     * roundNumber field at all, so it would let an indefinitely-growing
     * pool of untagged matches count as pending for every future round
     * forever — a slot could never reach 'done' (see TODO.md's "match slot
     * never reaches done" writeup: ~61 leftover queued matches from before
     * slot-tagging existed kept a round from ever reaching round_advance).
     * Comparing createdAt against the CURRENT phase's startedAt correctly
     * lets genuinely-ambiguous matches created THIS round still count for
     * both slots (preserving the safe-by-default behavior for new
     * ambiguous cases) while excluding anything older. This deliberately
     * accepts a narrower risk (a single untagged match created this round
     * could double-satisfy both slots) in exchange for avoiding the much
     * more common stuck-forever failure — mirrors
     * admin-improved-adapter.js's `_belongsToCurrentSlot`, which applies
     * the identical gate for the identical reason; keep both in sync if
     * this policy ever changes. A console.warn (deduped per match id, see
     * _warnUntaggedSlotMatch above) fires the first time each untagged
     * match is encountered, for dev visibility into the ambiguity.
     */
    /**
     * Predicate: does queue entry `m` belong to `slot` this round? Tagged
     * entries by their slot/round tag; untagged ones only if created since
     * the current phase began (they then count for EVERY slot of their kind).
     */
    _belongsToSlotFn(slot, { warn = false } = {}) {
        const gs = this._gameState;
        const currentRoundNumber = gs.currentPhase?.roundNumber;
        const phaseStartedAt = gs.currentPhase?.startedAt;
        const wantChallenge = _isChallengeSlotId(slot);
        return m => {
            if (m.isBreak) return false;
            if (wantChallenge ? m.isChallenge !== true : m.isChallenge === true) return false;
            if (m.slot !== undefined) {
                return _slotTagMatches(m.slot, slot) &&
                    (m.roundNumber === undefined || m.roundNumber === currentRoundNumber);
            }
            if (!m.createdAt || !phaseStartedAt) return false;
            if (m.createdAt >= phaseStartedAt) {
                if (warn) _warnUntaggedSlotMatch(m);
                return true;
            }
            return false;
        };
    }

    /** Player ids in a slot's not-yet-completed matches. */
    _slotActivePlayerIds(slot) {
        const belongs = this._belongsToSlotFn(slot);
        const ids = new Set();
        for (const m of (this._gameState.gameQueue || [])) {
            if (!belongs(m) || m.status === 'completed') continue;
            PhaseManager.matchPlayerIds(m).forEach(id => ids.add(id));
        }
        return ids;
    }

    /**
     * Shared-player rule: a slot may open its lobby only when none of its
     * players is in another slot (of the same kind) that is in its lobby or
     * playing stage, or in any live match outside this slot. With 5 teams x
     * 2 players Match 1 and Match 2 share everyone, so Match 2 waits for
     * Match 1; slots with disjoint players still run in parallel.
     * @returns {Array<{slot: (number|string|null), label: string}>} what blocks
     *          this slot; empty when it may open its lobby.
     */
    getSlotPlayerConflicts(slot) {
        const gs = this._gameState;
        const mine = this._slotActivePlayerIds(slot);
        if (mine.size === 0) return [];
        const shares = ids => [...ids].some(id => mine.has(id));
        const blockers = [];

        const siblings = _isChallengeSlotId(slot) ? CHALLENGE_SLOT_IDS : [1, 2];
        for (const other of siblings) {
            if (String(other) === String(slot)) continue;
            const sub = this.getSlotSubPhase(other);
            if (sub !== 'lobby' && sub !== 'playing') continue;
            if (shares(this._slotActivePlayerIds(other))) {
                blockers.push({ slot: other, label: `${_slotLabel(other)} (${sub === 'lobby' ? 'in its lobby' : 'being played'})` });
            }
        }

        // Live matches outside this slot (e.g. a stray match started from
        // elsewhere) block too, unless already covered by a sibling above.
        const belongs = this._belongsToSlotFn(slot);
        const blockedSlots = new Set(blockers.map(b => String(b.slot)));
        const liveElsewhere = (gs.gameQueue || []).filter(m =>
            m.status === 'ongoing' && !m.isBreak && !belongs(m) &&
            !siblings.some(s => blockedSlots.has(String(s)) && this._belongsToSlotFn(s)(m)) &&
            shares(PhaseManager.matchPlayerIds(m)));
        liveElsewhere.forEach(m => blockers.push({
            slot: null,
            label: `live match ${m.matchNumber ? '#' + m.matchNumber : ''}`.trim()
        }));
        return blockers;
    }

    getSlotRequirements(slot) {
        const gs = this._gameState;
        const queue = gs.gameQueue || [];
        const sub = this.getSlotSubPhase(slot);
        const wantChallenge = _isChallengeSlotId(slot);
        const noun = wantChallenge ? 'challenge' : 'match';
        const plural = wantChallenge ? 'challenges' : 'matches';

        const belongsToSlot = this._belongsToSlotFn(slot, { warn: true });
        const pendingMatches = () => queue.filter(m => belongsToSlot(m) &&
            (m.status === 'pending' || m.status === undefined || m.status === 'queued'));
        const ongoingMatches = () => queue.filter(m => belongsToSlot(m) && m.status === 'ongoing');

        switch (sub) {
            case 'setup': {
                const pending = pendingMatches();
                const reqs = [{
                    label: pending.length > 0
                        ? `${pending.length} ${pending.length !== 1 ? plural : noun} queued`
                        : `Create a ${noun} for ${_slotLabel(slot)}`,
                    met: pending.length > 0
                }];
                if (pending.length > 0) {
                    const blockers = this.getSlotPlayerConflicts(slot);
                    if (blockers.length > 0) {
                        reqs.push({
                            label: `Waiting for ${blockers.map(b => b.label).join(', ')}: same players`,
                            met: false
                        });
                    }
                }
                return reqs;
            }

            case 'lobby': {
                const lobbyReady = gs.lobbyReady || {};
                const mustReady = this._getPlayersWhoMustReadyForSlot(slot);

                if (mustReady.length === 0) {
                    return [{ label: 'No players need to ready up', met: true }];
                }
                const needLobby = this.lobbyConfirmRequired();

                const lobbyCount = mustReady.filter(uid => {
                    const r = lobbyReady[uid];
                    return r?.gameLobby === true || r?.ready === true;
                }).length;
                const discordCount = mustReady.filter(uid => {
                    const r = lobbyReady[uid];
                    return r?.discord === true || r?.ready === true;
                }).length;

                return [
                    ...(needLobby ? [{ label: `Game lobby: ${lobbyCount}/${mustReady.length}`, met: lobbyCount === mustReady.length }] : []),
                    { label: `Discord: ${discordCount}/${mustReady.length}`, met: discordCount === mustReady.length }
                ];
            }

            case 'playing': {
                const ongoing = ongoingMatches();
                const pending = pendingMatches();
                const hasStarted = queue.some(m => belongsToSlot(m) &&
                    (m.status === 'ongoing' || m.status === 'completed'));

                if (!hasStarted) {
                    return [{ label: `Start the ${noun} first`, met: false }];
                }
                const reqs = [];
                if (ongoing.length > 0) {
                    reqs.push({ label: `${ongoing.length} ${ongoing.length !== 1 ? plural : noun} still playing`, met: false });
                }
                if (pending.length > 0) {
                    reqs.push({ label: `${pending.length} ${pending.length !== 1 ? plural : noun} not started`, met: false });
                }
                if (reqs.length === 0) {
                    reqs.push({ label: wantChallenge ? 'Challenge result confirmed' : 'Match result confirmed', met: true });
                }
                return reqs;
            }

            case 'done':
            default:
                return [{ label: `${_slotLabel(slot)} complete`, met: true }];
        }
    }

    /**
     * Advance one match slot to its next sub-phase (setup -> lobby ->
     * playing -> done), independently of the other slot.
     * @param {number} slot  1 or 2
     * @param {boolean} force  Skip requirements check
     */
    /**
     * @param {Object} [opts]  `{ auto: true }` when fired by the lobby auto-advance
     *        (every open admin/god page fires it at the same moment; the pages
     *        that lose the save race must stay quiet, the state is already right).
     */
    async advanceSlot(slot, force = false, opts = {}) {
        if (this._refuseIfOffline()) return false;
        if (this._slotAdvanceInFlight) return false;
        this._slotAdvanceInFlight = true;
        try {
            return await this._advanceSlotInner(slot, force, opts);
        } finally {
            this._slotAdvanceInFlight = false;
        }
    }

    /** Body of advanceSlot — only ever called via the guarded wrapper above. */
    async _advanceSlotInner(slot, force = false, opts = {}) {
        const gs = this._gameState;
        const expectedPhase = _isChallengeSlotId(slot) ? 'challenge_game' : 'matches_in_progress';
        if (this.getCurrentPhase() !== expectedPhase) {
            this._ui.showStatus(
                `Not currently in the ${expectedPhase === 'challenge_game' ? 'challenge game' : 'matches'} segment.`,
                'warning'
            );
            return false;
        }
        const current = this.getSlotSubPhase(slot);
        if (current === 'done') {
            this._ui.showStatus(`${_slotLabel(slot)} is already done.`, 'warning');
            return false;
        }
        if (!force) {
            const reqs = this.getSlotRequirements(slot);
            if (!reqs.every(r => r.met)) {
                this._ui.showStatus(`${_slotLabel(slot)} requirements not met. Use force to override.`, 'warning');
                return false;
            }
        }
        const idx = SLOT_SUB_PHASES.indexOf(current);
        const next = SLOT_SUB_PHASES[idx + 1];
        if (!next) return false;

        const prevSlots = { ...(gs.currentPhase.slots || {}) };
        gs.currentPhase.slots = { ...(gs.currentPhase.slots || {}), [slot]: next };

        // Reset lobby readiness scoped to THIS slot's players only — other
        // slots may already be mid-lobby or mid-play and must not be
        // disturbed by this slot entering its own lobby.
        if (next === 'lobby') {
            const prevLobbyReady = { ...(gs.lobbyReady || {}) };
            this._resetLobbyReadyForSlot(slot);
            this._logAction('lobby_reset', 'phase', {
                roundNumber: gs.currentPhase.roundNumber,
                matchSlot: slot
            }, { lobbyReady: prevLobbyReady });

            // Pull this slot's players into their voice channels. Queued
            // after the readiness reset so the function's `discord: true`
            // writes land on the fresh tombstones, not the old ones.
            // Not awaited — a Discord failure must never stall the phase.
            window.DiscordCommands?.request('pull', { slot });
        }

        if ((await this._save(undefined, opts.auto ? { auto: true } : undefined)) === false) {
            // An automatic step refused as stale means another open page did
            // the same step first (owner's test 2026-12-08: admin + god pages
            // both moved the slot to playing after the bot's move). Nothing to
            // tell the admin; the snapshot already shows the state we wanted.
            if (!opts.auto) this._ui.showStatus('Phase not changed: the tournament changed on another device. Check the phase and try again.', 'warning');
            return false;
        }
        this._logAction('slot_advanced', 'phase', {
            slot, fromSubPhase: current, toSubPhase: next,
            roundNumber: gs.currentPhase.roundNumber, forced: !!force
        }, { currentPhase: { ...gs.currentPhase, slots: prevSlots } });

        this._ui.showStatus(
            `${_slotLabel(slot)}: ${SLOT_SUB_PHASE_DISPLAY[next]?.name || next}`,
            force ? 'warning' : 'success'
        );

        this.recheckRequirements();
        this.renderPhaseIndicator();
        return true;
    }

    /**
     * Calculate requirements for a specific phase.
     * @param {string} phaseName
     * @returns {Array<{label: string, met: boolean}>}
     */
    _calculateRequirements(phaseName) {
        const gs = this._gameState;
        const teams = gs.teams || [];
        const queue = gs.gameQueue || [];
        const players = gs.players || {};

        switch (phaseName) {

            // ── Setup ──
            case 'pre_game_setup':
                return [
                    {
                        label: 'Room hexes marked on board',
                        met: (gs.rooms || []).length >= 1
                    },
                    {
                        // "Has players" means a FULL roster. `count >= 2` is the
                        // roster-size-2 assumption (MAX_PLAYERS_PER_TEAM = 2 in
                        // team-manager.js/admin.js), same literal the win-credit
                        // rule uses — see docs/architecture/scoring.md. Raising
                        // the cap means revisiting both.
                        label: 'All teams have players',
                        met: teams.length > 0 && teams.every(t => {
                            const count = Object.values(players)
                                .filter(p => String(p.teamId) === String(t.id)).length;
                            return count >= 2;
                        })
                    }
                ];

            // ── Scoring phases — manual admin confirmation ──
            case 'scoring_vp':
                return []; // Admin reviews VP and clicks Next
            case 'scoring_hex':
                return []; // Admin reviews hex scoring and clicks Next

            // ── Hex placement phases ──
            case 'hex_placement_1':
            case 'hex_placement_2': {
                const pendingHex = this._getPendingHexCount();
                if (pendingHex === 0) {
                    // Not "all placed" — this phase gates the PREVIOUS
                    // round's match win, so zero pending is equally true on
                    // a fresh round 1 (nothing ever existed to place) as
                    // after a real placement. "All placed" wrongly implies
                    // the former is the latter.
                    return [{ label: 'No pending hex placements', met: true }];
                }
                return [{
                    label: `${pendingHex} team${pendingHex !== 1 ? 's' : ''} need to place plates`,
                    met: false
                }];
            }

            // ── Spell windows — optional, dynamic ──
            case 'spell_window_1':
            case 'spell_window_2':
            case 'spell_window_3':
            case 'spell_window_4': {
                const sp = gs.spellPhase;
                // If spell phase not started → no requirements (admin can skip or begin)
                if (!sp || !sp.isActive) return [];
                // If spell phase active → wait for all teams
                const allDone = sp.turnOrder && sp.turnOrder.length > 0 &&
                    sp.teamsCompleted && sp.teamsCompleted.length >= sp.turnOrder.length;
                return [{
                    label: allDone
                        ? 'All teams completed spells'
                        : `Spell turns: ${sp.teamsCompleted?.length || 0}/${sp.turnOrder?.length || 0} teams done`,
                    met: allDone
                }];
            }

            // ── Challenge phases ──
            case 'challenges': {
                const pendingMatches = queue.filter(m => !m.isBreak && m.status === 'pending');
                return [{
                    label: pendingMatches.length > 0
                        ? `${pendingMatches.length} challenge${pendingMatches.length !== 1 ? 's' : ''} queued`
                        : 'Create challenge matches',
                    met: pendingMatches.length > 0
                }];
            }

            // Up to 4 challenges progress independently, mirroring
            // matches_in_progress's per-slot gate (getSlotRequirements /
            // getSlotSubPhase) — but unlike Match 1/2 (mandatory every
            // round), a challenge slot that was never used this
            // challenge_game entry (still 'setup', nothing ever assigned
            // to it) doesn't block leaving the phase: 0-4 concurrent
            // challenges per round is legitimate (a round can have zero
            // challenges at all).
            case 'challenge_game': {
                return CHALLENGE_SLOT_IDS.map(id => {
                    const sub = this.getSlotSubPhase(id);
                    const used = sub !== 'setup' || this.getSlotMatchDetails(id).length > 0;
                    return {
                        label: `${_slotLabel(id)}: ${used ? (SLOT_SUB_PHASE_DISPLAY[sub]?.name || sub) : 'Unused'}`,
                        met: !used || sub === 'done'
                    };
                });
            }

            // ── Board resolved — manual admin check ──
            case 'board_resolved':
                return []; // Admin verifies board correctness, clicks Next

            // ── Matches In Progress — Match 1 and Match 2 progress
            // independently (see getSlotRequirements/getSlotSubPhase). The
            // outer gate (for the Next Phase button, round_advance) is simply
            // "both slots done" — the per-slot detail used by the dual-panel
            // UI comes from getSlotRequirements(slot), not this list.
            case 'matches_in_progress': {
                return [1, 2].map(slot => {
                    const sub = this.getSlotSubPhase(slot);
                    return {
                        label: `Match ${slot}: ${SLOT_SUB_PHASE_DISPLAY[sub]?.name || sub}`,
                        met: sub === 'done'
                    };
                });
            }

            // ── Break — admin ends manually ──
            case 'break':
                return [{ label: 'Admin ends break', met: false }];

            // ── Auto-advance / terminal ──
            case 'round_advance':
            case 'tournament_end':
                return [];

            default:
                return [];
        }
    }

    // ── Phase transition helpers ─────────────────────────────────

    /**
     * Get the effective next phase, skipping break and other skip-in-linear phases.
     * round_advance loops back to scoring_vp.
     */
    _getEffectiveNextPhase(currentPhaseName) {
        // Round advance loops back to scoring_vp
        if (currentPhaseName === 'round_advance') {
            return 'scoring_vp';
        }

        const idx = PHASE_ORDER.indexOf(currentPhaseName);
        if (idx < 0 || idx >= PHASE_ORDER.length - 1) return null;

        let nextIdx = idx + 1;
        while (nextIdx < PHASE_ORDER.length && SKIP_IN_LINEAR_FLOW.includes(PHASE_ORDER[nextIdx])) {
            nextIdx++;
        }
        return PHASE_ORDER[nextIdx] || null;
    }

    /**
     * Handle phases that auto-advance immediately.
     */
    async _handleAutoAdvance(phaseName) {
        if (phaseName === 'round_advance') {
            await this.advancePhase();
        }
    }

    // ── Lobby Ready ─────────────────────────────────────────────

    /**
     * Players who must ready up for one slot's match(es), by uid.
     * Shape-tolerant: modern queue entries store teams[].playerIds; legacy
     * entries store sides[].players[].teamId — both are supported, resolving
     * the WHOLE roster of every team with a player on the match (existing
     * semantics). Matches tagged for a different slot, or for a round other
     * than the one in progress, are excluded (a mass-imported future round
     * must not inflate this round's ready list). Untagged matches count for
     * either slot, matching getSlotRequirements' policy.
     *
     * `slot` also accepts the pseudo-slot 'challenge' — challenge matches
     * are already tagged `.slot === 'challenge'` at creation (see
     * admin-improved-adapter.js's _computeCurrentSlot), so this same
     * function resolves a challenge match's ready-list too, just inverting
     * which side of the isChallenge check counts.
     * @returns {string[]}
     */
    _getPlayersWhoMustReadyForSlot(slot) {
        const gs = this._gameState;
        const queue = gs.gameQueue || [];
        const teams = gs.teams || [];
        const currentRoundNumber = gs.currentPhase?.roundNumber;

        const wantChallenge = _wantsChallengeMatches(slot);
        const activeTeamIds = new Set();
        const activePlayerIds = new Set();
        queue.forEach(match => {
            if (match.isBreak || match.status === 'completed') return;
            if (wantChallenge ? match.isChallenge !== true : match.isChallenge === true) return;
            if (match.slot !== undefined && !_slotTagMatches(match.slot, slot)) return;
            if (match.roundNumber !== undefined && currentRoundNumber !== undefined &&
                match.roundNumber !== currentRoundNumber) return;
            (match.teams || match.sides || []).forEach(side => {
                (side.playerIds || []).forEach(pid => activePlayerIds.add(String(pid)));
                (side.players || []).forEach(player => {
                    if (player.teamId !== undefined) activeTeamIds.add(String(player.teamId));
                    if (player.id !== undefined) activePlayerIds.add(String(player.id));
                });
            });
        });

        const playerUids = [];
        teams.forEach(team => {
            const roster = team.players || [];
            const involved = activeTeamIds.has(String(team.id)) ||
                roster.some(p => p.id !== undefined && activePlayerIds.has(String(p.id)));
            if (!involved) return;
            roster.forEach(player => {
                if (player.uid) playerUids.push(player.uid);
            });
        });

        return playerUids;
    }

    /**
     * Admin-display details of one slot's active (non-completed) matches:
     * game name, match number, and each side's team name + Discord
     * channel. Same slot/round/challenge tagging rules as
     * _getPlayersWhoMustReadyForSlot (untagged matches count for either
     * slot). Accepts the pseudo-slot 'challenge'.
     * @returns {Array<{id, matchNumber, status, gameName,
     *   sides: Array<{teamId, teamName, discordChannel}>}>}
     */
    /**
     * "Red Dragons + Blue Owls": the distinct teams of a side's players, in
     * order of first appearance, or '' when none resolve. Players resolve
     * through the registry (gs.players[id].teamId), then the teams' own
     * player lists, then a legacy side.players[].teamId.
     * With opts.names: the side's player names instead ("Alice, Bob").
     */
    _sideTeamsLabel(side, teamById, opts = {}) {
        const gs = this._gameState;
        const registry = gs.players || {};
        const teamOfPlayer = (pid) => {
            const key = String(pid);
            if (registry[key]?.teamId != null) return registry[key].teamId;
            for (const t of (gs.teams || [])) {
                if ((t.players || []).some(p => p && (String(p.id) === key || String(p.uid) === key))) return t.id;
            }
            return null;
        };
        if (opts.names) {
            const nameOf = (pid) => {
                const key = String(pid);
                if (registry[key]?.name) return registry[key].name;
                for (const t of (gs.teams || [])) {
                    const p = (t.players || []).find(p => p && (String(p.id) === key || String(p.uid) === key));
                    if (p?.name) return p.name;
                }
                return null;
            };
            // A side may store both playerIds and players[]: one name per id
            const byId = new Map();
            (side.playerIds || []).forEach(pid => { if (pid != null && !byId.has(String(pid))) byId.set(String(pid), nameOf(pid)); });
            (side.players || []).forEach(p => {
                const pid = p && (p.id ?? p.uid);
                const key = pid != null ? String(pid) : `#${byId.size}`;
                if (!byId.get(key)) byId.set(key, p?.name || (pid != null ? nameOf(pid) : null));
            });
            return [...byId.values()].filter(Boolean).join(', ');
        }
        const ids = [];
        const add = (tid) => {
            if (tid == null) return;
            const k = String(tid);
            if (teamById.has(k) && !ids.includes(k)) ids.push(k);
        };
        (side.playerIds || []).forEach(pid => add(teamOfPlayer(pid)));
        (side.players || []).forEach(p => add(p && (p.teamId ?? p.originalTeamId ?? teamOfPlayer(p.id ?? p.uid))));
        return ids.map(k => teamById.get(k).name).filter(Boolean).join(' + ');
    }

    getSlotMatchDetails(slot) {
        const gs = this._gameState;
        const queue = gs.gameQueue || [];
        const currentRoundNumber = gs.currentPhase?.roundNumber;
        const teamById = new Map((gs.teams || []).map(t => [String(t.id), t]));

        const resolveGameName = (id) => {
            if (!id) return 'Match';
            if (gs.gameDefinitions?.[id]?.name) return gs.gameDefinitions[id].name;
            // getGameDisplayName is admin.js's global (admin.html only) — on
            // god.html it's undefined and this falls through to the raw id.
            if (typeof getGameDisplayName === 'function') return getGameDisplayName(id);
            return id;
        };

        const wantChallenge = _wantsChallengeMatches(slot);
        return queue.filter(m => {
            if (m.isBreak || m.status === 'completed') return false;
            if (wantChallenge ? m.isChallenge !== true : m.isChallenge === true) return false;
            if (m.slot !== undefined && !_slotTagMatches(m.slot, slot)) return false;
            if (m.roundNumber !== undefined && currentRoundNumber !== undefined &&
                m.roundNumber !== currentRoundNumber) return false;
            return true;
        }).map(m => ({
            id: m.id,
            matchNumber: m.matchNumber,
            status: m.status || 'pending',
            gameName: resolveGameName(m.game || m.gameType),
            sides: (m.teams || m.sides || []).map(side => {
                const teamId = side.id ?? side.teamId ?? side.players?.[0]?.teamId;
                const team = teamById.get(String(teamId));
                // The match generator names sides "TEAM A"/"TEAM B": that says nothing
                // to the admin, so such a name never labels a side.
                const sideName = side.name && !/^team[\s_]?[a-z]$/i.test(String(side.name).trim()) ? side.name : '';
                return {
                    teamId,
                    // Side ids are usually 'TEAM_A'/'TEAM_B', not team ids, and a
                    // side can mix players from several teams: name it after
                    // its players' teams ("Red Dragons + Blue Owls").
                    teamName: team?.name || sideName || this._sideTeamsLabel(side, teamById) ||
                        (teamId !== undefined && !/^TEAM_[A-Z]$/.test(String(teamId)) ? `Team ${teamId}` : 'TBD'),
                    playerIds: this._sidePlayerIds(side),
                    playerNames: this._sideTeamsLabel(side, teamById, { names: true }),
                    teamIds: this._sideTeamIds(side, teamById),
                    // Resolved from the tournament's real Discord config
                    // (slot + side id -> channel), not the legacy
                    // match.discordChannels counter -- see
                    // resolveDiscordChannelName() in admin.js/god-app.js.
                    discordChannel: this._resolveDiscordChannelName(m.slot, side.id)
                };
            })
        })).map(d => {
            // A team with players on both sides is "split": name it once per match
            // ("Red Dragons vs Blue Owls (split: Green Foxes)") instead of on each side.
            if (d.sides.length >= 2) {
                const split = d.sides[0].teamIds.filter(id => d.sides.slice(1).some(s => s.teamIds.includes(id)));
                d.splitTeamNames = split.map(id => teamById.get(id)?.name).filter(Boolean);
                if (split.length) {
                    d.sides.forEach(s => {
                        const own = s.teamIds.filter(id => !split.includes(id)).map(id => teamById.get(id)?.name).filter(Boolean);
                        if (own.length) s.teamName = own.join(' + ');
                    });
                }
            } else {
                d.splitTeamNames = [];
            }
            d.format = d.sides.map(s => s.playerIds.length).join('v');
            // Fully split match (every team on both sides): identical team
            // labels say nothing, so name each side by its players instead.
            const names = d.sides.map(s => s.teamName);
            if (names.length >= 2 && names[0] !== 'TBD' && names.every(n => n === names[0])) {
                d.sides.forEach(s => { if (s.playerNames) s.teamName = s.playerNames; });
                d.splitTeamNames = [];
            }
            return d;
        });
    }

    /** Player ids of one side, whichever stored shape (playerIds[] and/or players[]). */
    _sidePlayerIds(side) {
        const ids = [];
        (side.playerIds || []).forEach(pid => { if (pid != null && !ids.includes(String(pid))) ids.push(String(pid)); });
        (side.players || []).forEach(p => { const pid = p && (p.id ?? p.uid); if (pid != null && !ids.includes(String(pid))) ids.push(String(pid)); });
        return ids;
    }

    /** Known team ids with players on one side, in first-seen order. */
    _sideTeamIds(side, teamById) {
        const gs = this._gameState;
        const registry = gs.players || {};
        const teamOfPlayer = (pid) => {
            const key = String(pid);
            if (registry[key]?.teamId != null) return registry[key].teamId;
            for (const t of (gs.teams || [])) {
                if ((t.players || []).some(p => p && (String(p.id) === key || String(p.uid) === key))) return t.id;
            }
            return null;
        };
        const ids = [];
        const add = (tid) => { if (tid == null) return; const k = String(tid); if (teamById.has(k) && !ids.includes(k)) ids.push(k); };
        (side.playerIds || []).forEach(pid => add(teamOfPlayer(pid)));
        (side.players || []).forEach(p => add(p && (p.teamId ?? p.originalTeamId ?? teamOfPlayer(p.id ?? p.uid))));
        return ids;
    }

    /** "Red Dragons vs Blue Owls (split: Green Foxes)" for one slot match detail. */
    describeMatchSides(d) {
        const vs = d.sides.map(s => s.teamName || 'TBD').join(' vs ');
        return d.splitTeamNames?.length ? `${vs} (split: ${d.splitTeamNames.join(', ')})` : vs;
    }

    /**
     * Per-player readiness for one slot's lobby (admin display). Names
     * resolve from team rosters, then the name recorded on the
     * lobbyReady write, then a shortened uid. `ready: true` is the
     * legacy both-at-once flag every reader ORs in.
     * @param {number|'challenge'} slot
     * @returns {Array<{uid, name, teamName, gameLobby, discord}>}
     */
    /**
     * Whether players must press "I'm in the game lobby" before a lobby
     * counts as ready. OFF unless the tournament says otherwise: players
     * rarely bother, and the Discord move (written by the bot) is the part
     * that matters. Admin (Lobby check badge) or god (edit tournament) can
     * flip it at any time; readiness is re-evaluated from the stored flags.
     */
    lobbyConfirmRequired() {
        return this._gameState?.lobbyConfirmRequired === true;
    }

    getLobbyPlayerStatuses(slot) {
        const gs = this._gameState;
        const lobbyReady = gs.lobbyReady || {};
        const needLobby = this.lobbyConfirmRequired();
        const rosterByUid = new Map();
        (gs.teams || []).forEach(team => {
            (team.players || []).forEach(p => {
                if (p.uid) rosterByUid.set(p.uid, { name: p.name, teamName: team.name, teamColor: team.color || null });
            });
        });
        return this._getPlayersWhoMustReadyForSlot(slot).map(uid => {
            const r = lobbyReady[uid] || {};
            const roster = rosterByUid.get(uid);
            return {
                uid,
                name: roster?.name || r.name || String(uid).slice(0, 8),
                teamName: roster?.teamName || null,
                teamColor: roster?.teamColor || null,
                gameLobbyRequired: needLobby,
                gameLobby: !needLobby || r.gameLobby === true || r.ready === true,
                discord: r.discord === true || r.ready === true
            };
        });
    }

    /**
     * Reset lobbyReady for exactly this slot's players (leaves the other
     * slot's entries untouched). Writes explicit `false` TOMBSTONES instead
     * of deleting keys: every client persists gameState via
     * set({merge:true}), and Firestore's merge never removes absent map
     * keys — a plain `delete` stays local-only, the next snapshot
     * resurrects last round's `true` flags, and the slot's lobby
     * auto-advance fires instantly (lobby check silently skipped from
     * round 2 onward). `ready: false` also kills the legacy single-flag
     * field, which every reader still ORs in.
     */
    _resetLobbyReadyForSlot(slot) {
        const gs = this._gameState;
        if (!gs.lobbyReady) gs.lobbyReady = {};
        this._getPlayersWhoMustReadyForSlot(slot).forEach(uid => {
            gs.lobbyReady[uid] = {
                gameLobby: false,
                discord: false,
                ready: false,
                resetAt: new Date().toISOString()
            };
        });
    }

    /**
     * Force all of one slot's required players to ready status (admin override).
     */
    forceAllReadyForSlot(slot) {
        if (!this.isSlotLobby(slot)) return;

        const gs = this._gameState;
        if (!gs.lobbyReady) gs.lobbyReady = {};

        const mustReady = this._getPlayersWhoMustReadyForSlot(slot);
        const teams = gs.teams || [];
        const prevLobbyState = { ...(gs.lobbyReady || {}) };

        const now = new Date().toISOString();
        mustReady.forEach(uid => {
            const existing = gs.lobbyReady[uid];
            if (existing?.gameLobby && existing?.discord) return;
            let playerName = uid;
            let teamId = null;
            for (const team of teams) {
                const player = (team.players || []).find(p => p.uid === uid);
                if (player) {
                    playerName = player.name || player.email || uid;
                    teamId = team.id;
                    break;
                }
            }
            gs.lobbyReady[uid] = {
                gameLobby: true,
                discord: true,
                gameLobbyAt: existing?.gameLobbyAt || now,
                discordAt: existing?.discordAt || now,
                teamId: teamId,
                name: playerName
            };
        });

        this._logAction('force_all_ready', 'admin', {
            playerCount: mustReady.length,
            roundNumber: gs.currentPhase?.roundNumber,
            matchSlot: slot
        }, { lobbyReady: prevLobbyState });
    }

    // ── Challenge Lobby ─────────────────────────────────────────
    //
    // Challenges never got the setup->lobby->playing->done sub-phase
    // machine matches_in_progress's slots have — challenge_game is a flat
    // phase, so a challenge went straight from "queued" to "ongoing" with
    // no ready-check at all. This is a smaller parallel state machine
    // (just lobby->ready, since only one challenge is ever in flight at a
    // time — challengeLobbyState naturally resets to undefined on every
    // fresh entry to challenge_game, since advancePhase()/loopBack() both
    // replace currentPhase wholesale) reusing the same lobbyReady
    // tombstone/dual-status/auto-advance mechanics as the match slots,
    // via the 'challenge' pseudo-slot _getPlayersWhoMustReadyForSlot
    // already supports.

    /** 'lobby' | 'ready' | null (not opened yet, or not in challenge_game) */
    getChallengeLobbyState() {
        if (this.getCurrentPhase() !== 'challenge_game') return null;
        return this._gameState.currentPhase?.challengeLobbyState || null;
    }

    isChallengeLobbyActive() {
        return this.getChallengeLobbyState() === 'lobby';
    }

    /** Same shape as getSlotRequirements('lobby'), standalone for challenges. */
    getChallengeLobbyRequirements() {
        const gs = this._gameState;
        const lobbyReady = gs.lobbyReady || {};
        const mustReady = this._getPlayersWhoMustReadyForSlot('challenge');

        if (mustReady.length === 0) {
            return [{ label: 'No players need to ready up', met: true }];
        }
        const needLobby = this.lobbyConfirmRequired();

        const lobbyCount = mustReady.filter(uid => {
            const r = lobbyReady[uid];
            return r?.gameLobby === true || r?.ready === true;
        }).length;
        const discordCount = mustReady.filter(uid => {
            const r = lobbyReady[uid];
            return r?.discord === true || r?.ready === true;
        }).length;

        return [
            ...(needLobby ? [{ label: `Game lobby: ${lobbyCount}/${mustReady.length}`, met: lobbyCount === mustReady.length }] : []),
            { label: `Discord: ${discordCount}/${mustReady.length}`, met: discordCount === mustReady.length }
        ];
    }

    /** Open the ready-check for the current pending challenge. */
    async openChallengeLobby() {
        if (this.getCurrentPhase() !== 'challenge_game') {
            this._ui.showStatus('Not currently in the challenge game phase.', 'warning');
            return false;
        }
        const gs = this._gameState;
        gs.currentPhase.challengeLobbyState = 'lobby';

        const prevLobbyReady = { ...(gs.lobbyReady || {}) };
        this._resetLobbyReadyForSlot('challenge');
        this._logAction('lobby_reset', 'phase', {
            roundNumber: gs.currentPhase.roundNumber,
            matchSlot: 'challenge'
        }, { lobbyReady: prevLobbyReady });

        // Pull challenge participants into their voice channels. Not
        // awaited — a Discord failure must never stall the challenge lobby.
        window.DiscordCommands?.request('pull', { slot: 'challenge' });

        await this._save();
        this._ui.showStatus('Challenge lobby opened — waiting for players to ready up.', 'success');
        this.recheckRequirements();
        this.renderPhaseIndicator();
        return true;
    }

    /** Force all challenge participants to ready status (admin override). */
    forceAllChallengeReady() {
        if (!this.isChallengeLobbyActive()) return;

        const gs = this._gameState;
        if (!gs.lobbyReady) gs.lobbyReady = {};

        const mustReady = this._getPlayersWhoMustReadyForSlot('challenge');
        const teams = gs.teams || [];
        const prevLobbyState = { ...(gs.lobbyReady || {}) };

        const now = new Date().toISOString();
        mustReady.forEach(uid => {
            const existing = gs.lobbyReady[uid];
            if (existing?.gameLobby && existing?.discord) return;
            let playerName = uid;
            let teamId = null;
            for (const team of teams) {
                const player = (team.players || []).find(p => p.uid === uid);
                if (player) {
                    playerName = player.name || player.email || uid;
                    teamId = team.id;
                    break;
                }
            }
            gs.lobbyReady[uid] = {
                gameLobby: true,
                discord: true,
                gameLobbyAt: existing?.gameLobbyAt || now,
                discordAt: existing?.discordAt || now,
                teamId: teamId,
                name: playerName
            };
        });

        this._logAction('force_all_ready', 'admin', {
            playerCount: mustReady.length,
            roundNumber: gs.currentPhase?.roundNumber,
            matchSlot: 'challenge'
        }, { lobbyReady: prevLobbyState });
    }

    // ── UI Rendering ─────────────────────────────────────────────

    renderPhaseIndicator() {
        const bar = document.getElementById('phaseIndicatorBar');
        if (!bar) return;

        const gs = this._gameState;
        const phase = this.getCurrentPhase();

        const broadcastBar = document.getElementById('broadcastBar');
        const displayControlBar = document.getElementById('displayControlBar');

        if (!gs.teams) {
            bar.style.display = 'none';
            if (broadcastBar) broadcastBar.style.display = 'none';
            if (displayControlBar) displayControlBar.style.display = 'none';
            return;
        }

        bar.style.display = '';
        if (broadcastBar) {
            broadcastBar.style.display = 'flex';
            const broadcastInput = document.getElementById('broadcastInput');
            if (broadcastInput && gs.broadcastMessage?.text && !broadcastInput.value) {
                broadcastInput.value = gs.broadcastMessage.text;
            }
        }
        if (displayControlBar) {
            displayControlBar.style.display = 'flex';
            const modeSelect = document.getElementById('displayModeOverride');
            if (modeSelect) {
                modeSelect.value = gs.displayOverride?.mode || '';
            }
        }

        // Break styling
        bar.classList.toggle('phase-break', phase === 'break');
        bar.classList.toggle('phase-ended', phase === 'tournament_end');

        // Challenge games counter badge
        const challengeBadge = document.getElementById('challengeGamesBadge');
        if (challengeBadge) {
            const gamesPlayed = gs.currentPhase?.challengeGamesPlayed || 0;
            const showBadge = (phase === 'challenge_game' || phase === 'spell_window_3') && gamesPlayed > 0;
            challengeBadge.textContent = showBadge ? `Game ${gamesPlayed + 1}/${MAX_CHALLENGE_GAMES}` : '';
            challengeBadge.style.display = showBadge ? '' : 'none';
        }

        // Requirements checklist
        const listEl = document.getElementById('phaseRequirementsList');
        if (listEl) {
            const reqs = this._cachedReqs;
            if (reqs.items.length === 0) {
                listEl.innerHTML = '';
            } else {
                listEl.innerHTML = reqs.items.map(r =>
                    `<span class="phase-req-item ${r.met ? 'met' : 'unmet'}" title="${r.label}">` +
                    `<span class="phase-req-check">${r.met ? ICON_SVGS.check : ICON_SVGS.x}</span> ` +
                    `${this._escHtml(r.label)}</span>`
                ).join('');
            }
        }

        // Challenge lobby: show the queued challenge + per-player readiness
        // under the requirement counters (same shared builder the match
        // slots use).
        let challengeDetails = document.getElementById('challengeLobbyDetails');
        if (this.isChallengeLobbyActive()) {
            if (!challengeDetails) {
                challengeDetails = document.createElement('div');
                challengeDetails.id = 'challengeLobbyDetails';
                challengeDetails.className = 'challenge-lobby-details';
                bar.appendChild(challengeDetails);
            }
            challengeDetails.style.display = '';
            challengeDetails.innerHTML = this.renderSlotDetailsHtml('challenge', { players: true });
        } else if (challengeDetails) {
            challengeDetails.style.display = 'none';
            challengeDetails.innerHTML = '';
        }

        // Buttons
        const advBtn = document.getElementById('advancePhaseBtn');
        const forceBtn = document.getElementById('forceAdvanceBtn');
        const breakBtn = document.getElementById('insertBreakBtn');

        if (advBtn) {
            const isBreak = phase === 'break';
            const isEnd = phase === 'tournament_end';
            advBtn.innerHTML = (isBreak ? 'End Break ' : 'Next Phase ') + ICON_SVGS.play;
            advBtn.disabled = isEnd || (!isBreak && !this._cachedReqs.allMet);
            advBtn.onclick = isBreak
                ? () => window.endBreak()
                : () => window.advancePhase();
        }
        if (forceBtn) {
            forceBtn.style.display = (phase === 'tournament_end' || phase === 'break') ? 'none' : '';
        }
        if (breakBtn) {
            breakBtn.style.display = (phase === 'break' || phase === 'tournament_end' || phase === 'pre_game_setup') ? 'none' : '';
        }

        // Lobby ready admin controls — one "Force All Ready" per slot
        // currently in its own lobby sub-phase (both can be shown at once).
        const lobbyControls = document.getElementById('lobbyAdminControls');
        if (lobbyControls) {
            if (this.isLobbyPhase(phase)) {
                lobbyControls.style.display = '';
                lobbyControls.innerHTML = [1, 2]
                    .filter(slot => this.isSlotLobby(slot))
                    .map(slot =>
                        `<button class="btn-small secondary" onclick="forceAllReady(${slot})" title="Mark all Match ${slot} players as ready">Force Ready (M${slot})</button>`)
                    .join('');
            } else {
                lobbyControls.style.display = 'none';
                lobbyControls.innerHTML = '';
            }
        }

        // Match slot panels — Match 1 / Match 2 progress independently.
        // Rendered dynamically inside the existing bar since neither slot
        // corresponds to a single whole-tournament phase anymore.
        this._renderSlotPanels(phase);

        // Spell window controls
        const spellControls = document.getElementById('spellWindowControls');
        if (spellControls) {
            if (this.isSpellWindow(phase)) {
                const sp = gs.spellPhase;
                const isActive = sp?.isActive;
                let html = '';
                if (!isActive) {
                    html += `<button class="btn-small primary" onclick="beginSpells()" title="Start spell casting phase">${ICON_SVGS.sparkles} Begin Spells</button>`;
                }
                // Loop button
                const loopInfo = this.getLoopInfo();
                if (loopInfo.canLoop) {
                    html += `<button class="btn-small secondary" onclick="loopBack()" title="${loopInfo.label}">${loopInfo.label}</button>`;
                } else if (loopInfo.target && !loopInfo.canLoop) {
                    html += `<span class="phase-req-item unmet" style="font-size: 0.75rem">${this._escHtml(loopInfo.label)}</span>`;
                }
                spellControls.style.display = '';
                spellControls.innerHTML = html;
            } else {
                spellControls.style.display = 'none';
                spellControls.innerHTML = '';
            }
        }

        // Break interval badge
        const breakBadge = document.getElementById('breakIntervalBadge');
        if (breakBadge) {
            const bs = gs.breakSettings;
            if (bs && bs.intervalRounds > 0 && phase !== 'break' && phase !== 'tournament_end' && phase !== 'pre_game_setup') {
                const since = bs.roundsSinceLastBreak || 0;
                const interval = bs.intervalRounds;
                breakBadge.innerHTML = `${ICON_SVGS.pause} ${since}/${interval}`;
                breakBadge.style.display = '';
                breakBadge.className = 'break-interval-badge' + (since >= interval ? ' break-due' : '');
            } else {
                breakBadge.style.display = 'none';
            }
        }
    }

    /**
     * Render the Match 1 / Match 2 slot panels inside the phase bar. Each
     * slot shows its own sub-phase, requirements, and an advance button —
     * independent of the other slot and of the outer phase's Next Phase
     * button (which only gates leaving 'matches_in_progress' once both
     * slots are done).
     */
    /**
     * Shared admin HTML for a slot's match details, optionally with the
     * per-player lobby readiness list. Used by god.html's slot panels
     * (below) AND admin.html's flow cards (admin-improved-adapter.js) —
     * change both call sites if the signature changes.
     * @param {number|'challenge'} slot
     * @param {{players?: boolean}} [opts]
     */
    renderSlotDetailsHtml(slot, { players = false } = {}) {
        const statuses = players ? this.getLobbyPlayerStatuses(slot) : [];
        const statusById = new Map(statuses.map(p => [String(p.uid), p]));
        // Sides store registry player ids; the ready list is keyed by auth uid.
        const uidOfPlayerId = new Map();
        (this._gameState.teams || []).forEach(t => (t.players || []).forEach(p => {
            if (p && p.uid) { uidOfPlayerId.set(String(p.uid), String(p.uid)); if (p.id !== undefined) uidOfPlayerId.set(String(p.id), String(p.uid)); }
        }));
        const statusOf = (id) => statusById.get(uidOfPlayerId.get(String(id)) || String(id));
        const placed = new Set();
        // Ready = green with a check mark; not ready = yellow with the two
        // halves (game lobby, Discord) lit as they come in. The name always
        // wears the player's team colour so a wrong-side player stands out.
        const chip = (p) => {
            const ready = p.gameLobby && p.discord;
            const color = /^#[0-9a-fA-F]{3,8}$/.test(String(p.teamColor || '')) ? p.teamColor : '';
            const icons = ready
                ? `<span class="slot-ready-icon on" title="Ready: in game lobby and on Discord">${ICON_SVGS.check}</span>`
                : (p.gameLobbyRequired === false ? '' : `<span class="slot-ready-icon ${p.gameLobby ? 'on' : ''}" title="Game lobby (player-confirmed)">${ICON_SVGS.gamepad2}</span>`) +
                  `<span class="slot-ready-icon ${p.discord ? 'on' : ''}" title="Discord (moved automatically)">${ICON_SVGS.headphones}</span>`;
            return `<span class="slot-lobby-player ${ready ? 'is-ready' : 'not-ready'}"` +
                ` title="${this._escHtml(p.teamName || '')}">` + icons +
                `<span class="slot-lobby-name"${color ? ` style="color:${color}"` : ''}>${this._escHtml(p.name)}</span></span>`;
        };

        const matchesHtml = this.getSlotMatchDetails(slot).map(m => {
            // Team and player names in their team colours (owner's rule 2026-12-05).
            const nameHtml = (text) => (typeof TeamNameColors !== 'undefined')
                ? TeamNameColors.html(text, (typeof gameState !== 'undefined' && gameState) ? gameState.teams : undefined)
                : this._escHtml(text);
            const sides = m.sides.map(s =>
                `<span class="slot-detail-team">${nameHtml(s.teamName)}` +
                (s.discordChannel
                    ? ` <span class="slot-detail-channel">${ICON_SVGS.headphones} ${this._escHtml(String(s.discordChannel))}</span>`
                    : '') +
                `</span>`
            ).join('<span class="slot-detail-vs">vs</span>');
            const split = m.splitTeamNames?.length
                ? `<span class="slot-detail-split">(split: ${nameHtml(m.splitTeamNames.join(', '))})</span>` : '';
            const format = m.format && /^[1-9]\d*(v[1-9]\d*)+$/.test(m.format)
                ? `<span class="slot-detail-format">${m.format}</span>` : '';
            // Lobby: the ready chips sit under the side each player plays on.
            let sidesPlayers = '';
            if (players) {
                const cols = m.sides.map(s => {
                    const chips = s.playerIds.map(statusOf).filter(Boolean);
                    chips.forEach(p => placed.add(String(p.uid)));
                    return `<div class="slot-lobby-side">${chips.map(chip).join('')}</div>`;
                });
                if (cols.some(c => c.includes('slot-lobby-player'))) {
                    sidesPlayers = `<div class="slot-lobby-sides">${cols.join('<span class="slot-detail-vs">vs</span>')}</div>`;
                }
            }
            return `<div class="slot-match-detail">` +
                `<span class="slot-detail-game">${m.matchNumber ? '#' + m.matchNumber + ' ' : ''}${this._escHtml(m.gameName)}</span>` +
                format + sides + split + sidesPlayers + `</div>`;
        }).join('');

        // Players who must ready but sit on no listed side (untagged matches, legacy shapes).
        const rest = statuses.filter(p => !placed.has(String(p.uid)));
        const playersHtml = rest.length
            ? `<div class="slot-lobby-players">` + rest.map(chip).join('') + `</div>` : '';
        return matchesHtml + playersHtml;
    }

    _renderSlotPanels(phase) {
        const bar = document.getElementById('phaseIndicatorBar');
        if (!bar) return;

        let container = document.getElementById('matchSlotPanels');
        const slotIds = phase === 'matches_in_progress' ? [1, 2]
            : phase === 'challenge_game' ? CHALLENGE_SLOT_IDS
            : null;
        if (!slotIds) {
            if (container) container.style.display = 'none';
            return;
        }
        if (!container) {
            container = document.createElement('div');
            container.id = 'matchSlotPanels';
            container.className = 'match-slot-panels';
            bar.appendChild(container);
        }
        container.style.display = '';

        container.innerHTML = slotIds.map(slot => {
            const info = this.getSlotDisplayInfo(slot);
            const reqs = this.getSlotRequirements(slot);
            const allMet = reqs.every(r => r.met);
            const isDone = info.subPhase === 'done';
            const isUnused = _isChallengeSlotId(slot) && info.subPhase === 'setup' &&
                this.getSlotMatchDetails(slot).length === 0;
            const slotArg = typeof slot === 'number' ? slot : `'${slot}'`;

            const reqsHtml = reqs.map(r =>
                `<span class="phase-req-item ${r.met ? 'met' : 'unmet'}">` +
                `<span class="phase-req-check">${r.met ? ICON_SVGS.check : ICON_SVGS.x}</span> ${this._escHtml(r.label)}</span>`
            ).join('');

            const sub = info.subPhase;
            const detailsHtml = (sub === 'setup' || sub === 'lobby' || sub === 'playing')
                ? this.renderSlotDetailsHtml(slot, { players: sub === 'lobby' })
                : '';
            const forceReadyHtml = sub === 'lobby'
                ? `<button class="btn-small secondary" onclick="forceAllReady(${slotArg})" title="Mark all ${this._escHtml(_slotLabel(slot))} players as ready">Force Ready</button>`
                : '';

            return `
                <div class="match-slot-panel${isDone ? ' slot-done' : ''}${isUnused ? ' slot-unused' : ''}">
                    <div class="match-slot-header">
                        <span class="match-slot-icon">${info.icon}</span>
                        <span class="match-slot-name">${this._escHtml(info.name)}</span>
                    </div>
                    ${detailsHtml}
                    <div class="match-slot-reqs">${reqsHtml}</div>
                    ${isDone ? '' : `<button class="btn-small primary" ${allMet ? '' : 'disabled'} onclick="advanceSlot(${slotArg})">Advance ${this._escHtml(_slotLabel(slot))} ${ICON_SVGS.play}</button>`}
                    ${forceReadyHtml}
                    <button class="btn-small secondary" onclick="forceAdvanceSlot(${slotArg})" title="Force advance (skip requirements)" ${isDone ? 'style="display:none"' : ''}>${ICON_SVGS.triangleAlert} Force Advance</button>
                </div>`;
        }).join('');
    }

    // ── Force Advance Modal ──────────────────────────────────────

    openForceAdvanceModal() {
        const modal = document.getElementById('forceAdvanceModal');
        if (!modal) return;

        const listEl = document.getElementById('forceAdvanceRequirements');
        if (listEl) {
            const reqs = this._cachedReqs;
            listEl.innerHTML = reqs.items.map(r =>
                `<div class="force-advance-req ${r.met ? 'met' : 'unmet'}">` +
                `<span>${r.met ? ICON_SVGS.check : ICON_SVGS.x}</span> ${this._escHtml(r.label)}</div>`
            ).join('');
        }

        const nextEl = document.getElementById('forceAdvanceNextPhase');
        if (nextEl) {
            nextEl.textContent = this.getNextPhaseDisplayName() || '---';
        }

        modal.style.display = 'flex';
    }

    closeForceAdvanceModal() {
        const modal = document.getElementById('forceAdvanceModal');
        if (modal) modal.style.display = 'none';
    }

    // ── Utilities ────────────────────────────────────────────────

    _escHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }
}

window.PhaseManager = PhaseManager;
