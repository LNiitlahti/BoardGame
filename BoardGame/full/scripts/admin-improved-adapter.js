/**
 * admin-improved-adapter.js  (EXPERIMENTAL)
 *
 * Fork of admin-phase-adapter.js for full/admin_improved.html.
 * The original adapter and admin.html stay untouched.
 *
 * Bridges lightweight admin.js with OOP PhaseManager + ActionLogger,
 * and renders a GUIDED Flow Panel:
 *
 *   - "NEXT STEP" prompt with ONE contextual primary action per phase
 *     (Begin Tournament, Award Points, Open Lobby, Start Match #N,
 *     Skip Spells, End Break, ...). Next Phase / Force / Break remain
 *     as secondary controls.
 *   - Points preview + confirmation before territory points are awarded
 *     when leaving scoring_hex (the original awarded them silently).
 *   - Warning modals when starting a queue match would skip the
 *     Lobby Ready check or a Spell Window, or would desync the flow.
 *   - "Skip to Board Check" escape for rounds with no challenges
 *     (previously required repeated Force presses).
 *   - Next-up highlight on the first queued match.
 *   - Broadcast bar collapsed behind a toggle; the duplicate top-bar
 *     "Next Round" button is hidden while the phase system is active.
 *
 * Loaded AFTER admin.js, phase-manager.js, and action-logger.js.
 */

(function () {
    'use strict';

    let _actionLogger = null;
    let _phaseManager = null;
    let _undoManager = null;
    let _backupManager = null;
    let _boardManager = null;
    let _spellEngine = null;
    let _initialized = false;
    let _primaryAction = null;
    let _broadcastOpen = false;
    let _spellLogOpen = false;
    let _spellLogAutoOpenedFor = null; // spell window the log was auto-opened for
    let _spellLogTeamId = null;
    let _flowConfirmAction = null;

    // ── Phase constants (mirror phase-manager.js for timeline) ──

    /** Phases shown in the admin timeline track (simplified view) */
    const ADMIN_PHASE_ORDER = [
        'scoring_vp',
        'hex_placement_1',
        'challenges',
        'challenge_game',
        'board_resolved',
        'matches_in_progress'
    ];

    const PHASE_LABELS = {
        pre_game_setup:      'Setup',
        scoring_vp:          'VP Scoring',
        scoring_hex:         'Hex Scoring',
        hex_placement_1:     'Hex 1',
        spell_window_1:      'Spells 1/4',
        hex_placement_2:     'Hex 2',
        challenges:          'Challenges',
        spell_window_2:      'Spells 2/4',
        challenge_game:      'Challenge Game',
        spell_window_3:      'Spells 3/4',
        board_resolved:      'Board Check',
        spell_window_4:      'Spells 4/4',
        matches_in_progress: 'Matches',
        round_advance:       'Round End',
        break:               'Break',
        tournament_end:      'Finished'
    };

    const PHASE_ICONS = {
        pre_game_setup:      ICON_SVGS.settings,
        scoring_vp:          ICON_SVGS.trophy,
        scoring_hex:         ICON_SVGS.hexagon,
        hex_placement_1:     ICON_SVGS.map,
        spell_window_1:      ICON_SVGS.sparkles,
        hex_placement_2:     ICON_SVGS.map,
        challenges:          ICON_SVGS.swords,
        spell_window_2:      ICON_SVGS.sparkles,
        challenge_game:      ICON_SVGS.gamepad2,
        spell_window_3:      ICON_SVGS.sparkles,
        board_resolved:      ICON_SVGS.shield,
        spell_window_4:      ICON_SVGS.sparkles,
        matches_in_progress: ICON_SVGS.gamepad2,
        round_advance:       ICON_SVGS.skipForward,
        break:               ICON_SVGS.pause,
        tournament_end:      ICON_SVGS.trophy
    };

    const SETUP_PHASES = ['challenges'];
    const LOBBY_PHASES = [];

    /** Which Match slot new queue entries get tagged with (admin-selected — see _renderMatchSlotCards) */
    let _targetSlot = 1;

    // Pseudo-slot ids for the 4 concurrently-runnable challenges — mirrors
    // phase-manager.js's own CHALLENGE_SLOT_IDS (and admin.js's copy, used
    // by getNextFreeChallengeSlot/confirmChallengeSetup, which already
    // auto-assigns every new challenge to a free one of these at creation
    // time — no admin-selected "target slot" needed here, unlike matches).
    const CHALLENGE_SLOT_IDS = ['challenge1', 'challenge2', 'challenge3', 'challenge4'];

    /** Human label for a challenge pseudo-slot id, e.g. "Challenge 3". */
    function _challengeSlotLabel(slotId) {
        return `Challenge ${String(slotId).slice('challenge'.length)}`;
    }

    // ── Minimal UIManager shim (PhaseManager only uses showStatus) ──

    const _uiShim = {
        showStatus(msg, type) {
            if (typeof showStatus === 'function') showStatus(msg, type);
        }
    };

    // ── Minimal TeamManager shim ──

    // escapeHtml added for SpellEngine's render methods (renderSpellHistory,
    // renderActiveEffectsAdmin) — PhaseManager/UndoManager never called it,
    // so this shim didn't need it until now.
    const _teamShim = {
        escapeHtml(str) {
            if (str == null) return '';
            const div = document.createElement('div');
            div.textContent = String(str);
            return div.innerHTML;
        }
    };

    // ── Undo Last Action ──

    /**
     * Find the most recent undoable action log entry and open the confirm
     * modal for it. One button, always undoes the single most recent
     * undoable thing — mirrors god.html's per-entry undo but collapsed to
     * "last action" since admin.html has no activity-log list UI to pick
     * a specific older entry from.
     */
    async function undoLastAction() {
        if (!_actionLogger || !_undoManager) {
            if (typeof showStatus === 'function') showStatus('Nothing to undo yet', 'info');
            return;
        }
        const { entries } = await _actionLogger.getActions({ limit: 15 });
        const list = entries || [];
        const targetIdx = list.findIndex(e => _undoManager.canUndo(e).canUndo);
        if (targetIdx === -1) {
            if (typeof showStatus === 'function') showStatus('No recent action can be undone', 'info');
            return;
        }
        // Entries newer than the target that were skipped because their type
        // isn't undoable (phase changes, spell casts, ...) — surfaced in the
        // confirm modal so a TD isn't surprised this reaches further back
        // than "the last thing that happened".
        _undoManager.openUndoConfirmModal(list[targetIdx], targetIdx);
    }
    window.undoLastAction = undoLastAction;

    /**
     * Undo one specific confirmed result: the entry whose payload carries
     * this gameHistory id. Called from the result toast's Undo button, so
     * no second confirm modal (the toast IS the confirmation). Falls back
     * to the generic last-action path when the log write has not landed
     * yet.
     */
    async function undoResultByHistoryId(historyEntryId) {
        if (!_actionLogger || !_undoManager) {
            if (typeof showStatus === 'function') showStatus('Nothing to undo yet', 'info');
            return;
        }
        const { entries } = await _actionLogger.getActions({ actionType: 'match_result_confirmed', limit: 10 });
        const entry = (entries || []).find(e => e.payload?.historyEntryId === historyEntryId && !e.undone);
        if (!entry) {
            await undoLastAction();
            return;
        }
        const ok = await _undoManager.executeUndo(entry);
        if (ok !== false && typeof showStatus === 'function') showStatus('Result undone', 'success');
    }
    window.undoResultByHistoryId = undoResultByHistoryId;

    // ── Lazy initialization ──

    function _initPhaseAdapter() {
        if (_initialized) return;
        if (!gameState || !gameState.teams) return;
        _initialized = true;

        // ActionLogger
        _actionLogger = new ActionLogger({
            getFirebaseDB: () => window.firebaseDB,
            getTournamentId: () => currentTournamentId,
            getCurrentUser: () => currentUser,
            getCurrentUserRole: () => currentUserRole,
            getGameState: () => gameState
        });

        const logAction = (actionType, category, payload, previousState) =>
            _actionLogger?.logAction(actionType, category, payload, previousState);

        // Exposed so admin.js's flat mutation functions (confirmResult,
        // adjustTeamPoints, assignTeamToHex, ...) can log an undo snapshot
        // without needing a reference into this IIFE's closure.
        window.logAction = logAction;

        // UndoManager — same generic engine god.html already uses (reads
        // previousState off the action log and reverses it); admin.html
        // just never wired a button to it. One "Undo Last Action" button
        // instead of god.html's per-entry activity-log list, since that's
        // the level of control asked for here.
        if (typeof UndoManager !== 'undefined') {
            _undoManager = new UndoManager(gameState, {
                actionLogger: _actionLogger,
                uiManager: _uiShim,
                teamManager: _teamShim,
                saveCallback: (btn) => saveGameState(btn),
                logActionCallback: logAction,
                refreshCallback: () => {
                    if (typeof updateDisplay === 'function') updateDisplay();
                }
            });
            window.openUndoConfirmModal = (entry) => _undoManager?.openUndoConfirmModal(entry);
            window.closeUndoConfirmModal = () => _undoManager?.closeUndoConfirmModal();
            window.confirmUndoAction = () => _undoManager?.confirmUndoAction();
        }

        // PhaseManager
        _phaseManager = new PhaseManager(gameState, {
            uiManager: _uiShim,
            teamManager: _teamShim,
            saveCallback: (btn, opts) => saveGameState(btn, opts),
            canSave: () => !window._isOffline,
            logActionCallback: logAction,
            onDisplayRefresh: () => {
                if (typeof updateDisplay === 'function') updateDisplay();
            },
            resolveDiscordChannelName: (slot, sideId) =>
                typeof resolveDiscordChannelName === 'function' ? resolveDiscordChannelName(slot, sideId) : null
        });

        const onPhaseChanged = () => _phaseManager?.recheckRequirements();

        // BoardManager — wraps admin.js's own boardModule/boardRenderer
        // (already created by initializeBoardModules() before this adapter
        // first runs). Required so SpellEngine's restriction predicates
        // (_isControllingMountainHeart, hex-type checks, etc.) work instead
        // of silently degrading to "unknown" — see the spec's boardManager
        // note in docs/superpowers/specs/2026-08-10-spell-admin-processing-ui-design.md.
        //
        // logEventCallback/deleteLastTileEventCallback/clearPendingHexWinCallback
        // are wired to admin.js's real equivalents (logEvent,
        // deleteLastTileCaptureEvent, clearPendingHexWin — all already
        // defined and exposed on window by admin.js) rather than left as
        // BoardManager's internal no-op defaults, mirroring how god-app.js
        // wires this same constructor to real ResultManager/event-log
        // functions instead of stubs.
        if (typeof BoardManager !== 'undefined' && typeof boardModule !== 'undefined' && boardModule) {
            _boardManager = new BoardManager(gameState, {
                boardModule,
                boardRenderer,
                uiManager: _uiShim,
                teamManager: _teamShim,
                saveCallback: (btn) => saveGameState(btn),
                logEventCallback: (type, data) =>
                    typeof logEvent === 'function' ? logEvent(type, data) : null,
                logActionCallback: logAction,
                deleteLastTileEventCallback: (coord) =>
                    typeof deleteLastTileCaptureEvent === 'function' ? deleteLastTileCaptureEvent(coord) : null,
                clearPendingHexWinCallback: (teamId) =>
                    typeof clearPendingHexWin === 'function' ? clearPendingHexWin(teamId) : null,
                onDisplayRefresh: () => {
                    if (typeof updateDisplay === 'function') updateDisplay();
                },
                onPhaseRequirementsChanged: onPhaseChanged
            });
        }

        // SpellEngine — mirrors god-app.js's construction. Reads/writes the
        // same Firestore spellPiles/spellDefinitions/activeEffects god.html
        // initializes at setup.
        if (typeof SpellEngine !== 'undefined') {
            _spellEngine = new SpellEngine(gameState, {
                uiManager: _uiShim,
                teamManager: _teamShim,
                boardManager: _boardManager,
                saveCallback: (btn) => saveGameState(btn),
                logActionCallback: logAction,
                onPhaseRequirementsChanged: onPhaseChanged,
                onDisplayRefresh: () => {
                    if (typeof updateDisplay === 'function') updateDisplay();
                }
            });
            window.spellEngine = _spellEngine;
            _spellEngine.renderSpellHistory();
            _spellEngine.renderActiveEffectsAdmin();
        }

        // Spell phase hooks — mirrors god-app.js:204-208 exactly. Now that
        // SpellEngine is actually constructed above, admin.html can drive
        // the same digital spell-casting flow god.html always could: with
        // the tournament's spellsActive flag on, phase-manager.js calls this
        // hook on entering a spell window to start turn-based casting on
        // team.html (⋯ More → Start spell turns restarts it). With spells
        // off they stay physical and the hook never runs.
        if (typeof SpellEngine !== 'undefined') {
            _phaseManager._onSpellPhaseEntered = () => _spellEngine?.beginSpellPhase();
        }

        // BackupManager — round-boundary snapshots that replay.html uses as
        // keyframes. god.html has always wired this via _onRoundStartSpells;
        // admin.html never did, so every admin-run tournament replayed in
        // "no round-boundary backups" degraded mode. The hook fires on
        // advancing into scoring_vp with roundNumber > 0 (phase-manager.js).
        if (typeof BackupManager !== 'undefined') {
            _backupManager = new BackupManager(gameState, {
                saveCallback: (btn) => saveGameState(btn),
                logActionCallback: logAction,
                uiManager: _uiShim,
                refreshCallback: () => {
                    if (typeof updateDisplay === 'function') updateDisplay();
                }
            });
            _phaseManager._onRoundStartSpells = () => {
                // expireConditions() used to be a god.html-only concern
                // (admin.html could never have active digital spell effects
                // before the spell-start hook was wired) — now that the
                // hook above lets admin.html start real spell phases too,
                // timed effects (temporary_capture, forced_removal_condition,
                // etc.) need the same round-boundary expiry god.html gets,
                // or they'd simply never expire on admin-run tournaments.
                _spellEngine?.expireConditions();
                _backupManager.autoBackup();
            };
        }

        // Wire pending hex count (used by phase requirements)
        _phaseManager._getPendingHexCount = () => (pendingHexWins || []).length;

        // Migrate old phase names if tournament was mid-game with old flow
        if (_phaseManager.migratePhaseIfNeeded()) {
            saveGameState();
        }

        // Wire hex territory points award when leaving scoring_hex
        _phaseManager._onAwardPoints = () => {
            _awardPointsForRound();
        };

        // Patch phase requirements: the stock implementation counted EVERY
        // pending queue item, so challenge_game jammed whenever the round's
        // scheduled matches were already queued (and vice versa), and the
        // challenges phase demanded a challenge match even when no team
        // requested one. Challenges are optional and admin-created — the
        // phases must pass through cleanly when none exist.
        const origCalcReqs = _phaseManager._calculateRequirements.bind(_phaseManager);
        _phaseManager._calculateRequirements = function (phaseName) {
            const queue = gameState.gameQueue || [];

            switch (phaseName) {

                // Optional: zero challenges is a valid state (phase gets skipped)
                case 'challenges': {
                    const pendingCh = _pendingChallengeMatches();
                    return [{
                        label: pendingCh.length > 0
                            ? `${pendingCh.length} challenge${pendingCh.length !== 1 ? 's' : ''} queued`
                            : 'No challenges requested',
                        met: true
                    }];
                }

                // Gate this phase on ALL 4 challenge slots (mirrors
                // matches_in_progress's bothSlotsDone() gate) rather than a
                // flat "any pending/ongoing challenge anywhere" scan —
                // matches phase-manager.js's own allChallengeSlotsDone()
                // policy (an untouched slot never blocks; a used one must
                // reach 'done').
                case 'challenge_game': {
                    if (_phaseManager.allChallengeSlotsDone()) {
                        const completedCh = queue.some(m => !m.isBreak && m.isChallenge === true && m.status === 'completed');
                        return [completedCh
                            ? { label: 'All challenge results confirmed', met: true }
                            : { label: 'No challenge games — continue', met: true }];
                    }
                    return CHALLENGE_SLOT_IDS
                        .filter(id => _phaseManager.getSlotSubPhase(id) !== 'done')
                        .filter(id => _phaseManager.getSlotSubPhase(id) !== 'setup' || _phaseManager.getSlotMatchDetails(id).length > 0)
                        .map(id => ({ label: `${_challengeSlotLabel(id)}: ${_phaseManager.getSlotSubPhase(id)}`, met: false }));
                }

                // matches_in_progress: Match 1 / Match 2 requirements are now
                // computed natively by PhaseManager.getSlotRequirements(), fed
                // by the SAME entry.slot tagging this adapter applies below —
                // no override needed here, falls through to origCalcReqs.

                // Only THIS round's slot-specific hex win(s) gate each phase —
                // previously both shared the same global pendingHexWins count,
                // so hex_placement_1 silently required BOTH matches' winners
                // to place before advancing, and hex_placement_2 had nothing
                // left to actually gate.
                case 'hex_placement_1':
                case 'hex_placement_2': {
                    const slotLabel = phaseName === 'hex_placement_1' ? 'Match 1' : 'Match 2';
                    const relevant = _relevantPendingWinsForPhase(phaseName);
                    const count = relevant.reduce((sum, w) => sum + w.teamIds.length, 0);
                    if (count === 0) {
                        // Not "hex placed" — this phase gates the PREVIOUS
                        // round's Match N win (hex_placement_1/2 run before
                        // this round's own matches_in_progress). Zero
                        // pending is equally true in round 1 (nothing has
                        // ever existed to place) as after a real placement —
                        // "hex placed" wrongly implies the former is the
                        // latter, which read as a bug on a fresh round 1.
                        return [{ label: `No pending ${slotLabel} hex placement`, met: true }];
                    }
                    return [{
                        label: `${count} team${count !== 1 ? 's' : ''} (${slotLabel}) need to place plates`,
                        met: false
                    }];
                }

                default:
                    return origCalcReqs(phaseName);
            }
        };

        console.log('[admin-improved-adapter] PhaseManager + Guided Flow Panel initialized');
    }

    // ── Escape HTML ──

    /** Escaped text with every team name in its team colour (owner's rule 2026-12-05). */
    function _tn(str) {
        return (typeof TeamNameColors !== 'undefined') ? TeamNameColors.html(str, gameState?.teams) : _esc(str);
    }

    function _esc(str) {
        const d = document.createElement('div');
        d.textContent = str;
        return d.innerHTML;
    }

    // ── Queue helpers ──

    function _queuePending() {
        return (gameState.gameQueue || []).filter(m =>
            m.status === 'pending' || m.status === undefined || m.status === 'queued');
    }

    function _queuePendingMatches() {
        return _queuePending().filter(m => !m.isBreak);
    }

    function _queueOngoingMatches() {
        return (gameState.gameQueue || []).filter(m => !m.isBreak && m.status === 'ongoing');
    }

    // ── Live-player conflict exclusion ──
    //
    // TODO.md "Next up" bug: neither the slot cards' Next-up pick nor the
    // Match Queue panel's NEXT badge checked whether a pending match's
    // players were already tied up in a currently-ongoing match elsewhere.
    // Real repro: match #122 (StarCraft II) was live with Demo + Inffi(GOD)
    // playing; Match 2's slot picked "#7" as Next Up — which ALSO had
    // Demo + Inffi(GOD) on it — skipping over "#8", which had zero overlap
    // with the live match and was actually available. The queue's own NEXT
    // badge disagreed too (pointed at "#2", also conflicting) — neither
    // indicator filtered for player availability at all.
    //
    // getPlayersInLiveMatches() mirrors the same-named helper documented in
    // the implementation plan, but is defined locally here (rather than
    // imported from match-queue-manager.js) because admin.html does not
    // load that script — and can't safely be made to, since
    // match-queue-manager.js declares top-level `const BREAK_TYPES`, which
    // collides (SyntaxError) with admin.js's own top-level `const
    // BREAK_TYPES` once both scripts share admin.html's global scope.

    /** Set of player IDs currently on ANY ongoing/live match in the queue. */
    // Reads both stored shapes (playerIds and auto-generated players
    // objects) — the playerIds-only version missed auto-generated matches.
    const _matchPlayerIds = (m) => window.PhaseManager.matchPlayerIds(m);

    function getPlayersInLiveMatches(gameQueue, excludeIds = new Set()) {
        const liveIds = new Set();
        for (const match of gameQueue || []) {
            if (match.status !== 'ongoing' || excludeIds.has(match.id)) continue;
            _matchPlayerIds(match).forEach(pid => liveIds.add(pid));
        }
        return liveIds;
    }

    /**
     * Filters a list of candidate matches down to ones that don't share any
     * player with a currently-live match — used right before picking "the
     * next match" so a queue-order pick never proposes starting a match
     * whose players are already mid-game elsewhere. Preserves the original
     * relative order (skip-to-next-eligible, not a reorder/re-sort).
     */
    function _excludeLiveConflicts(matches) {
        const liveIds = getPlayersInLiveMatches(gameState.gameQueue);
        if (liveIds.size === 0) return matches;
        return matches.filter(m => ![..._matchPlayerIds(m)].some(pid => liveIds.has(pid)));
    }

    function _matchShortLabel(game) {
        if (game.isBreak === true) return 'Break';
        const gameName = (typeof getGameDisplayName === 'function')
            ? getGameDisplayName(game.game || game.gameType)
            : (game.game || 'match');
        return (game.matchNumber ? `#${game.matchNumber} ` : '') + gameName;
    }

    // Challenge matches and regular (slot) matches are tracked separately:
    // challenge phases must never be blocked by queued slot matches & vice versa
    function _pendingChallengeMatches() {
        return _queuePendingMatches().filter(m => m.isChallenge === true);
    }

    function _ongoingChallengeMatches() {
        return _queueOngoingMatches().filter(m => m.isChallenge === true);
    }

    /**
     * Full queue entries belonging to one of the 4 challenge slots — built
     * from PhaseManager's own getSlotMatchDetails(slotId), so this reuses
     * the exact same slot-tag/alias/round-scoping policy as everything else
     * (_slotTagMatches, the 'challenge' legacy alias onto challenge1, etc.)
     * instead of re-implementing it locally. getSlotMatchDetails excludes
     * completed matches by design, which is exactly what "pending/ongoing
     * for this slot" needs.
     */
    function _challengeSlotQueueEntries(slotId) {
        const details = _phaseManager.getSlotMatchDetails(slotId);
        const byId = new Map((gameState.gameQueue || []).map(m => [m.id, m]));
        return details.map(d => byId.get(d.id)).filter(Boolean);
    }

    function _pendingChallengeSlotMatches(slotId) {
        return _challengeSlotQueueEntries(slotId).filter(m =>
            m.status === 'pending' || m.status === undefined || m.status === 'queued');
    }

    function _ongoingChallengeSlotMatches(slotId) {
        return _challengeSlotQueueEntries(slotId).filter(m => m.status === 'ongoing');
    }

    /**
     * Regular (non-challenge) pending matches, optionally narrowed to one
     * round slot (1 or 2). Matches tagged with `slot` by _tagNewQueueEntries
     * are trusted for the slot number, but only for the round they were
     * tagged for (roundNumber undefined, or equal to the round in progress)
     * — otherwise a match tagged "slot 2" in a long-past round that was
     * left pending/ongoing would block every future round's slot 2 forever.
     *
     * Untagged matches (created before slot tagging existed, or created
     * outside a recognizable match/setup phase) count for either slot —
     * safer than silently hiding a real match — but ONLY if they were
     * created at/after the CURRENT matches-in-progress phase began
     * (createdAt >= currentPhase.startedAt). "roundNumber is undefined"
     * alone is NOT a safe stand-in for "created this round": it's true
     * forever for legacy leftovers with no roundNumber field at all, which
     * is exactly what let ~61 leftover queued matches keep a round from
     * ever reaching round_advance (see TODO.md's "match slot never reaches
     * done" writeup). This mirrors phase-manager.js's getSlotRequirements,
     * which applies the identical gate.
     */
    function _belongsToCurrentSlot(m, slot) {
        const currentRoundNumber = gameState.currentPhase?.roundNumber;
        const phaseStartedAt = gameState.currentPhase?.startedAt;
        if (m.slot !== undefined) {
            return m.slot === slot &&
                (m.roundNumber === undefined || m.roundNumber === currentRoundNumber);
        }
        if (!m.createdAt || !phaseStartedAt) return false;
        return m.createdAt >= phaseStartedAt;
    }

    function _pendingSlotMatches(slot) {
        const all = _queuePendingMatches().filter(m => m.isChallenge !== true);
        if (slot === undefined) return all;
        return all.filter(m => _belongsToCurrentSlot(m, slot));
    }

    function _ongoingSlotMatches(slot) {
        const all = _queueOngoingMatches().filter(m => m.isChallenge !== true);
        if (slot === undefined) return all;
        return all.filter(m => _belongsToCurrentSlot(m, slot));
    }

    /**
     * Player coverage for a slot: which roster players of the teams involved
     * in this slot's COMPLETED matches actually played. User's rule: a slot
     * only truly completes once ALL the involved teams' players have played
     * (a full 5v5, or both halves of a 3v3+2v2 pair). Counting queue entries
     * alone can't catch a never-created second half — rosters can.
     */
    function _slotPlayerCoverage(slot) {
        const queue = gameState.gameQueue || [];
        const completed = queue.filter(m => !m.isBreak && m.isChallenge !== true &&
            m.status === 'completed' && _belongsToCurrentSlot(m, slot));
        const playedIds = new Set();
        const teamIds = new Set();
        completed.forEach(m => {
            (m.teams || m.sides || []).forEach(side => {
                (side.playerIds || []).forEach(pid => playedIds.add(String(pid)));
                (side.players || []).forEach(p => {
                    if (p.id !== undefined) playedIds.add(String(p.id));
                    if (p.teamId !== undefined) teamIds.add(String(p.teamId));
                });
            });
        });
        const missing = [];
        let total = 0;
        (gameState.teams || []).forEach(team => {
            const roster = team.players || [];
            const involved = teamIds.has(String(team.id)) ||
                roster.some(p => p.id !== undefined && playedIds.has(String(p.id)));
            if (!involved) return;
            roster.forEach(p => {
                total++;
                if (!(p.id !== undefined && playedIds.has(String(p.id)))) {
                    missing.push(p.name || p.email || String(p.id));
                }
            });
        });
        return { total, played: total - missing.length, missing };
    }

    // ══════════════════════════════════════════════════════════════
    //  ROUND + SLOT TAGGING
    // ══════════════════════════════════════════════════════════════
    //
    // Queue items previously carried no association with "Slot 1" vs
    // "Slot 2" of a round, so match_1_setup/match_2_setup (and the hex
    // placement phases below) couldn't tell which pending match or which
    // pending hex win belonged to which slot. This tags every match with
    // {roundNumber, slot} at creation time, based on whatever phase the
    // admin was in when they created it.

    /**
     * slot: 1, 2, 'challenge', or null (created outside a recognizable phase).
     * Match 1 and Match 2 both live under the single 'matches_in_progress'
     * phase and can be open at the same time, so — unlike every other
     * phase — there's no phase name to infer the slot from. The admin picks
     * the target slot explicitly (see _renderMatchSlotCards / _targetSlot);
     * it defaults to whichever slot is still in 'setup', or Slot 1.
     */
    function _computeCurrentSlot() {
        const phase = _phaseManager?.getCurrentPhase() || null;
        const roundNumber = gameState.currentPhase?.roundNumber || 0;
        let slot = null;
        if (phase === 'challenges' || phase === 'challenge_game' ||
            phase === 'spell_window_2' || phase === 'spell_window_3') {
            slot = 'challenge';
        } else if (phase === 'matches_in_progress') {
            slot = _targetSlot;
        }
        return { roundNumber, slot };
    }

    /** Admin explicitly selects which Match slot the next created match(es) belong to. */
    function _setTargetSlot(slot) {
        _targetSlot = slot;
        _renderFlowPanel();
    }
    window.setTargetMatchSlot = _setTargetSlot;

    /**
     * Exposes {roundNumber, slot} for whatever the admin is currently
     * targeting — same computation _tagNewQueueEntries uses to stamp newly
     * created matches. admin.js's moveMatchToTop() (queue-jump / "Play
     * next") reads this to bind the jumped match to the intended slot,
     * instead of leaving it untagged where _belongsToCurrentSlot would let
     * it surface on either slot's card.
     */
    window.getTargetMatchSlot = () => _computeCurrentSlot();

    /** Snapshot of queue entry ids, taken right before calling a creation function. */
    function _snapshotQueueIds() {
        return new Set((gameState.gameQueue || []).map(e => e.id));
    }

    /**
     * Stamp round/slot ONLY onto entries added since `beforeIds` was taken —
     * i.e. exactly the match(es) this specific creation call just added.
     *
     * Originally this tagged every untagged entry in the whole queue on
     * every call, which is wrong: this tournament has been used for testing
     * throughout the whole build-out, so the queue likely already has a
     * backlog of old leftover pending matches from before slot-tagging
     * existed. Sweeping ALL of them in on the next match creation stamped
     * that entire backlog as "this round's Slot 2," and since Slot 2 has no
     * escape hatch (by design — it's the last phase before the round ends),
     * the Start button just kept working through that backlog one at a
     * time, looking like it would never reach scoring.
     */
    async function _tagNewQueueEntries(beforeIds) {
        let { roundNumber, slot } = _computeCurrentSlot();
        if (slot === null) {
            // Outside matches_in_progress and the challenge phases (board
            // phases, setup) there is no slot to infer. An untagged match
            // counts toward BOTH slots (_belongsToCurrentSlot's createdAt
            // fallback), so give the new match(es) the next free slot
            // instead. Every entry from this one creation call (a 3v3+2v2
            // pair) gets the same tag: a simultaneous pair is ONE slot.
            const existing = (gameState.gameQueue || []).filter(e => beforeIds.has(e.id));
            const tag = window.MatchSlotTags?.nextFreeSlotTag(existing, roundNumber);
            if (!tag) return;
            roundNumber = tag.roundNumber;
            slot = tag.slot;
        }

        let changed = false;
        (gameState.gameQueue || []).forEach(entry => {
            if (entry.isBreak) return;
            if (entry.roundNumber === undefined && !beforeIds.has(entry.id)) {
                entry.roundNumber = roundNumber;
                // A challenge reaching this path at all is unusual —
                // confirmChallengeSetup already stamps .slot/.roundNumber
                // itself via admin.js's getNextFreeChallengeSlot(), so it
                // never has roundNumber === undefined by the time this
                // runs. Still, fall back to the same free-slot lookup
                // (rather than the flat legacy 'challenge' alias) for any
                // other path that might create an isChallenge entry.
                entry.slot = entry.isChallenge
                    ? (typeof getNextFreeChallengeSlot === 'function' ? (getNextFreeChallengeSlot() || 'challenge1') : 'challenge1')
                    : slot;
                changed = true;
            }
        });
        if (changed) await saveGameState();
    }

    /**
     * Tag a MASS-IMPORTED batch by sequence, not by "whatever phase is active
     * right now." Mass Import (via the Match Scheduler dev tool's exported
     * JSON) typically brings in matches for MANY future rounds in one go —
     * tagging the whole batch with the current phase's slot would repeat the
     * exact "Slot 2 never runs out" bug, just via a different door.
     *
     * The exported format has no round number, but it does preserve
     * matchNumber order and linkedMatch/isSimultaneous for split-format
     * pairs (AoE4/WC3 3v3+2v2) — enough to alternate Slot 1 / Slot 2 per
     * round, treating a linked pair as ONE slot (they play simultaneously).
     */
    async function _tagImportedBatch(beforeIds) {
        const newEntries = (gameState.gameQueue || [])
            .filter(e => !e.isBreak && !beforeIds.has(e.id))
            .sort((a, b) => (a.matchNumber || 0) - (b.matchNumber || 0));
        if (newEntries.length === 0) return;

        let slotCursor = 1;
        let challengeSlotCursor = 0; // index into CHALLENGE_SLOT_IDS, wraps mod 4
        let roundCursor = (gameState.currentPhase?.roundNumber || 0) + 1;
        const handled = new Set();

        newEntries.forEach(entry => {
            if (handled.has(entry.id) || entry.roundNumber !== undefined) return;

            entry.roundNumber = roundCursor;
            // Imported challenges get spread across the 4 concurrent
            // challenge slots (challenge1-4), same scheme confirmChallengeSetup
            // uses at creation time — a flat 'challenge' tag here would
            // collapse every imported challenge onto the single legacy alias
            // slot instead of letting them run independently.
            entry.slot = entry.isChallenge
                ? CHALLENGE_SLOT_IDS[challengeSlotCursor % CHALLENGE_SLOT_IDS.length]
                : slotCursor;
            handled.add(entry.id);

            // A linked split-format pair (3v3+2v2 playing simultaneously) is
            // ONE slot, not two — tag the partner match to match.
            if (entry.linkedMatch !== undefined && entry.linkedMatch !== null) {
                const partner = newEntries.find(e => e.matchNumber === entry.linkedMatch);
                if (partner && !handled.has(partner.id)) {
                    partner.roundNumber = entry.roundNumber;
                    partner.slot = entry.slot;
                    handled.add(partner.id);
                }
            }

            if (entry.isChallenge) {
                challengeSlotCursor++;
            } else {
                slotCursor = slotCursor === 1 ? 2 : 1;
                if (slotCursor === 1) roundCursor++;
            }
        });

        await saveGameState();
    }

    /**
     * Pending hex wins relevant to a given phase, with teams already fully
     * placed filtered out. During hex_placement_1/2, narrows to that slot
     * so Match 1's placement no longer blocks on (or gets confused with)
     * Match 2's — untagged entries (created before this feature existed)
     * always count as relevant.
     *
     * Deliberately NOT filtered by roundNumber: a win is tagged with the
     * round it was created in (e.g. round N, during match_1_playing), but
     * by the time hex_placement_1/2 consumes it, round_advance has already
     * incremented gameState.currentPhase.roundNumber to N+1 — comparing
     * against the *current* round would never match and silently drop
     * every real entry. Slot alone is enough: hex_placement phases only
     * ever hold the immediately-preceding round's leftover wins, since
     * they gate on clearing before the round can advance again.
     */
    function _relevantPendingWinsForPhase(phaseName) {
        const all = (pendingHexWins || []).filter(w => w.teamIds.length > 0);

        if (phaseName === 'hex_placement_1' || phaseName === 'hex_placement_2') {
            const slot = phaseName === 'hex_placement_1' ? 1 : 2;
            return all.filter(w => w.slot === undefined || w.slot === slot);
        }
        return all;
    }

    // ══════════════════════════════════════════════════════════════
    //  FLOW PANEL RENDERER
    // ══════════════════════════════════════════════════════════════

    function _renderFlowPanel() {
        const panel = document.getElementById('flowPanel');
        if (!panel) return;

        const phase = _phaseManager.getCurrentPhase();

        if (!phase || !gameState.teams) {
            panel.style.display = 'none';
            return;
        }

        panel.style.display = '';
        panel.classList.toggle('phase-break', phase === 'break');
        panel.classList.toggle('phase-ended', phase === 'tournament_end');

        // If the init prompt replaced the panel DOM (e.g. phases were
        // initialized from another client), rebuild it before rendering
        if (!document.getElementById('flowTimeline')) {
            _restoreFlowPanelDOM();
        }

        const step = _computeNextStep(phase);

        _renderTimeline(phase);
        _renderPhaseHeader(phase);
        _renderNextStepText(step);
        _renderActionItems(phase);
        _renderControls(phase, step);
        _renderBroadcastBar();
        // Must run AFTER _renderControls (its _renderSpellWindowControls closes
        // the bar when the phase isn't a spell window) — keeps the entry list
        // alive across live Firestore updates and _restoreFlowPanelDOM rebuilds.
        _renderSpellLogBar();
        _renderMatchSlotCards(phase);
        _renderChallengeSlotCards(phase);
    }

    // ── Match Slot Cards (Match 1 / Match 2 progress independently) ──

    /**
     * Compute the guided step for ONE match slot — same shape as
     * _computeNextStep's per-phase result, generalized by slot and that
     * slot's own sub-phase (setup/lobby/playing/done) instead of a global
     * phase name.
     */
    /**
     * The other half of a simultaneous 3v3+2v2 pair, if it is also waiting
     * in `candidates`: same game, both isSimultaneous, linked by
     * linkedMatch when present, and no shared players.
     */
    function _pairPartner(match, candidates) {
        if (!match?.isSimultaneous) return null;
        const mine = _matchPlayerIds(match);
        return candidates.find(m =>
            m.id !== match.id && m.isSimultaneous && m.game === match.game &&
            (match.linkedMatch == null || match.linkedMatch === m.matchNumber || m.linkedMatch === match.matchNumber) &&
            ![..._matchPlayerIds(m)].some(pid => mine.has(pid))
        ) || null;
    }

    function _computeSlotStep(slot) {
        const sub = _phaseManager.getSlotSubPhase(slot);
        const pendingSlot = _pendingSlotMatches(slot);
        const ongoingSlot = _ongoingSlotMatches(slot);

        if (sub === 'done') {
            return { text: 'Complete.', primary: null };
        }

        if (sub === 'setup') {
            if (pendingSlot.length === 0) {
                return {
                    text: `Create a match for Match ${slot} — drag players into sides, or auto-generate.`,
                    primary: { label: '⚡ Auto-Generate', action: () => { _setTargetSlot(slot); window.generateSuggestedMatches(); } }
                };
            }
            const blockers = _phaseManager.getSlotPlayerConflicts(slot);
            if (blockers.length > 0) {
                return {
                    text: `${pendingSlot.length} match${pendingSlot.length !== 1 ? 'es' : ''} queued. ` +
                          `Waiting for ${_esc(blockers.map(b => b.label).join(', '))} — the same players are in it.`,
                    primary: null
                };
            }
            return {
                text: `${pendingSlot.length} match${pendingSlot.length !== 1 ? 'es' : ''} queued.`,
                primary: { label: 'Open Lobby ▶', action: () => window.advanceSlot(slot) }
            };
        }

        if (sub === 'lobby') {
            return {
                text: _lobbyWaitText(),
                primary: {
                    label: 'Force Ready',
                    action: () => _openFlowConfirm({
                        title: `Force Match ${slot} Ready?`,
                        bodyHtml: '<p>All players are marked ready <strong>without</strong> confirming Discord or the game lobby, and the match moves straight to playing. There is no un-ready.</p>',
                        confirmLabel: 'Force Ready',
                        danger: true,
                        onConfirm: () => window.forceAllReady(slot)
                    })
                }
            };
        }

        // playing — a slot can hold a simultaneous PAIR (3v3+2v2): keep
        // offering Start for remaining pending matches even while one is
        // live, so the second game of the pair is never hidden behind
        // "wait for the result".
        const available = _excludeLiveConflicts(pendingSlot);
        if (available.length > 0) {
            const next = available[0];
            const liveNote = ongoingSlot.length > 0
                ? `${ongoingSlot.length} live · ` : '';
            // Both halves of a 3v3+2v2 pair start together.
            const partner = _pairPartner(next, available);
            if (partner) {
                const gameName = _matchShortLabel(next).replace(/^#\d+ /, '');
                const formats = [next.playType, partner.playType].filter(Boolean).join(' + ');
                return {
                    text: `${liveNote}Next up: ${_esc(gameName)} pair (#${next.matchNumber} + #${partner.matchNumber}).`,
                    primary: {
                        label: `▶ Start both${formats ? ' (' + formats + ')' : ''}`,
                        action: () => window.startMatchGroup([next.id, partner.id])
                    }
                };
            }
            const label = _matchShortLabel(next);
            return {
                text: `${liveNote}Next up: ${_esc(label)}.`,
                primary: { label: `▶ Start ${label}`, action: () => window.startMatch(next.id) }
            };
        }
        if (ongoingSlot.length > 0) {
            return {
                text: `${ongoingSlot.length} match${ongoingSlot.length !== 1 ? 'es' : ''} live — click its card to record the result.`,
                primary: null
            };
        }
        if (pendingSlot.length > 0) {
            return {
                text: `${pendingSlot.length} match${pendingSlot.length !== 1 ? 'es' : ''} queued, but all share a player with a live match — resolve that match first.`,
                primary: null
            };
        }
        return {
            text: 'All results confirmed.',
            primary: {
                label: `Mark Match ${slot} Done ▶`,
                action: () => {
                    const cov = _slotPlayerCoverage(slot);
                    if (cov.missing.length > 0) {
                        _openFlowConfirm({
                            title: 'Not Everyone Has Played',
                            bodyHtml: `<p><strong>${cov.played}/${cov.total}</strong> players played in Match ${slot}.</p>` +
                                      `<p>Didn't play: <strong>${_esc(cov.missing.join(', '))}</strong>.</p>` +
                                      `<p>A slot normally completes only when all players have played — e.g. BOTH halves of a 3v3+2v2 pair. Missing a second match? Create it instead of marking done.</p>`,
                            confirmLabel: 'Mark Done Anyway',
                            danger: true,
                            onConfirm: () => window.advanceSlot(slot)
                        });
                    } else {
                        window.advanceSlot(slot);
                    }
                }
            }
        };
    }

    /** Holds the live closure for each slot's primary button (same pattern as _primaryAction/runFlowPrimaryAction) */
    const _slotPrimaryActions = { 1: null, 2: null };
    window.runSlotPrimaryAction = (slot) => {
        const fn = _slotPrimaryActions[slot];
        if (fn) fn();
    };

    /**
     * When a live match already has player votes in, render a choose-winner
     * button per side directly on the slot card — reusing the exact same
     * quickConfirmResult(gameId, idx) action the full result-confirm modal's
     * "Team X Wins" buttons call — so the TD can resolve straight from the
     * flow panel without an extra click into the card first. The side
     * currently leading the vote gets a "leading" class (flashing border,
     * see phase-indicator.css) so voting progress is visible at a glance.
     * Returns '' when nobody has voted yet (existing "Confirm Game Result"
     * button remains the only way in, unchanged).
     */
    function _liveMatchVoteButtonsHtml(game) {
        const votes = game.votes || [];
        if (votes.length === 0) return '';

        const sides = game.teams || game.sides || [];
        const counts = {};
        votes.forEach(v => { counts[v.result] = (counts[v.result] || 0) + 1; });
        const total = votes.length;
        const maxCount = Math.max(...Object.values(counts));
        const leaders = Object.keys(counts).filter(r => counts[r] === maxCount);
        const isTie = leaders.length > 1;

        const buttonsHtml = sides.map((side, idx) => {
            const label = SIDE_LABELS[idx] || (idx + 1);
            const names = getMatchTeamPlayers(side).map(p => p.name).filter(Boolean).join(', ') || `Team ${label}`;
            const count = counts[`side_${idx}_won`] || 0;
            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
            const isLeading = !isTie && count === maxCount && count > 0;
            return `
                <button class="btn-small live-vote-btn${isLeading ? ' leading-vote' : ''}"
                        onclick="event.stopPropagation(); quickConfirmResult(${game.id}, ${idx})"
                        title="Record ${_tn(names)} as the winner">
                    ${isLeading ? ICON_SVGS.check + ' ' : ''}${_esc(label)}: ${_tn(names)}
                    <span class="live-vote-count">${count}/${total}${count > 0 ? ` &middot; ${pct}%` : ''}</span>
                </button>`;
        }).join('');

        return `
            <div class="live-match-votes">
                <div class="live-match-votes-title">Player votes &middot; ${total} in</div>
                ${buttonsHtml}
            </div>`;
    }

    function _renderMatchSlotCards(phase) {
        let container = document.getElementById('matchSlotCards');
        const panel = document.getElementById('flowPanel');
        if (phase !== 'matches_in_progress') {
            if (container) container.style.display = 'none';
            _slotPrimaryActions[1] = null;
            _slotPrimaryActions[2] = null;
            return;
        }
        if (!container && panel) {
            container = document.createElement('div');
            container.id = 'matchSlotCards';
            container.className = 'match-slot-panels';
            panel.appendChild(container);
        }
        if (!container) return;
        container.style.display = '';

        // Auto-follow (documented at _computeCurrentSlot but never
        // implemented): if the admin's target slot is no longer in setup,
        // snap the target to whichever slot still is — new matches then tag
        // correctly without a manual "Set Target" click every round. An
        // explicit admin pick still wins while that slot remains in setup.
        if (_phaseManager.getSlotSubPhase(_targetSlot) !== 'setup') {
            if (_phaseManager.getSlotSubPhase(1) === 'setup') _targetSlot = 1;
            else if (_phaseManager.getSlotSubPhase(2) === 'setup') _targetSlot = 2;
        }

        container.innerHTML = [1, 2].map(slot => {
            const sub = _phaseManager.getSlotSubPhase(slot);
            const step = _computeSlotStep(slot);
            const isDone = sub === 'done';
            const isTarget = sub === 'setup' && _targetSlot === slot;

            _slotPrimaryActions[slot] = step.primary && !step.primary.disabled ? step.primary.action : null;
            const btnHtml = step.primary
                ? `<button class="btn-small primary" ${step.primary.disabled ? 'disabled' : ''} onclick="runSlotPrimaryAction(${slot})">${_esc(step.primary.label)}</button>`
                : '';

            // While a match is live, show what's ACTUALLY being played (game +
            // matchup) instead of just a generic "N match(es) live" count, and
            // let the admin confirm the result directly from the slot card —
            // previously the only way in was to go find the same match's card
            // in the separate Match Queue panel below.
            const liveMatchesHtml = sub === 'playing'
                ? _ongoingSlotMatches(slot).map(game => {
                    const gameName = (typeof getGameDisplayName === 'function')
                        ? getGameDisplayName(game.game || game.gameType) : (game.game || 'Match');
                    const matchup = _matchupHtml(game);
                    // Team-level line ("Tiimi 1 vs Tiimi 2 (split: Tiimi 4)", 3v3) from the same
                    // detail the lobby card shows, so the admin reads teams first, players second.
                    const detail = (_phaseManager.getSlotMatchDetails(slot) || []).find(d => d.id === game.id);
                    const teamsLine = detail ? _phaseManager.describeMatchSides(detail) : '';
                    const format = detail && /^[1-9]\d*(v[1-9]\d*)+$/.test(detail.format || '') ? detail.format : '';
                    const voteButtonsHtml = _liveMatchVoteButtonsHtml(game);
                    return `
                        <div class="live-match-card">
                            <div class="live-match-info">
                                <span class="live-match-game">${_esc(game.matchNumber ? '#' + game.matchNumber + ' ' : '')}${_esc(gameName)}${format ? ` <span class="live-match-format">${format}</span>` : ''}</span>
                                ${teamsLine ? `<span class="live-match-teams">${_tn(teamsLine)}</span>` : ''}
                                <div class="live-match-players">${matchup}</div>
                            </div>
                            <div class="live-match-actions">
                                <button class="btn-small primary" onclick="event.stopPropagation(); openQuickConfirm(${game.id})">${ICON_SVGS.check} Confirm Game Result</button>
                                <button class="btn-small secondary" onclick="event.stopPropagation(); openEditMatchModal(${game.id})" title="Edit live match (players / game)">${ICON_SVGS.settings}</button>
                                <button class="btn-small secondary" onclick="event.stopPropagation(); revertMatchToQueue(${game.id})" title="Move back to queue (undo start)">${ICON_SVGS.rewind}</button>
                            </div>
                        </div>
                        ${voteButtonsHtml}`;
                }).join('')
                : '';

            // Match + player detail (game, teams, Discord channels; in
            // lobby also each player's ready state) — playing keeps its
            // richer live-match-card instead.
            const detailsHtml = (sub === 'setup' || sub === 'lobby')
                ? _phaseManager.renderSlotDetailsHtml(slot, { players: sub === 'lobby' })
                : '';

            return `
                <div class="match-slot-panel${isDone ? ' slot-done' : ''}${isTarget ? ' slot-target' : ''}">
                    <div class="match-slot-header">
                        <span class="match-slot-icon">${PHASE_ICONS.matches_in_progress}</span>
                        <span class="match-slot-name">Match ${slot} — ${_esc(sub)}</span>
                        ${sub === 'setup' ? `<button class="btn-small secondary" onclick="setTargetMatchSlot(${slot})" title="Auto-generated and hand-built matches are placed in this slot">${isTarget ? ICON_SVGS.check + ' Next match here' : 'Next match here'}</button>` : ''}
                    </div>
                    <div class="match-slot-guidance">${_esc(step.text)}</div>
                    ${detailsHtml}
                    ${liveMatchesHtml}
                    ${btnHtml}
                    <button class="btn-small secondary slot-force-advance" onclick="forceAdvanceSlot(${slot})" title="Last resort: skip this card's requirements (asks for confirmation)" ${isDone ? 'style="display:none"' : ''}>${ICON_SVGS.triangleAlert} Stuck? Force advance…</button>
                </div>`;
        }).join('');
    }

    // ── Challenge Slot Cards (up to 4 challenges progress independently) ──
    //
    // Same shape as _computeSlotStep/_renderMatchSlotCards above, generalized
    // to CHALLENGE_SLOT_IDS. Challenges have no admin-picked "target slot"
    // (confirmChallengeSetup already auto-assigns the first free one at
    // creation — see admin.js's getNextFreeChallengeSlot), so there's no
    // "Set Target" button here, and no auto-generate action (challenges are
    // always created via the ⚔ Challenge button's modal).

    /** Compute the guided step for ONE challenge slot. */
    function _computeChallengeSlotStep(slotId) {
        const sub = _phaseManager.getSlotSubPhase(slotId);
        const pendingSlot = _pendingChallengeSlotMatches(slotId);
        const ongoingSlot = _ongoingChallengeSlotMatches(slotId);
        const n = slotId.slice('challenge'.length);

        if (sub === 'done') {
            return { text: 'Complete.', primary: null };
        }

        if (sub === 'setup') {
            if (pendingSlot.length === 0) {
                return {
                    text: `No challenge queued for ${_challengeSlotLabel(slotId)} yet — create one with the ⚔ Challenge button.`,
                    primary: null
                };
            }
            return {
                text: `${pendingSlot.length} challenge${pendingSlot.length !== 1 ? 's' : ''} queued.`,
                primary: { label: 'Open Lobby ▶', action: () => window.advanceSlot(slotId) }
            };
        }

        if (sub === 'lobby') {
            return {
                text: _lobbyWaitText(),
                primary: {
                    label: 'Force Ready',
                    action: () => _openFlowConfirm({
                        title: `Force Challenge ${n} Ready?`,
                        bodyHtml: '<p>All players are marked ready <strong>without</strong> confirming Discord or the game lobby, and the challenge moves straight to playing. There is no un-ready.</p>',
                        confirmLabel: 'Force Ready',
                        danger: true,
                        onConfirm: () => window.forceAllReady(slotId)
                    })
                }
            };
        }

        // playing
        const available = _excludeLiveConflicts(pendingSlot);
        if (available.length > 0) {
            const next = available[0];
            const label = _matchShortLabel(next);
            const liveNote = ongoingSlot.length > 0 ? `${ongoingSlot.length} live · ` : '';
            return {
                text: `${liveNote}Next up: ${_esc(label)}.`,
                primary: { label: `▶ Start ${label}`, action: () => window.startMatch(next.id) }
            };
        }
        if (ongoingSlot.length > 0) {
            return {
                text: `${ongoingSlot.length} challenge${ongoingSlot.length !== 1 ? 's' : ''} live — click its card to record the result.`,
                primary: null
            };
        }
        if (pendingSlot.length > 0) {
            return {
                text: `${pendingSlot.length} challenge${pendingSlot.length !== 1 ? 's' : ''} queued, but all share a player with a live match — resolve that match first.`,
                primary: null
            };
        }
        return {
            text: 'Result confirmed.',
            primary: { label: `Mark ${_challengeSlotLabel(slotId)} Done ▶`, action: () => window.advanceSlot(slotId) }
        };
    }

    /** Holds the live closure for each challenge slot's primary button. */
    const _challengeSlotPrimaryActions = { challenge1: null, challenge2: null, challenge3: null, challenge4: null };
    window.runChallengeSlotPrimaryAction = (slotId) => {
        const fn = _challengeSlotPrimaryActions[slotId];
        if (fn) fn();
    };

    function _renderChallengeSlotCards(phase) {
        let container = document.getElementById('challengeSlotCards');
        const panel = document.getElementById('flowPanel');
        if (phase !== 'challenge_game') {
            if (container) container.style.display = 'none';
            CHALLENGE_SLOT_IDS.forEach(id => { _challengeSlotPrimaryActions[id] = null; });
            return;
        }
        if (!container && panel) {
            container = document.createElement('div');
            container.id = 'challengeSlotCards';
            container.className = 'match-slot-panels';
            panel.appendChild(container);
        }
        if (!container) return;

        // Only show slots that are actually in use this challenge_game
        // entry (0-4 concurrent challenges is legitimate — unlike Match
        // 1/2, an untouched challenge slot isn't "waiting for setup", it's
        // just not being used this round).
        const used = CHALLENGE_SLOT_IDS.filter(id =>
            _phaseManager.getSlotSubPhase(id) !== 'setup' || _phaseManager.getSlotMatchDetails(id).length > 0);
        if (used.length === 0) {
            container.style.display = 'none';
            return;
        }
        container.style.display = '';

        container.innerHTML = used.map(slotId => {
            const sub = _phaseManager.getSlotSubPhase(slotId);
            const step = _computeChallengeSlotStep(slotId);
            const isDone = sub === 'done';

            _challengeSlotPrimaryActions[slotId] = step.primary && !step.primary.disabled ? step.primary.action : null;
            const btnHtml = step.primary
                ? `<button class="btn-small primary" ${step.primary.disabled ? 'disabled' : ''} onclick="runChallengeSlotPrimaryAction('${slotId}')">${_esc(step.primary.label)}</button>`
                : '';

            const liveMatchesHtml = sub === 'playing'
                ? _ongoingChallengeSlotMatches(slotId).map(game => {
                    const gameName = (typeof getGameDisplayName === 'function')
                        ? getGameDisplayName(game.game || game.gameType) : (game.game || 'Match');
                    const matchup = _matchupHtml(game);
                    // Team-level line ("Tiimi 1 vs Tiimi 2 (split: Tiimi 4)", 3v3) from the same
                    // detail the lobby card shows, so the admin reads teams first, players second.
                    const detail = (_phaseManager.getSlotMatchDetails(slotId) || []).find(d => d.id === game.id);
                    const teamsLine = detail ? _phaseManager.describeMatchSides(detail) : '';
                    const format = detail && /^[1-9]\d*(v[1-9]\d*)+$/.test(detail.format || '') ? detail.format : '';
                    const voteButtonsHtml = _liveMatchVoteButtonsHtml(game);
                    return `
                        <div class="live-match-card">
                            <div class="live-match-info">
                                <span class="live-match-game">${_esc(game.matchNumber ? '#' + game.matchNumber + ' ' : '')}${_esc(gameName)}${format ? ` <span class="live-match-format">${format}</span>` : ''}</span>
                                ${teamsLine ? `<span class="live-match-teams">${_tn(teamsLine)}</span>` : ''}
                                <div class="live-match-players">${matchup}</div>
                            </div>
                            <div class="live-match-actions">
                                <button class="btn-small primary" onclick="event.stopPropagation(); openQuickConfirm(${game.id})">${ICON_SVGS.check} Confirm Game Result</button>
                                <button class="btn-small secondary" onclick="event.stopPropagation(); openEditMatchModal(${game.id})" title="Edit live match (players / game)">${ICON_SVGS.settings}</button>
                                <button class="btn-small secondary" onclick="event.stopPropagation(); revertMatchToQueue(${game.id})" title="Move back to queue (undo start)">${ICON_SVGS.rewind}</button>
                            </div>
                        </div>
                        ${voteButtonsHtml}`;
                }).join('')
                : '';

            const detailsHtml = (sub === 'setup' || sub === 'lobby')
                ? _phaseManager.renderSlotDetailsHtml(slotId, { players: sub === 'lobby' })
                : '';

            return `
                <div class="match-slot-panel${isDone ? ' slot-done' : ''}">
                    <div class="match-slot-header">
                        <span class="match-slot-icon">${ICON_SVGS.swords}</span>
                        <span class="match-slot-name">${_esc(_challengeSlotLabel(slotId))} — ${_esc(sub)}</span>
                    </div>
                    <div class="match-slot-guidance">${_esc(step.text)}</div>
                    ${detailsHtml}
                    ${liveMatchesHtml}
                    ${btnHtml}
                    <button class="btn-small secondary slot-force-advance" onclick="forceAdvanceSlot('${slotId}')" title="Last resort: skip this card's requirements (asks for confirmation)" ${isDone ? 'style="display:none"' : ''}>${ICON_SVGS.triangleAlert} Stuck? Force advance…</button>
                </div>`;
        }).join('');
    }

    // ── Timeline Track ──

    /**
     * Map any phase to its position in the simplified admin timeline.
     * Spell windows and sub-phases map to the nearest main phase.
     */
    function _getTimelineIndex(phase) {
        // Direct match
        const directIdx = ADMIN_PHASE_ORDER.indexOf(phase);
        if (directIdx >= 0) return directIdx;

        // Map sub-phases to their parent timeline step
        const mapping = {
            scoring_hex: 0,         // part of scoring block
            spell_window_1: 1,      // between hex1 and hex2
            hex_placement_2: 1,     // part of hex block
            spell_window_2: 2,      // part of challenges block
            spell_window_3: 3,      // after challenge_game
            spell_window_4: 4,      // after board_resolved
            round_advance: 6        // past end
        };
        return mapping[phase] ?? -1;
    }

    function _renderTimeline(currentPhase) {
        const container = document.getElementById('flowTimeline');
        if (!container) return;

        // For pre_game_setup and tournament_end, show simplified timeline
        if (currentPhase === 'pre_game_setup') {
            container.innerHTML = '<span class="flow-tl-step active"><span class="flow-tl-dot"></span><span class="flow-tl-label">Setup</span></span>';
            return;
        }
        if (currentPhase === 'tournament_end') {
            container.innerHTML = '<span class="flow-tl-step active"><span class="flow-tl-dot"></span><span class="flow-tl-label">Tournament Complete</span></span>';
            return;
        }

        // Break: show break step highlighted
        if (currentPhase === 'break') {
            let html = '';
            ADMIN_PHASE_ORDER.forEach((p, i) => {
                if (i > 0) html += '<span class="flow-tl-connector done"></span>';
                html += `<span class="flow-tl-step done"><span class="flow-tl-dot"></span><span class="flow-tl-label">${PHASE_LABELS[p] || p}</span></span>`;
            });
            html = '<span class="flow-tl-step active"><span class="flow-tl-dot"></span><span class="flow-tl-label">' + ICON_SVGS.pause + ' Break</span></span>' +
                   '<span class="flow-tl-connector"></span>' + html;
            container.innerHTML = html;
            return;
        }

        const effectiveIdx = _getTimelineIndex(currentPhase);

        let html = '';
        ADMIN_PHASE_ORDER.forEach((p, i) => {
            if (i > 0) {
                const connDone = i <= effectiveIdx;
                html += `<span class="flow-tl-connector${connDone ? ' done' : ''}"></span>`;
            }

            let state = 'future';
            if (i < effectiveIdx) state = 'done';
            else if (i === effectiveIdx || p === currentPhase) state = 'active';

            html += `<span class="flow-tl-step ${state}">` +
                    `<span class="flow-tl-dot"></span>` +
                    `<span class="flow-tl-label">${PHASE_LABELS[p] || p}</span>` +
                    `</span>`;
        });

        container.innerHTML = html;
    }

    // ── Phase Header (icon + name + round) ──

    function _renderPhaseHeader(phase) {
        const iconEl = document.getElementById('flowPhaseIcon');
        const nameEl = document.getElementById('flowPhaseName');
        const roundEl = document.getElementById('flowRoundBadge');

        if (iconEl) iconEl.innerHTML = PHASE_ICONS[phase] || '';
        if (nameEl) nameEl.textContent = PHASE_LABELS[phase] || phase;

        if (roundEl) {
            const round = gameState.currentPhase?.roundNumber || 0;
            roundEl.textContent = round > 0 ? `Round ${round}` : '';
            roundEl.style.display = round > 0 ? '' : 'none';
        }
    }

    // ══════════════════════════════════════════════════════════════
    //  NEXT STEP — one contextual prompt + primary action per phase
    // ══════════════════════════════════════════════════════════════

    /**
     * Compute the guided next step for the current phase.
     * @returns {{
     *   text: string,                       // HTML guidance shown in the prompt
     *   primary: {label, action, disabled, title}|null,  // the ONE primary button
     *   primaryIsAdvance: boolean           // true → hide the small Next Phase button
     * }}
     */
    function _computeNextStep(phase) {
        const gs = gameState;
        const reqs = _phaseManager.getPhaseRequirements();
        const round = gs.currentPhase?.roundNumber || 0;
        const advance = () => window.advancePhase();

        switch (phase) {

            case 'pre_game_setup':
                return {
                    text: 'Mark room hexes on the board and give every team at least 2 players. Then begin the tournament.',
                    primary: {
                        label: 'Begin Tournament ▶',
                        action: () => _openFlowConfirm({
                            title: 'Begin Tournament?',
                            bodyHtml: '<p>This starts <strong>Round 1</strong>. The flow only moves forward — there is no going back to setup.</p>',
                            confirmLabel: 'Begin ' + ICON_SVGS.play,
                            onConfirm: advance
                        }),
                        disabled: !reqs.allMet,
                        title: reqs.allMet ? '' : 'Complete the setup requirements first'
                    },
                    primaryIsAdvance: true
                };

            case 'scoring_vp':
                return {
                    text: round <= 1
                        ? 'First round — no victory points to review yet.'
                        : 'Review victory points from last round’s match wins (VPs were granted when results were confirmed).',
                    primary: { label: 'Continue ▶', action: advance },
                    primaryIsAdvance: true
                };

            case 'scoring_hex': {
                if (round <= 1) {
                    return {
                        text: 'First round — no territory points yet.',
                        primary: { label: 'Continue ▶', action: advance },
                        primaryIsAdvance: true
                    };
                }
                const alreadyAwarded = (gs.pointsHistory || []).some(e => e.round === round);
                if (alreadyAwarded) {
                    return {
                        text: 'Territory points for this round are already awarded.',
                        primary: { label: 'Continue ▶', action: advance },
                        primaryIsAdvance: true
                    };
                }
                const preview = _computeRoundPointsPreview();
                if (preview.total <= 0) {
                    return {
                        text: 'No heart hexes are controlled — no territory points this round.',
                        primary: { label: 'Continue ▶', action: advance },
                        primaryIsAdvance: true
                    };
                }
                return {
                    text: `Heart-hex territory points are ready: <strong>${preview.total}</strong> pts total.` +
                          (preview.frozenCount > 0 ? ` (${preview.frozenCount} contested hex(es) frozen.)` : '') +
                          ' You’ll see a preview before anything is committed.',
                    primary: { label: 'Award Points ▶', action: () => window.confirmScoringHexAdvance() },
                    primaryIsAdvance: true
                };
            }

            case 'hex_placement_1':
            case 'hex_placement_2': {
                const slotLabel = phase === 'hex_placement_1' ? 'Match 1' : 'Match 2';
                const relevant = _relevantPendingWinsForPhase(phase);
                const hexCount = relevant.reduce((sum, w) => sum + w.teamIds.length, 0);
                if (hexCount > 0) {
                    const names = relevant.flatMap(w => w.teamNames || []).join(', ');
                    return {
                        text: `<strong>${hexCount}</strong> team${hexCount !== 1 ? 's' : ''} (${slotLabel}: <strong>${_tn(names)}</strong>) must place hex plates — click hexes on the board to assign them.`,
                        primary: { label: 'Waiting for placements…', action: null, disabled: true },
                        primaryIsAdvance: true
                    };
                }
                return {
                    text: `No pending ${slotLabel} hex placement.`,
                    primary: { label: 'Continue ▶', action: advance },
                    primaryIsAdvance: true
                };
            }

            case 'spell_window_1':
            case 'spell_window_2':
            case 'spell_window_3':
            case 'spell_window_4': {
                const sp = gs.spellPhase;
                let extra = '';
                if (phase === 'spell_window_3') {
                    const gamesPlayed = gs.currentPhase?.challengeGamesPlayed || 0;
                    extra = ` Challenge games this round: <strong>${gamesPlayed}</strong>/7.`;
                }
                if (sp?.isActive) {
                    const done = sp.teamsCompleted?.length || 0;
                    const total = sp.turnOrder?.length || 0;
                    const allDone = total > 0 && done >= total;
                    if (allDone) {
                        return {
                            text: 'All teams finished casting spells.' + extra,
                            primary: { label: 'Continue ▶', action: advance },
                            primaryIsAdvance: true
                        };
                    }
                    return {
                        text: `Spell phase active — <strong>${done}/${total}</strong> teams done.` + extra,
                        primary: { label: `Spells ${done}/${total}…`, action: null, disabled: true },
                        primaryIsAdvance: true
                    };
                }
                return {
                    text: (gs.spellsActive === true
                        ? 'Spell window — digital spell turns are done (or no team holds a spell). Continue when ready.'
                        : 'Spell window — teams cast at the table. Log each used spell in the Spell Log, then continue.') + extra,
                    primary: { label: 'Continue ▶', action: advance },
                    primaryIsAdvance: true
                };
            }

            case 'challenges': {
                const pendingCh = _pendingChallengeMatches();
                if (pendingCh.length > 0) {
                    return {
                        text: `<strong>${pendingCh.length}</strong> challenge match${pendingCh.length !== 1 ? 'es' : ''} queued. Continue to play ${pendingCh.length !== 1 ? 'them' : 'it'}.`,
                        primary: { label: 'Continue ▶', action: advance },
                        primaryIsAdvance: true
                    };
                }
                return {
                    text: 'Challenges are optional — create one if a team requests a heart-hex dispute (⚔ button). Otherwise continue and the challenge step is skipped this round.',
                    primary: {
                        label: 'Continue — No Challenges ▶',
                        action: () => _openFlowConfirm({
                            title: 'Skip Challenges?',
                            bodyHtml: '<p>No team has requested a heart-hex dispute this round?</p>' +
                                      '<p>The challenge step is skipped. The only way back this round is the Spell Window loop after Board Check.</p>',
                            confirmLabel: 'Skip — No Challenges ' + ICON_SVGS.play,
                            onConfirm: advance
                        })
                    },
                    primaryIsAdvance: true
                };
            }

            // Up to 4 challenges progress independently now (mirrors
            // matches_in_progress's Match 1/2 slots — see phase-manager.js's
            // CHALLENGE_SLOT_IDS) — no single "the" primary action for this
            // phase, each challenge slot gets its own card + action button,
            // rendered by _renderChallengeSlotCards(). This just supplies
            // the guidance text and the Continue button, which only enables
            // once PhaseManager reports every used slot done (see
            // phase-manager.js allChallengeSlotsDone()). The OLD flat
            // single-challenge machinery (isChallengeLobbyActive/
            // getChallengeLobbyState/openChallengeLobby/forceAllChallengeReady)
            // is intentionally no longer driven from here — it stays working
            // for any other caller, but this guided view now goes through
            // the same generic per-slot machinery Match 1/2 already use.
            case 'challenge_game': {
                const used = CHALLENGE_SLOT_IDS.filter(id =>
                    _phaseManager.getSlotSubPhase(id) !== 'setup' || _phaseManager.getSlotMatchDetails(id).length > 0);
                const allDone = _phaseManager.allChallengeSlotsDone();
                if (used.length === 0) {
                    return {
                        text: 'Challenges are optional — create one if a team requests a heart-hex dispute (⚔ button). Otherwise continue and the challenge step is skipped this round.',
                        primary: {
                            label: 'Continue — No Challenges ▶',
                            action: () => _openFlowConfirm({
                                title: 'Skip Challenge Games?',
                                bodyHtml: '<p>No team has a challenge in flight?</p><p>Continues past the challenge game step for this round.</p>',
                                confirmLabel: 'Skip — No Challenges ' + ICON_SVGS.play,
                                onConfirm: advance
                            })
                        },
                        primaryIsAdvance: true
                    };
                }
                const summaries = used.map(id =>
                    `${_esc(_challengeSlotLabel(id))}: ${_phaseManager.getSlotSubPhase(id)}`);
                return {
                    text: allDone
                        ? 'All challenge slots complete.'
                        : `${summaries.join(' · ')} — see the challenge cards below.`,
                    primary: allDone ? { label: 'Continue ▶', action: advance } : null,
                    primaryIsAdvance: true
                };
            }

            // Match 1 and Match 2 progress independently now, so there's no
            // single "the" primary action for this phase — each slot gets
            // its own action button, rendered by _renderMatchSlotCards().
            // This just supplies the guidance text and the Next Phase
            // button, which only enables once PhaseManager reports both
            // slots done (see phase-manager.js getSlotRequirements).
            case 'matches_in_progress': {
                const summaries = [1, 2].map(slot => {
                    const sub = _phaseManager.getSlotSubPhase(slot);
                    return `Match ${slot}: ${sub}`;
                });
                const bothDone = _phaseManager.bothSlotsDone();
                return {
                    text: bothDone
                        ? 'Both matches complete.'
                        : `${summaries.join(' · ')} — see the match cards below.`,
                    primary: bothDone ? {
                        label: 'End Round ▶',
                        action: () => _openFlowConfirm({
                            title: `End Round ${round}?`,
                            bodyHtml: '<p>Both matches are complete. This ends the round and begins the next one — there is no way back.</p>',
                            confirmLabel: 'End Round ' + ICON_SVGS.play,
                            onConfirm: advance
                        })
                    } : null,
                    primaryIsAdvance: true
                };
            }

            case 'board_resolved':
                return {
                    text: 'Check that hex control on the board matches reality. Resolve any disputes before continuing.',
                    primary: { label: 'Board Verified ▶', action: advance },
                    primaryIsAdvance: true
                };

            case 'round_advance':
                return {
                    text: 'Round complete. Advancing…',
                    primary: null,
                    primaryIsAdvance: true
                };

            case 'break': {
                const returnTo = gs.currentPhase?.returnToPhase;
                const returnLabel = returnTo ? (PHASE_LABELS[returnTo] || returnTo) : null;
                return {
                    text: 'Break in progress.' + (returnLabel ? ` Ends back at <strong>${_esc(returnLabel)}</strong>.` : ''),
                    primary: { label: 'End Break ▶', action: () => window.endBreak() },
                    primaryIsAdvance: true
                };
            }

            case 'tournament_end':
                return {
                    text: 'Tournament complete! View final standings on the View and Stats pages.',
                    primary: null,
                    primaryIsAdvance: true
                };

            default:
                return {
                    text: '',
                    primary: { label: 'Continue ▶', action: advance, disabled: !reqs.allMet },
                    primaryIsAdvance: true
                };
        }
    }

    function _renderNextStepText(step) {
        const el = document.getElementById('flowGuidance');
        if (el) el.innerHTML = step.text || '';
    }

    // ── Action Items (requirements + pending hex + voted matches) ──

    function _renderActionItems(phase) {
        const container = document.getElementById('flowActions');
        if (!container) return;

        let html = '';

        // 1) Phase requirements from PhaseManager
        const reqs = _phaseManager.getPhaseRequirements();
        reqs.items.forEach(r => {
            const cls = r.met ? 'req-met' : 'req-unmet';
            const icon = r.met ? ICON_SVGS.check : ICON_SVGS.x;
            html += `<span class="flow-action-item ${cls}">` +
                    `<span class="flow-action-icon">${icon}</span> ${_esc(r.label)}</span>`;
        });

        // 2) Pending hex placements (scoped to this phase's slot, if applicable)
        const pendingHex = _relevantPendingWinsForPhase(phase);
        pendingHex.forEach(win => {
            const matchLabel = win.matchNumber ? `#${win.matchNumber}` : '';
            win.teamIds.forEach((teamId, idx) => {
                const teamName = win.teamNames?.[idx] || `Team ${teamId}`;
                const team = gameState?.teams?.find(t => String(t.id) === String(teamId));
                const color = team?.color || 'var(--accent-warning)';
                html += `<span class="flow-action-item action-pending" title="Match ${matchLabel}: ${teamName} needs to place a hex plate">` +
                        `<span class="flow-action-icon">${ICON_SVGS.hexagon}</span> ` +
                        `<span class="flow-action-team" style="color: ${color}">${_tn(teamName)}</span> hex` +
                        `<button class="flow-waive-btn" onclick="confirmWaiveHex(${win.matchNumber || 0}, '${String(teamId)}')" title="Waive this placement (team absent/declined)">&times;</button></span>`;
            });
        });

        // 3) Voted matches awaiting admin confirmation
        // (votes currently arrive on completed matches — don't filter to ongoing
        // like the original adapter did, or the pills never show)
        const queue = gameState.gameQueue || [];
        const votedMatches = queue.filter(m => !m.isBreak && m.votes && m.votes.length > 0 && !m.adminConfirmed);
        votedMatches.forEach(m => {
            const gameName = (typeof getGameDisplayName === 'function') ? getGameDisplayName(m.game) : (m.game || 'Match');
            const label = m.matchNumber ? `#${m.matchNumber} ${gameName}` : gameName;
            html += `<span class="flow-action-item action-vote" title="Players voted on result for ${label}">` +
                    `<span class="flow-action-icon">${ICON_SVGS.vote}</span> Vote: ${_esc(label)}</span>`;
        });

        container.innerHTML = html;
    }

    // ── Controls (primary action + Next Phase, Force, Break, Spells, Loop) ──

    function _renderControls(phase, step) {
        const primaryBtn = document.getElementById('flowPrimaryBtn');
        const advBtn = document.getElementById('advancePhaseBtn');
        const forceBtn = document.getElementById('forceAdvanceBtn');
        const breakBtn = document.getElementById('insertBreakBtn');
        const lobbyControls = document.getElementById('lobbyAdminControls');
        const breakBadge = document.getElementById('breakIntervalBadge');
        const extraControls = document.getElementById('phaseExtraControls');

        const reqs = _phaseManager.getPhaseRequirements();

        // Primary contextual action
        if (primaryBtn) {
            if (!step.primary) {
                primaryBtn.style.display = 'none';
                _primaryAction = null;
            } else {
                primaryBtn.style.display = '';
                primaryBtn.textContent = step.primary.label;
                primaryBtn.disabled = !!step.primary.disabled;
                primaryBtn.title = step.primary.title || '';
                _primaryAction = step.primary.disabled ? null : step.primary.action;
            }
        }

        // Small Next Phase button — only when the primary action is NOT advancement
        if (advBtn) {
            const show = !step.primaryIsAdvance &&
                         phase !== 'break' && phase !== 'tournament_end' && phase !== 'round_advance';
            advBtn.style.display = show ? '' : 'none';
            advBtn.innerHTML = 'Next Phase ' + ICON_SVGS.play;
            advBtn.disabled = !reqs.allMet;
            advBtn.onclick = () => window.advancePhase();
        }

        if (forceBtn) {
            forceBtn.style.display = (phase === 'tournament_end' || phase === 'break' || phase === 'pre_game_setup') ? 'none' : '';
        }

        if (breakBtn) {
            breakBtn.style.display = (phase === 'break' || phase === 'tournament_end' || phase === 'pre_game_setup') ? 'none' : '';
        }

        // God-only Set Phase corrector button
        let setPhaseBtn = document.getElementById('setPhaseBtn');
        const isGod = typeof currentUserRole !== 'undefined' && currentUserRole === 'god';
        const moreMenu = document.getElementById('cbMoreMenu');
        if (isGod && !setPhaseBtn && (moreMenu || (breakBtn && breakBtn.parentElement))) {
            setPhaseBtn = document.createElement('button');
            setPhaseBtn.id = 'setPhaseBtn';
            setPhaseBtn.className = moreMenu ? 'cb-menu-item danger' : 'btn-small secondary';
            setPhaseBtn.title = 'Set phase directly (god-only recovery tool)';
            setPhaseBtn.innerHTML = ICON_SVGS.settings + ' Set Phase';
            setPhaseBtn.onclick = () => window.openSetPhaseModal();
            if (moreMenu) moreMenu.appendChild(setPhaseBtn);
            else breakBtn.parentElement.appendChild(setPhaseBtn);
        }
        if (setPhaseBtn) setPhaseBtn.style.display = isGod ? '' : 'none';

        // Phase-specific extra controls (Create Challenge shortcut)
        if (extraControls) {
            if (phase === 'challenges') {
                extraControls.style.display = '';
                extraControls.innerHTML =
                    '<button class="btn-small challenge" onclick="openMatchDialog(\'challenge\')" title="Create a challenge match (heart-hex dispute)">' + ICON_SVGS.swords + ' Challenge</button>';
            } else {
                extraControls.style.display = 'none';
                extraControls.innerHTML = '';
            }
        }

        // Lobby ready admin controls — for matches_in_progress, each slot's
        // own "Force Ready" button already lives on its match slot card
        // (_renderMatchSlotCards), since the two slots' lobby state differs.
        if (lobbyControls) {
            lobbyControls.style.display = 'none';
            lobbyControls.innerHTML = '';
        }

        // Spell window controls (Loop, Spell Log toggle)
        _renderSpellWindowControls(phase);

        // Spell phase turn indicator + Skip Turn / End Spell Phase —
        // mirrors god-app.js's updateDisplay() (checkTurnAdvancement()
        // detects a team.html direct write and advances currentTeamIndex;
        // renderSpellPhaseControls() draws "Turn: <Team> (done/total)" plus
        // the admin override buttons into #spellPhaseAdminControls). Was
        // never wired on admin.html — its container didn't exist in the
        // markup either, so this whole panel was previously a no-op on
        // both pages, not just this one.
        if (_spellEngine && gameState.spellPhase?.isActive) {
            _spellEngine.checkTurnAdvancement();
            _spellEngine.renderSpellPhaseControls();
        }

        // Break interval badge
        if (breakBadge) {
            const bs = gameState.breakSettings;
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

    function _renderSpellWindowControls(phase) {
        const container = document.getElementById('spellWindowControls');
        if (!container) return;

        if (!_phaseManager.isSpellWindow(phase)) {
            container.style.display = 'none';
            container.innerHTML = '';
            _spellLogOpen = false;
            const bar = document.getElementById('spellLogBar');
            const entriesEl = document.getElementById('spellLogEntries');
            if (bar) bar.style.display = 'none';
            if (entriesEl) entriesEl.style.display = 'none';
            return;
        }

        container.style.display = '';
        let html = '';

        // Digital spells start their turns automatically on entering the
        // window (phase-manager.js). "Start spell turns" stays in ⋯ More as
        // a recovery tool only (e.g. after Set Phase landed in a window).
        const startItem = document.getElementById('beginSpellsMenuItem');
        if (startItem) startItem.hidden = !(gameState.spellsActive === true && !gameState.spellPhase?.isActive);

        // Physical spells: the admin logs every used spell, so the Spell Log
        // opens by itself once per spell window (closing it is respected
        // until the next window).
        const windowKey = `${gameState.currentPhase?.roundNumber}:${phase}:${gameState.currentPhase?.startedAt}`;
        if (gameState.spellsActive !== true && _spellLogAutoOpenedFor !== windowKey) {
            _spellLogAutoOpenedFor = windowKey;
            _spellLogOpen = true;
        }

        const loopInfo = _phaseManager.getLoopInfo();
        // spell_window_4 -> challenges has no "anything pending?" gate in
        // phase-manager.js (unlike spell_window_3's max-games check) — it's
        // unconditionally offered as a "let a team add a late challenge"
        // escape hatch. But you can't actually CREATE a challenge from the
        // spell window itself (the ⚔ button only exists on the challenges
        // phase screen), so showing an always-on "Loop" button here when
        // nothing is pending reads as something needing attention when it
        // isn't. Hide it in that case on admin.html specifically — the
        // capability isn't lost, a god user can still reach `challenges`
        // via Set Phase if a team decides late.
        const hasChallengeToLoopTo = phase !== 'spell_window_4' ||
            _pendingChallengeMatches().length > 0 || _ongoingChallengeMatches().length > 0;
        if (loopInfo.canLoop && hasChallengeToLoopTo) {
            html += `<button class="btn-small secondary" onclick="loopBack()" title="${_esc(loopInfo.label)}">${_esc(loopInfo.label)}</button>`;
        } else if (loopInfo.target && !loopInfo.canLoop) {
            html += `<span style="font-size: 0.75rem; color: var(--text-tertiary);">${_esc(loopInfo.label)}</span>`;
        }

        html += `<button class="btn-small secondary" onclick="toggleSpellLogBar()" title="Log which team used which spell">📜 Spell Log</button>`;

        container.innerHTML = html;
    }

    // ── Broadcast Bar (collapsed behind the 📢 toggle) ──

    function _renderBroadcastBar() {
        const bar = document.getElementById('broadcastBar');
        const toggle = document.getElementById('broadcastToggleBtn');
        if (!bar) return;

        const hasMessage = !!gameState.broadcastMessage?.text;
        if (toggle) toggle.classList.toggle('active', hasMessage);

        bar.style.display = _broadcastOpen ? 'flex' : 'none';

        const broadcastInput = document.getElementById('broadcastInput');
        if (broadcastInput && hasMessage && !broadcastInput.value) {
            broadcastInput.value = gameState.broadcastMessage.text;
        }
    }

    // ── Spell Log Bar (collapsed behind the 📜 toggle, visible only during spell windows) ──

    // The hex a spell acted on is never typed as a coordinate: the admin
    // picks it on the board (startSpellHexPickMode in admin.js) and confirms
    // what they picked. Only this module state remembers it until + Add.
    let _spellLogHex = null; // { coord, label } | null

    function _describeHexForAdmin(coord) {
        const m = String(coord || '').match(/q(-?\d+)r(-?\d+)/);
        let type = 'normal';
        try { if (m && window.boardModule?.getHexType) type = boardModule.getHexType(parseInt(m[1], 10), parseInt(m[2], 10)); } catch (e) { /* board not ready */ }
        const isRoom = type === 'room' || (gameState?.rooms || []).includes(coord);
        const kind = isRoom ? 'room hex'
            : type === 'mountain-heart' ? 'Mountain Heart hex'
            : type === 'side-heart' ? 'Side Heart hex'
            : type === 'starting-location' ? 'starting hex' : 'hex';
        const owner = gameState?.board?.[coord];
        const team = owner != null ? (gameState.teams || []).find(t => String(t.id) === String(owner)) : null;
        return team ? `${kind} held by ${team.name || 'Team ' + team.id}` : `empty ${kind}`;
    }

    function _markSpellLogHex(coord) {
        document.querySelectorAll('#hexBoard .spell-log-hex-chosen').forEach(h => h.classList.remove('spell-log-hex-chosen'));
        if (coord) document.querySelector(`#hexBoard [data-coord="${coord}"]`)?.classList.add('spell-log-hex-chosen');
    }

    function _applySpellLogHexChip() {
        const chip = document.getElementById('spellLogHexChip');
        const text = document.getElementById('spellLogHexChipText');
        const btn = document.getElementById('spellLogHexBtn');
        if (!chip || !text || !btn) return;
        if (_spellLogHex) {
            text.innerHTML = _tn(_spellLogHex.label);
            chip.hidden = false;
            btn.textContent = 'Change hex';
        } else {
            chip.hidden = true;
            btn.textContent = 'Pick hex on board';
        }
        _markSpellLogHex(_spellLogHex ? _spellLogHex.coord : null);
    }

    function _setSpellLogHex(coord) {
        _spellLogHex = coord ? { coord, label: _describeHexForAdmin(coord) } : null;
        _applySpellLogHexChip();
    }

    window.spellLogClearHex = () => _setSpellLogHex(null);

    /** "to the target" is offered only while a target team is chosen. */
    window.spellLogTargetChanged = () => {
        const target = document.getElementById('spellLogTargetSelect')?.value || '';
        const who = document.getElementById('spellLogPointsWho');
        if (!who) return;
        const opt = [...who.options].find(o => o.value === 'target');
        if (opt) opt.disabled = !target;
        if (!target && who.value === 'target') who.value = 'caster';
    };

    /** Enter pick-on-board mode for the spell log; any hex on the board is a candidate. */
    window.spellLogPickHex = () => {
        if (typeof startSpellHexPickMode !== 'function') return;
        const coords = [...document.querySelectorAll('#hexBoard [data-coord]')].map(h => h.dataset.coord);
        if (coords.length === 0) { showStatus('The board is not drawn yet.', 'warning'); return; }
        const layout = window.AdminLayout;
        if (layout?.getMode && layout?.toggle && window.innerWidth < 901 && layout.getMode() !== 'board') layout.toggle();
        document.getElementById('hexBoard')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.body.classList.add('spell-log-picking');
        const leave = () => document.body.classList.remove('spell-log-picking');
        startSpellHexPickMode(coords, 'Spell log: click the hex the spell acted on', (coord) => {
            leave();
            _markSpellLogHex(coord);
            const label = _describeHexForAdmin(coord);
            _openFlowConfirm({
                title: 'Is this the right hex?',
                bodyHtml: `<p>You picked the <strong>${_tn(label)}</strong>. It is outlined in gold on the board.</p><p>Is this the hex the spell acted on?</p>`,
                confirmLabel: 'Yes, this hex',
                onConfirm: () => {
                    _setSpellLogHex(coord);
                    document.getElementById('spellLogBar')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                },
                secondaryLabel: 'Pick again',
                onSecondary: () => { _markSpellLogHex(_spellLogHex ? _spellLogHex.coord : null); window.spellLogPickHex(); }
            });
        }, () => { leave(); _markSpellLogHex(_spellLogHex ? _spellLogHex.coord : null); });
    };

    function _renderSpellLogBar() {
        const bar = document.getElementById('spellLogBar');
        const entriesEl = document.getElementById('spellLogEntries');
        if (!bar || !entriesEl) return;
        _applySpellLogHexChip();

        bar.style.display = _spellLogOpen ? 'flex' : 'none';
        entriesEl.style.display = _spellLogOpen ? '' : 'none';
        if (!_spellLogOpen) return;

        const teams = gameState.teams || [];

        // Team chips are rebuilt on EVERY render (unlike the old lazily-filled
        // <select>) so renames and colour edits show up immediately. The
        // selection is pure local UI state: keep it across renders, but fall
        // back to the first team when it was never set or its team is gone.
        if (!teams.some(t => String(t.id) === String(_spellLogTeamId))) {
            _spellLogTeamId = teams.length ? teams[0].id : null;
        }

        const teamsEl = document.getElementById('spellLogTeams');
        if (teamsEl) {
            teamsEl.innerHTML = teams.map(team => {
                const color = _spellLogTeamColor(team);
                const selected = String(team.id) === String(_spellLogTeamId);
                // Selected = solid fill, unselected = outline only
                const style = selected
                    ? `background: ${color}; border-color: ${color}; color: #0b0d10;`
                    : `background: transparent; border-color: ${color}; color: ${color};`;
                return `<button type="button" class="spell-log-team-chip${selected ? ' selected' : ''}" ` +
                       `style="${style}" onclick="selectSpellLogTeam('${_esc(_jsStr(team.id))}')">` +
                       `${_esc(team.name || 'Team ' + team.id)}</button>`;
            }).join('');
        }

        // Card picker (data/spells.json, lazy) and target team select. Both
        // keep their current choice across renders; the target list is
        // rebuilt so renames show up.
        _fillSpellLogCards();
        const targetEl = document.getElementById('spellLogTargetSelect');
        if (targetEl) {
            const keep = targetEl.value;
            targetEl.innerHTML = '<option value="">No target</option>' + teams.map(t =>
                `<option value="${_esc(_jsStr(t.id))}">${_esc(t.name || 'Team ' + t.id)}</option>`).join('');
            if ([...targetEl.options].some(o => o.value === keep)) targetEl.value = keep;
            targetEl.onchange = () => window.spellLogTargetChanged();
            window.spellLogTargetChanged();
        }

        const log = gameState.spellWindowLog || [];
        entriesEl.innerHTML = log.length === 0
            ? '<p style="font-size: 0.8rem; color: var(--text-tertiary); padding: 4px 0;">No spells logged yet.</p>'
            : log.map(entry => {
                // entry.teamId is stored as a string; team.id may be numeric
                const team = teams.find(t => String(t.id) === String(entry.teamId));
                const color = _spellLogTeamColor(team);
                return `<div class="spell-log-entry" style="border-left: 3px solid ${color};">` +
                    `<span>${_tn(SpellLog.describeEntry(entry))}</span>` +
                    `<button class="remove-btn" onclick="removeSpellLogEntry('${_esc(entry.id)}')" title="Remove (reverses its points)">✕</button>` +
                `</div>`;
            }).join('');
    }

    /**
     * Fill #spellLogCardSelect once per element (the flow panel template is
     * re-stamped by _restoreFlowPanelDOM, which resets data-filled).
     */
    async function _fillSpellLogCards() {
        const sel = document.getElementById('spellLogCardSelect');
        if (!sel || sel.dataset.filled === '1' || sel.dataset.filling === '1') return;
        sel.dataset.filling = '1';
        const defs = await _loadSpellCastDefs();
        const live = document.getElementById('spellLogCardSelect');
        if (!live) return;
        live.innerHTML = SpellLog.cardOptionsHtml(defs, _esc);
        live.dataset.filled = '1';
        delete live.dataset.filling;
        // Typed name is the default (the list is hidden until the search bar
        // and the per-team spell inventory exist); keep Other selected.
        live.value = SpellLog.OTHER;
        window.spellLogCardChanged();
    }

    /** Show the free-text name only for "Other". */
    window.spellLogCardChanged = () => {
        const sel = document.getElementById('spellLogCardSelect');
        const other = document.getElementById('spellLogSpellInput');
        if (!sel || !other) return;
        const isOther = sel.value === SpellLog.OTHER || sel.hidden;
        other.hidden = !isOther;
    };

    /** Escape a value for embedding inside a single-quoted JS string literal. */
    function _jsStr(value) {
        return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    }

    const _HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

    /**
     * Team colour for spell-log chips/rows, sanitized so it is safe to
     * interpolate into an inline style attribute. Anything that isn't a plain
     * hex colour falls back to the adapter's usual neutral grey.
     */
    /**
     * Sides of a live card as columns: one player per line, each name in
     * its team colour, "vs" between the columns, so the admin can check
     * who plays on which side at a glance.
     * Returns HTML (names escaped, colours limited to plain hex).
     */
    function _matchupHtml(game) {
        const cols = (game.teams || game.sides || []).map(side => {
            const names = getMatchTeamPlayers(side).filter(p => p && p.name).map(p => {
                const c = (typeof p.teamColor === 'string' && _HEX_COLOR_RE.test(p.teamColor)) ? p.teamColor : '';
                return `<span class="live-match-player"${c ? ` style="color:${c}"` : ''}>${_esc(p.name)}</span>`;
            });
            return `<div class="live-match-side">${names.length ? names.join('') : '<span class="live-match-player">TBD</span>'}</div>`;
        });
        return cols.join('<span class="live-match-vs">vs</span>');
    }

    function _spellLogTeamColor(team) {
        let color = team?.color;
        if (!color && team && typeof getTeamColor === 'function') {
            try { color = getTeamColor(team.id); } catch (e) { color = null; }
        }
        return (typeof color === 'string' && _HEX_COLOR_RE.test(color)) ? color : '#888';
    }

    // ── Next-up queue highlight ──

    /**
     * Highlight the match the flow expects next: during challenge phases the
     * first pending challenge, during match phases the first pending regular
     * match, otherwise the first pending queue item.
     */
    function _highlightNextQueueItem() {
        const phase = _phaseManager?.getCurrentPhase() || '';
        let targets = [];
        // Same live-player-conflict exclusion as _computeSlotStep: never
        // highlight a queued match as "next" if its players are already
        // tied up in a currently-ongoing match elsewhere (TODO.md — the
        // NEXT badge disagreeing with the slot's own Next-up pick, and both
        // being wrong, was this exact bug).
        if (phase === 'challenges' || phase === 'challenge_game' ||
            phase === 'spell_window_2' || phase === 'spell_window_3') {
            // One badge candidate PER open challenge slot (Round 12A: up to
            // 4 concurrent challenges), not a single flat pick — otherwise
            // 3 of 4 slots waiting on their next challenge would badge
            // nothing at all. Playing slots first, same priority as the
            // matches_in_progress branch below.
            const pick = slotId => _excludeLiveConflicts(_pendingChallengeSlotMatches(slotId))[0];
            const playing = CHALLENGE_SLOT_IDS.filter(id => _phaseManager.isSlotPlaying(id)).map(pick);
            const anySlot = CHALLENGE_SLOT_IDS.map(pick);
            targets = [...playing, ...anySlot].filter(Boolean);
        } else if (phase === 'matches_in_progress') {
            // Per-slot pick, playing slots first — the panel's NEXT badge and
            // the slot card's own Next-up must agree. (The old branches keyed
            // on retired match_1_*/match_2_* phase names — dead since the
            // slot migration — and fell through to "first pending in the
            // whole queue", badging future-round imports.)
            const pick = slot => _excludeLiveConflicts(_pendingSlotMatches(slot))[0];
            targets = [
                (_phaseManager.isSlotPlaying(1) ? pick(1) : null),
                (_phaseManager.isSlotPlaying(2) ? pick(2) : null),
                pick(1), pick(2)
            ].filter(Boolean);
        }
        // Outside match/challenge phases nothing is "next to start" — badge
        // nothing rather than an arbitrary (possibly future-round) entry.

        const targetIds = new Set(targets.map(t => String(t.id)));
        const items = document.querySelectorAll('#matchQueue .queue-item');
        items.forEach(el => {
            el.classList.toggle('next-up',
                targetIds.has(String(el.dataset.queueId)) &&
                !el.classList.contains('ongoing'));
        });
    }

    // ── Show "Initialize Phases" prompt when currentPhase is missing ──

    function _renderPhaseInitPrompt() {
        const panel = document.getElementById('flowPanel');
        if (!panel) return;

        if (!gameState.teams) {
            panel.style.display = 'none';
            return;
        }

        if (gameState.currentPhase) return; // Phase system already active

        panel.style.display = '';
        panel.innerHTML =
            '<div class="flow-body" style="justify-content: center; padding: 18px 24px;">' +
                '<div class="flow-current" style="max-width: none;">' +
                    '<div class="flow-phase-header">' +
                        '<span class="flow-phase-icon">' + ICON_SVGS.settings + '</span>' +
                        '<div class="flow-phase-info">' +
                            '<span class="flow-phase-label">TOURNAMENT FLOW</span>' +
                            '<span class="flow-phase-name">Not initialized</span>' +
                        '</div>' +
                    '</div>' +
                    '<p class="flow-guidance">Initialize the phase system to guide tournament flow step by step.</p>' +
                '</div>' +
                '<div class="flow-controls">' +
                    '<button class="btn primary" onclick="initializePhaseSystem()">Initialize Flow</button>' +
                '</div>' +
            '</div>';
    }

    // ── Restore full Flow Panel DOM after init prompt replaced innerHTML ──

    function _restoreFlowPanelDOM() {
        const panel = document.getElementById('flowPanel');
        const template = document.getElementById('flowPanelTemplate');
        if (!panel || !template) return;
        // admin.html's <template> is the single source of this markup.
        panel.replaceChildren(template.content.cloneNode(true));
    }

    // ══════════════════════════════════════════════════════════════
    //  FLOW CONFIRM MODAL (generic guided-flow prompt)
    // ══════════════════════════════════════════════════════════════

    function _openFlowConfirm({ title, bodyHtml, confirmLabel, danger, onConfirm, secondaryLabel, onSecondary }) {
        const modal = document.getElementById('flowConfirmModal');
        if (!modal) {
            // Fallback: never block the admin if the modal is missing
            if (onConfirm) onConfirm();
            return;
        }
        const titleEl = document.getElementById('flowConfirmTitle');
        const bodyEl = document.getElementById('flowConfirmBody');
        const btn = document.getElementById('flowConfirmBtn');
        const secondaryBtn = document.getElementById('flowConfirmSecondaryBtn');

        if (titleEl) titleEl.textContent = title || 'Confirm';
        if (bodyEl) bodyEl.innerHTML = bodyHtml || '';
        if (btn) {
            btn.innerHTML = confirmLabel || 'Confirm';
            btn.className = danger ? 'btn danger' : 'btn primary';
            btn.onclick = () => {
                const fn = _flowConfirmAction;
                window.closeFlowConfirm();
                if (fn) fn();
            };
        }
        // Optional third action, for the rare case a confirm has a genuine
        // middle-ground choice (neither "do it" nor "cancel") — e.g. waive
        // + assign in one step instead of forcing the admin through two
        // separate modals. Hidden/cleared whenever not supplied, so every
        // other _openFlowConfirm call site is unaffected.
        if (secondaryBtn) {
            if (secondaryLabel && onSecondary) {
                secondaryBtn.style.display = '';
                secondaryBtn.innerHTML = secondaryLabel;
                secondaryBtn.onclick = () => {
                    window.closeFlowConfirm();
                    onSecondary();
                };
            } else {
                secondaryBtn.style.display = 'none';
                secondaryBtn.onclick = null;
            }
        }
        _flowConfirmAction = onConfirm || null;
        modal.style.display = 'flex';
    }

    window.closeFlowConfirm = () => {
        const modal = document.getElementById('flowConfirmModal');
        if (modal) modal.style.display = 'none';
        _flowConfirmAction = null;
    };

    // ══════════════════════════════════════════════════════════════
    //  POINTS PREVIEW (scoring_hex confirmation)
    // ══════════════════════════════════════════════════════════════

    /**
     * Compute the heart income each team would receive right now.
     *
     * Reads calculateHeartIncome() in board-module.js — the same function the
     * payout uses. It previously had its own copy of the +2/+1 values with no
     * multiplier, while awardRoundPoints() multiplied by the round's match
     * count: this dialog promised +2 for the mountain heart and the payout
     * then delivered +4. Both now come from one place, so what the TD is
     * shown is what the TD gets.
     */
    function _computeRoundPointsPreview() {
        const resolvingRound = (gameState.currentPhase?.roundNumber || 0) - 1;
        const { matchesPlayed, byTeam } =
            calculateHeartIncome(gameState, boardModule, resolvingRound);

        // Frozen hexes are excluded by calculateHeartIncome(); count them
        // here purely so the dialog can say how many are withheld.
        const contested = new Set();
        (gameState.gameQueue || []).forEach(m => {
            if (m.isChallenge && m.challengeHexCoord &&
                (m.status === 'pending' || m.status === 'ongoing')) {
                contested.add(m.challengeHexCoord);
            }
        });

        const teamIds = new Set((gameState.teams || []).map(t => String(t.id)));
        let frozenCount = 0;
        Object.entries(gameState.heartHexControl || {}).forEach(([coord, ownerId]) => {
            if (contested.has(coord) && teamIds.has(String(ownerId))) frozenCount++;
        });

        const rows = [];
        let total = 0;
        (gameState.teams || []).forEach(team => {
            const pts = byTeam[team.id]?.points || 0;
            total += pts;
            rows.push({ team, pts, hearts: byTeam[team.id]?.hearts || [] });
        });

        return { rows, frozenCount, total, matchesPlayed };
    }

    window.confirmScoringHexAdvance = () => {
        const { rows, frozenCount } = _computeRoundPointsPreview();
        const round = gameState.currentPhase?.roundNumber || 0;

        let body = '<p>Territory points from controlled heart hexes will be added to team totals. <strong>This cannot be undone.</strong></p>';
        // Where each team's points come from: every paid heart, with how
        // many matches it was held through (judged by the control snapshot
        // taken when each match result was confirmed, not the board now).
        // A wrong entry is easy to spot here; correct the board for future
        // matches and the team's points with the team pop-up's +/-.
        const heartLabel = h => {
            const kind = h.type === 'mountain-heart' ? 'Mountain heart' : 'Side heart';
            return `${kind} ${_esc(h.coord)}${h.matches > 1 ? ` &times;${h.matches}` : ''}`;
        };
        body += rows.map(({ team, pts, hearts }) => {
            const color = team.color || '#888';
            const why = hearts.length ? hearts.map(heartLabel).join(', ') : 'no hearts';
            return `<div class="points-preview-row">` +
                   `<span class="team-cell"><span class="dot" style="background:${color}"></span>${_esc(team.name || ('Team ' + team.id))}</span>` +
                   `<span class="pts ${pts > 0 ? '' : 'zero'}">+${pts}</span>` +
                   `<span class="points-preview-hearts">${why}</span>` +
                   `</div>`;
        }).join('');
        if (frozenCount > 0) {
            body += `<p class="modal-warning-line" style="margin-top:10px;">${ICON_SVGS.triangleAlert} ${frozenCount} contested hex(es) frozen by active challenges — not scored.</p>`;
        }

        _openFlowConfirm({
            title: `Award Round ${round} Points`,
            bodyHtml: body,
            confirmLabel: 'Award & Continue ' + ICON_SVGS.play,
            onConfirm: () => window.advancePhase()
        });
    };

    // ══════════════════════════════════════════════════════════════
    //  SKIP CHALLENGES (no-challenge rounds no longer need Force spam)
    // ══════════════════════════════════════════════════════════════

    /**
     * Jump from `challenges` directly to `board_resolved`, skipping the
     * challenge-game phases entirely. Called automatically by advancePhase()
     * when no team requested a challenge — no modal, this IS the normal path.
     */
    async function _skipChallengePhases() {
        if (_phaseManager?.getCurrentPhase() !== 'challenges') return;
        const gs = gameState;
        const prev = { ...gs.currentPhase };
        gs.currentPhase = {
            name: 'board_resolved',
            roundNumber: prev.roundNumber || 0,
            startedAt: new Date().toISOString(),
            challengeGamesPlayed: 0
        };
        await saveGameState();
        _actionLogger?.logAction('phase_advanced', 'phase', {
            fromPhase: prev.name,
            toPhase: 'board_resolved',
            skippedChallenges: true,
            roundNumber: gs.currentPhase.roundNumber
        }, { currentPhase: prev });
        _uiShim.showStatus('No challenges this round — continuing to Board Check.', 'info');
        _phaseManager.recheckRequirements();
        if (typeof updateDisplay === 'function') updateDisplay();
    }

    window.skipChallenges = () => {
        _skipChallengePhases();
    };

    // ══════════════════════════════════════════════════════════════
    //  HOOK INTO ADMIN.JS DISPLAY UPDATE CYCLE
    // ══════════════════════════════════════════════════════════════

    window._onAdminDisplayUpdate = function () {
        // Win condition badge/check doesn't depend on the phase system being
        // initialized — render it regardless so it's visible from pre_game_setup
        if (gameState?.teams) {
            _renderWinConditionBadge();
            _checkWinCondition();
            _renderSpellsActiveBadge();
            _renderLobbyConfirmBadge();
        }

        if (!_initialized) _initPhaseAdapter();
        if (!_phaseManager) return;

        // The Flow Panel owns advancement — hide the duplicate top-bar button
        // (it silently mapped to advancePhase anyway, with a misleading label)
        const legacyBtn = document.getElementById('legacyNextRoundBtn');
        if (legacyBtn) legacyBtn.style.display = gameState.currentPhase ? 'none' : '';

        if (!gameState.currentPhase) {
            _renderPhaseInitPrompt();
            return;
        }

        // Keep gameState.currentRound in sync with phase system roundNumber
        const phaseRound = gameState.currentPhase.roundNumber || 0;
        if (gameState.currentRound !== phaseRound) {
            gameState.currentRound = phaseRound;
            // Persist immediately instead of waiting on some unrelated future
            // save — otherwise the top-bar "ROUND" stat can show a stale
            // number (read from Firestore on next load) even though the
            // in-memory value here is already correct (bug #5).
            if (typeof saveGameState === 'function') saveGameState();
        }

        _phaseManager.recheckRequirements();

        // Stranded round_advance recovery: a crash between the two chained
        // saves can persist this auto-phase, whose UI has no advance button.
        // advancePhase()'s in-flight guard makes duplicates harmless.
        if (_phaseManager.getCurrentPhase() === 'round_advance') {
            _phaseManager.advancePhase();
        }

        _renderFlowPanel();
        _highlightNextQueueItem();
        _injectLiveMatchControls();

        // Keep the standing pendingHexBanner in sync on every render, across
        // EVERY phase — not just hex_placement_1/2 (TODO.md Task 15). It used
        // to be unconditionally removed here with a "Flow Panel handles it
        // now" comment, but the Flow Panel's own inline hex_placement_1/2
        // text (_computeNextStep) and action-item pills (_renderActionItems)
        // only ever appear for that one phase's/action's own rendering —
        // there was no indication left anywhere once the admin moved on to a
        // later phase (spell_window, board_resolved, ...) while a team's hex
        // was still outstanding. updatePendingHexNotification() itself
        // already no-ops into removing the banner once pendingHexWins is
        // empty, so this call is safe to run on every render regardless of
        // phase or whether anything is actually pending.
        if (typeof updatePendingHexNotification === 'function') updatePendingHexNotification();
    };

    // ══════════════════════════════════════════════════════════════
    //  WINDOW GLOBALS FOR ONCLICK HANDLERS
    // ══════════════════════════════════════════════════════════════

    window.runFlowPrimaryAction = () => {
        if (_primaryAction) _primaryAction();
    };

    window.toggleBroadcastBar = () => {
        _broadcastOpen = !_broadcastOpen;
        _renderBroadcastBar();
        if (_broadcastOpen) {
            document.getElementById('broadcastInput')?.focus();
        }
    };

    window.toggleSpellLogBar = () => {
        _spellLogOpen = !_spellLogOpen;
        _renderSpellLogBar();
        if (_spellLogOpen) {
            document.getElementById('spellLogCardSelect')?.focus();
        }
    };

    /** Pure local UI state — deliberately does NOT persist anything. */
    window.selectSpellLogTeam = (id) => {
        _spellLogTeamId = id;
        _renderSpellLogBar();
    };

    /**
     * Log one physical spell card now: a spell_used_manual entry with the
     * card, target, hex and points change, and, when points moved, a
     * points_changed entry through the ledger (changeTeamPointsTx in
     * admin.js). The line in the bar only remembers both log ids so Remove
     * can mark them undone and reverse the points.
     */
    window.addSpellLogEntry = async (triggerBtn) => {
        const teams = gameState.teams || [];
        const teamId = _spellLogTeamId == null ? '' : String(_spellLogTeamId);
        const cardId = document.getElementById('spellLogCardSelect')?.value || '';
        const otherInput = document.getElementById('spellLogSpellInput');
        const otherName = otherInput?.value?.trim() || '';
        const targetTeamId = document.getElementById('spellLogTargetSelect')?.value || '';
        const hexCoord = _spellLogHex ? _spellLogHex.coord : '';
        const hexLabel = _spellLogHex ? _spellLogHex.label : '';
        const pointsDelta = parseInt(document.getElementById('spellLogPointsInput')?.value, 10) || 0;
        const pointsWho = document.getElementById('spellLogPointsWho')?.value || 'caster';

        const team = teams.find(t => String(t.id) === String(teamId));
        if (!team) { showStatus('Pick the casting team.', 'warning'); return; }
        if (!cardId || (cardId === SpellLog.OTHER && !otherName)) {
            showStatus('Pick the card, or choose Other and type its name.', 'warning');
            return;
        }
        const targetTeam = targetTeamId ? teams.find(t => String(t.id) === String(targetTeamId)) : null;
        const defs = await _loadSpellCastDefs();
        let built;
        try {
            built = SpellLog.buildEntry({ team, cardId, defs, otherName, targetTeam, hexCoord, hexLabel, pointsDelta, phase: gameState.currentPhase });
        } catch (err) {
            showStatus(err.message, 'warning');
            return;
        }
        const { entry, payload } = built;
        // Who the points go to: the caster unless the admin chose the target.
        const pointsTeam = (pointsWho === 'target' && targetTeam) ? targetTeam : team;
        if (entry.pointsDelta) {
            entry.pointsTeamId = String(pointsTeam.id);
            entry.pointsTeamName = pointsTeam.name || `Team ${pointsTeam.id}`;
            payload.pointsTeamId = entry.pointsTeamId;
            payload.pointsTeamName = entry.pointsTeamName;
        }

        if (triggerBtn) triggerBtn.disabled = true;
        try {
            entry.actionLogId = (await _actionLogger?.logAction('spell_used_manual', 'spell', payload, null)) || null;
            if (entry.pointsDelta && typeof window.changeTeamPointsTx === 'function') {
                const r = await window.changeTeamPointsTx(pointsTeam.id, {
                    delta: entry.pointsDelta, source: 'spell',
                    reason: `Spell: ${entry.spellName}`,
                    ref: { spellLogId: entry.id, spellId: entry.spellId, actionLogId: entry.actionLogId }
                });
                entry.pointsLogId = r?.logId || null;
                if (r?.entry) entry.pointsDelta = r.entry.delta;
            }
            gameState.spellWindowLog = gameState.spellWindowLog || [];
            gameState.spellWindowLog.push(entry);
            await saveGameState();
        } finally {
            if (triggerBtn) triggerBtn.disabled = false;
        }

        if (otherInput) otherInput.value = '';
        const pointsEl = document.getElementById('spellLogPointsInput'); if (pointsEl) pointsEl.value = '';
        const whoEl = document.getElementById('spellLogPointsWho'); if (whoEl) whoEl.value = 'caster';
        _setSpellLogHex(null);
        _renderSpellLogBar();
        showStatus(`Logged: ${entry.teamName} used "${entry.spellName}".`, 'success');
    };

    /** Remove a line: reverse its points, mark both log entries undone. */
    window.removeSpellLogEntry = async (id) => {
        const entry = (gameState.spellWindowLog || []).find(e => e.id === id);
        if (!entry) return;
        if (entry.pointsDelta && typeof window.changeTeamPointsTx === 'function') {
            await window.changeTeamPointsTx(entry.pointsTeamId || entry.teamId, {
                delta: -entry.pointsDelta, source: 'spell',
                reason: `Spell log line removed: ${entry.spellName}`,
                ref: { spellLogId: entry.id, reverses: entry.pointsLogId || null }
            }, { undoable: false });
        }
        await _markLogEntriesUndone([entry.actionLogId, entry.pointsLogId]);
        gameState.spellWindowLog = (gameState.spellWindowLog || []).filter(e => e.id !== id);
        await saveGameState();
        _renderSpellLogBar();
        showStatus(`Removed: ${entry.teamName} — ${entry.spellName}.`, 'info');
    };

    async function _markLogEntriesUndone(ids) {
        const db = window.firebaseDB;
        if (!db || !currentTournamentId) return;
        const col = db.collection('tournaments').doc(currentTournamentId).collection('actionLog');
        for (const id of ids.filter(Boolean)) {
            try {
                await col.doc(id).update({ undone: true, undoneAt: new Date().toISOString() });
            } catch (err) {
                console.warn('[SpellLog] could not mark log entry undone:', id, err);
            }
        }
    }

    window.initializePhaseSystem = async () => {
        _initPhaseAdapter();
        if (!_phaseManager) return;
        _phaseManager.initializePhase();
        await saveGameState();
        showStatus('Phase system initialized! Starting at Pre-Game Setup.', 'success');
        _restoreFlowPanelDOM();
        if (typeof updateDisplay === 'function') updateDisplay();
    };

    window.advancePhase = async () => {
        _initPhaseAdapter();
        if (!_phaseManager) return;
        // Challenges are optional: advancing with none queued skips the
        // challenge-game phases entirely instead of walking into them
        if (_phaseManager.getCurrentPhase() === 'challenges' &&
            _pendingChallengeMatches().length === 0 &&
            _ongoingChallengeMatches().length === 0) {
            await _skipChallengePhases();
            return;
        }
        _phaseManager.advancePhase(false);
    };

    window.forceAdvancePhase = () => {
        _initPhaseAdapter();
        _phaseManager?.openForceAdvanceModal();

        // Phase-specific consequence note (the requirements list alone
        // doesn't say what force-advancing DOES).
        document.getElementById('forceConsequenceNote')?.remove();
        const phase = _phaseManager?.getCurrentPhase();
        const reqList = document.getElementById('forceAdvanceRequirements');
        let note = '';
        if (phase === 'scoring_hex') {
            note = 'Territory points WILL still be awarded on force-advance (without the preview).';
        } else if (phase === 'matches_in_progress') {
            const leftovers = _pendingSlotMatches().length + _ongoingSlotMatches().length;
            if (leftovers > 0) note = `${leftovers} pending/ongoing match(es) will be left behind in the queue and may confuse later rounds.`;
        } else if (_phaseManager?.isSpellWindow(phase) && gameState.spellPhase?.isActive) {
            note = 'The active spell phase will be cleared.';
        } else if (phase === 'hex_placement_1' || phase === 'hex_placement_2') {
            note = 'Unplaced hex wins stay pending and will re-gate a future round — consider Waive instead.';
        }
        if (note && reqList) {
            reqList.insertAdjacentHTML('afterend',
                `<p id="forceConsequenceNote" class="modal-warning-line">${ICON_SVGS.triangleAlert} ${_esc(note)}</p>`);
        }
    };

    window.advanceSlot = async (slot) => {
        _initPhaseAdapter();
        await _phaseManager?.advanceSlot(slot, false);
    };

    window.forceAdvanceSlot = async (slot) => {
        _initPhaseAdapter();
        if (!_phaseManager) return;

        // Unlike forceAdvancePhase() (which opens a full confirmation modal
        // with a consequence note), this used to fire immediately with zero
        // confirmation -- a single misclick could skip a slot straight to
        // 'done' with matches still ongoing/unstarted, leaving them orphaned
        // in the queue while the display treats the slot as finished. Found
        // live: an accidental click cleared an in-progress Match 2.
        const reqs = _phaseManager.getSlotRequirements(slot) || [];
        const unmet = reqs.filter(r => !r.met).map(r => r.label);
        const slotName = CHALLENGE_SLOT_IDS.includes(slot) ? _challengeSlotLabel(slot) : `Match ${slot}`;
        const lines = [`Force-advance ${slotName} to its next stage, skipping its requirements?`];
        if (unmet.length > 0) {
            lines.push('', 'Currently unmet:', ...unmet.map(l => `• ${l}`));
        }
        lines.push('', 'Any ongoing or not-yet-started match in this slot will be left behind in the queue instead of being resolved.');
        if (!window.confirm(lines.join('\n'))) return;

        await _phaseManager.advanceSlot(slot, true);
    };

    window.confirmForceAdvance = async () => {
        await _phaseManager?.advancePhase(true);
        _phaseManager?.closeForceAdvanceModal();
    };

    window.closeForceAdvanceModal = () => {
        _phaseManager?.closeForceAdvanceModal();
    };

    window.insertBreak = () => {
        _phaseManager?.insertBreak();
    };

    window.endBreak = () => {
        _phaseManager?.endBreak();
    };

    window.endTournamentViaPhase = async () => {
        _initPhaseAdapter();
        await _phaseManager?.endTournament();
    };

    window.confirmWaiveHex = (matchNumber, teamId) => {
        _openFlowConfirm({
            title: 'Waive Hex Placement?',
            bodyHtml: '<p>The team’s earned hex placement is dismissed and the phase gate clears.</p>' +
                      '<p>This cannot be restored automatically (a hex can still be assigned manually on the board).</p>',
            confirmLabel: 'Waive',
            danger: true,
            onConfirm: () => window.waivePendingHexWin(matchNumber, teamId)
        });
    };

    const SET_PHASE_CHOICES = [
        'pre_game_setup', 'scoring_vp', 'scoring_hex', 'hex_placement_1',
        'spell_window_1', 'hex_placement_2', 'challenges', 'spell_window_2',
        'challenge_game', 'spell_window_3', 'board_resolved', 'spell_window_4',
        'matches_in_progress', 'tournament_end'
    ];

    window.openSetPhaseModal = () => {
        const modal = document.getElementById('setPhaseModal');
        if (!modal || !_phaseManager) return;
        const sel = document.getElementById('setPhaseSelect');
        if (sel && sel.options.length === 0) {
            SET_PHASE_CHOICES.forEach(p => sel.add(new Option(PHASE_LABELS[p] || p, p)));
        }
        if (sel) sel.value = _phaseManager.getCurrentPhase() || 'scoring_vp';
        const r = document.getElementById('setPhaseRound');
        if (r) r.value = gameState.currentPhase?.roundNumber || 1;
        const s1 = document.getElementById('setPhaseSlot1');
        const s2 = document.getElementById('setPhaseSlot2');
        if (s1) s1.value = _phaseManager.getSlotSubPhase(1);
        if (s2) s2.value = _phaseManager.getSlotSubPhase(2);
        modal.style.display = 'flex';
    };

    window.closeSetPhaseModal = () => {
        const modal = document.getElementById('setPhaseModal');
        if (modal) modal.style.display = 'none';
    };

    window.confirmSetPhase = async () => {
        const name = document.getElementById('setPhaseSelect')?.value;
        const roundNumber = document.getElementById('setPhaseRound')?.value;
        const slots = {
            1: document.getElementById('setPhaseSlot1')?.value || 'setup',
            2: document.getElementById('setPhaseSlot2')?.value || 'setup'
        };
        await _phaseManager?.setPhaseDirect({ name, roundNumber, slots });
        window.closeSetPhaseModal();
    };

    window.openBreakSettings = () => {
        _phaseManager?.openBreakSettings();
    };

    window.closeBreakSettings = () => {
        _phaseManager?.closeBreakSettings();
    };

    window.saveBreakSettings = (btn) => {
        _phaseManager?.saveBreakSettings(btn);
    };

    window.resetBreakCounter = () => {
        _phaseManager?.resetBreakCounter();
    };

    window.skipNextBreak = () => {
        _phaseManager?.skipNextBreak();
    };

    window.forceAllReady = async (slot) => {
        _phaseManager?.forceAllReadyForSlot(slot);
        await saveGameState();
        if (typeof updateDisplay === 'function') updateDisplay();
    };

    window.openChallengeLobby = async () => {
        _initPhaseAdapter();
        await _phaseManager?.openChallengeLobby();
    };

    window.forceAllChallengeReady = async () => {
        _phaseManager?.forceAllChallengeReady();
        await saveGameState();
        if (typeof updateDisplay === 'function') updateDisplay();
    };

    window.beginSpells = async () => {
        _phaseManager?.beginSpells();
    };

    // Mirrors god-app.js's skipSpellTurn/forceEndSpellPhase globals — the
    // buttons rendered by SpellEngine.renderSpellPhaseControls() call these
    // by name via inline onclick, same as on god.html.
    window.skipSpellTurn = (teamId) => _spellEngine?.skipTeamTurn(teamId);
    window.forceEndSpellPhase = () => _spellEngine?.forceEndSpellPhase();

    window.loopBack = async () => {
        _phaseManager?.loopBack();
    };

    // ── Broadcast message handlers ──

    window.setBroadcastMessage = async () => {
        const input = document.getElementById('broadcastInput');
        const text = input?.value?.trim();
        if (!text) return;
        gameState.broadcastMessage = {
            text: text,
            sentAt: new Date().toISOString(),
            sentBy: 'admin'
        };
        await saveGameState();
        showStatus('Broadcast message sent.', 'success');
        _renderBroadcastBar();
    };

    window.clearBroadcastMessage = async () => {
        gameState.broadcastMessage = null;
        const input = document.getElementById('broadcastInput');
        if (input) input.value = '';
        await saveGameState();
        showStatus('Broadcast message cleared.', 'success');
        _renderBroadcastBar();
    };

    // ── Award round points and record history (used by phase advancement) ──

    function _awardPointsForRound() {
        const roundNumber = gameState.currentPhase?.roundNumber || 0;
        const history = gameState.pointsHistory || [];

        // Don't double-award
        if (history.some(e => e.round === roundNumber)) return;

        // Snapshot team points BEFORE awarding, so this is undoable (and
        // shows up in the action log at all) — mirrors the legacy
        // confirmAdvanceRound() flow in stats-manager.js. Without this, hex
        // territory income was invisible to the action log — "Undo Last
        // Action" would silently skip past it to whatever undoable entry
        // came before, potentially several phases back, with no indication
        // it had jumped that far.
        const prevTeamPoints = {};
        (gameState.teams || []).forEach(t => { prevTeamPoints[t.id] = t.points || 0; });

        const pointsAwarded = (typeof awardRoundPoints === 'function')
            ? awardRoundPoints()
            : {};

        gameState.pointsHistory = history;
        gameState.pointsHistory.push({
            round: roundNumber,
            pointsAwarded: pointsAwarded,
            timestamp: new Date().toISOString()
        });

        window.logAction?.('points_awarded', 'points',
            { roundNumber, pointsAwarded },
            // pointsHistoryRound lets _undoPointsChange() pop the matching
            // pointsHistory entry too, not just restore team.points -- see
            // undo-manager.js for why (stale double-award guard otherwise).
            { teamPoints: prevTeamPoints, currentRound: gameState.currentRound, pointsHistoryRound: roundNumber }
        );

        // No explicit save — advancePhase() saves after all hooks run

        const msg = Object.entries(pointsAwarded)
            .map(([team, pts]) => `${team}: +${pts}`)
            .join(', ') || 'No points awarded';

        // A round in which nothing was played pays no heart income at all.
        // Surface it, so an unpaid round (or a round-tagging bug) is never
        // silent. awardRoundPoints() stamps these after each run.
        const played = (typeof awardRoundPoints === 'function')
            ? awardRoundPoints.lastMatchesPlayed : undefined;
        const resolved = (typeof awardRoundPoints === 'function')
            ? awardRoundPoints.lastResolvingRound : undefined;

        // Lead with the round being PAID FOR, not the round we're now in.
        // scoring_hex sits at the top of the new round, so "Round 2 points"
        // for round 1's income read as though round 2 had already scored.
        const playedNote = played === 0
            ? ' — no matches played, hearts pay nothing'
            : (played === undefined ? '' : ` (${played} match${played === 1 ? '' : 'es'} played)`);

        showStatus(`Round ${resolved ?? roundNumber} heart income${playedNote}: ${msg}`,
            played === 0 ? 'warning' : 'success');
    }

    // ══════════════════════════════════════════════════════════════
    //  START MATCH OVERRIDE — with skip warnings instead of silence
    // ══════════════════════════════════════════════════════════════

    const _origStartMatch = window.startMatch;

    /** Start every match in `ids` (a single match, or both halves of a pair). */
    async function _startAll(ids) {
        for (const id of ids) await _origStartMatch(id);
    }

    /**
     * Why a match (or pair) may not start right now during the matches /
     * challenge segment, or null. Matches start only when their own slot is
     * in its Playing stage (after the lobby), and never while one of their
     * players is in another live game.
     */
    function _slotStartProblem(games, phase) {
        for (const g of games) {
            const label = _matchShortLabel(g);
            if (phase === 'challenge_game' && g.isChallenge === true) {
                const slotId = (!g.slot || g.slot === 'challenge') ? 'challenge1' : g.slot;
                const sub = _phaseManager.getSlotSubPhase(slotId);
                if (sub !== 'playing') {
                    return `${label} belongs to Challenge ${String(slotId).replace('challenge', '')}, which is in ${sub}. It starts from that card once its lobby is ready.`;
                }
            } else if (phase === 'matches_in_progress' && g.isChallenge !== true) {
                const slots = [1, 2].filter(s => _belongsToCurrentSlot(g, s));
                if (slots.length > 0 && !slots.some(s => _phaseManager.getSlotSubPhase(s) === 'playing')) {
                    const s = slots[0];
                    return `${label} belongs to Match ${s}, which is in ${_phaseManager.getSlotSubPhase(s)}. It starts from the Match ${s} card once its lobby is ready.`;
                }
            }
        }
        const liveIds = getPlayersInLiveMatches(gameState.gameQueue, new Set(games.map(g => g.id)));
        const busy = games.find(g => [..._matchPlayerIds(g)].some(pid => liveIds.has(pid)));
        if (busy) return `${_matchShortLabel(busy)} has players who are still in a live game. Record that result first.`;
        return null;
    }

    async function _startMatchThenAdvance(ids) {
        await _startAll(ids);
        if (!_phaseManager || !gameState.currentPhase) return;
        showStatus('Match started — advancing to playing phase...', 'success');
        // Advance until we reach a playing phase, break, or tournament end
        let safety = 10;
        while (safety-- > 0 &&
               !_phaseManager.isPlayingPhase() &&
               _phaseManager.getCurrentPhase() !== 'break' &&
               _phaseManager.getCurrentPhase() !== 'tournament_end') {
            await _phaseManager.advancePhase(true);
        }
    }

    window.startMatch = async function (gameId, skipPlacementCheck) {
        return _guardedStart([gameId], skipPlacementCheck);
    };

    /** Start both halves of a 3v3+2v2 pair together (slot card "Start both"). */
    window.startMatchGroup = async function (ids) {
        return _guardedStart(ids, false);
    };

    async function _guardedStart(ids, skipPlacementCheck) {
        if (!_initialized) _initPhaseAdapter();
        const games = ids.map(id => (gameState?.gameQueue || []).find(g => g.id === id)).filter(Boolean);
        const game = games[0];

        // Queue breaks and non-phase tournaments keep the original behavior
        if (!game || game.isBreak === true || !_phaseManager || !gameState.currentPhase) {
            return _startAll(ids);
        }

        // Hex placement is deliberately DEFERRED to next round: hex_placement_1/2
        // gate the PREVIOUS round's match win, not the current one (see
        // phase-manager.js's PHASE_ORDER doc comment) -- a win from THIS round's
        // Match 1 is not due until next round's hex_placement_1, so it is NOT
        // "not yet placed" in any actionable sense while Match 2 is starting.
        // Only count wins tagged for a round BEFORE this one: those already had
        // their placement window (this round's own hex_placement_1/2, already
        // passed by the time matches_in_progress is running) and are genuinely
        // overdue -- almost always because an earlier gate got force-advanced
        // past instead of placed or Waived. (Found live: this warning fired on
        // the completely routine "start match 2 right after confirming match
        // 1" sequence when it counted ALL pending wins with no round scoping.)
        const currentRoundNumber = gameState.currentPhase?.roundNumber;
        const overduePlacements = (pendingHexWins || []).filter(w =>
            w.roundNumber === undefined || currentRoundNumber === undefined ||
            w.roundNumber < currentRoundNumber
        ).length;
        if (overduePlacements > 0 && !skipPlacementCheck) {
            _openFlowConfirm({
                title: 'Hex Tiles Not Placed',
                bodyHtml: `<p><strong>${overduePlacements}</strong> hex placement${overduePlacements !== 1 ? 's are' : ' is'} still pending from an earlier round — teams should place ${overduePlacements !== 1 ? 'those' : 'that'} tile${overduePlacements !== 1 ? 's' : ''} before the next match starts.</p>`,
                confirmLabel: 'Start Anyway ' + ICON_SVGS.play,
                danger: true,
                onConfirm: () => _guardedStart(ids, true)
            });
            return;
        }

        const phase = _phaseManager.getCurrentPhase();
        const matchLabel = games.map(_matchShortLabel).join(' + ');

        // Slot-aware guard: during the matches segment, a match belonging to
        // NEITHER current slot (future-round import, stale tag) used to start
        // silently just because some slot was in 'playing'. It can play, but
        // it won't count toward Match 1 or Match 2 — say so first.
        if (phase === 'matches_in_progress' && game.isChallenge !== true &&
            games.length === 1 &&
            !_belongsToCurrentSlot(game, 1) && !_belongsToCurrentSlot(game, 2)) {
            const foreignLabel = _matchShortLabel(game);
            const tagDesc = game.roundNumber !== undefined
                ? `tagged Round ${game.roundNumber}${game.slot !== undefined ? ' · Match ' + game.slot : ''}`
                : 'untagged (created in an earlier phase)';
            _openFlowConfirm({
                title: 'Not This Round’s Match',
                bodyHtml: `<p><strong>${_esc(foreignLabel)}</strong> is ${_esc(tagDesc)} — it belongs to neither of this round’s match slots.</p>` +
                          `<p>It can play, but it will <strong>not</strong> count toward Match 1 or Match 2. To play it as this round’s match, retag it first (Edit Match → Round/Slot).</p>`,
                confirmLabel: 'Start Anyway',
                danger: true,
                onConfirm: () => _origStartMatch(game.id)
            });
            return;
        }

        // Matches / challenge segment: only from the match's own slot, once
        // that slot is in Playing, and never over a player who is still in a
        // live game. No "start anyway" here: the slot cards are the way in,
        // and per-slot Force Advance is the explicit override.
        if (phase === 'matches_in_progress' || phase === 'challenge_game') {
            const problem = _slotStartProblem(games, phase);
            if (problem) {
                showStatus(problem, 'warning');
                return;
            }
            return _startAll(ids);
        }

        const phaseLabel = PHASE_LABELS[phase] || phase;

        // Setup phases: starting now jumps ahead — tell the admin what gets skipped
        if (SETUP_PHASES.includes(phase)) {
            const skips = phase === 'challenges'
                ? 'the <strong>Spell Window</strong>'
                : 'the <strong>Lobby Ready</strong> check (players confirming game lobby + Discord)';
            _openFlowConfirm({
                title: 'Start Match Early?',
                bodyHtml: `<p>You are in <strong>${_esc(phaseLabel)}</strong>. Starting <strong>${_esc(matchLabel)}</strong> now skips ${skips} and jumps straight to the playing phase.</p>`,
                confirmLabel: 'Start & Skip ' + ICON_SVGS.play,
                onConfirm: () => _startMatchThenAdvance(ids)
            });
            return;
        }

        // Lobby phases: show readiness status before skipping the wait
        if (LOBBY_PHASES.includes(phase)) {
            const reqs = _phaseManager.getPhaseRequirements();
            const summary = reqs.items.map(r => _esc(r.label)).join(' · ');
            _openFlowConfirm({
                title: 'Players Not Ready Yet',
                bodyHtml: `<p>Lobby status: <strong>${summary || 'unknown'}</strong>.</p>` +
                          `<p>Start <strong>${_esc(matchLabel)}</strong> anyway? The remaining ready checks will be skipped.</p>`,
                confirmLabel: 'Start Anyway ' + ICON_SVGS.play,
                onConfirm: () => _startMatchThenAdvance(ids)
            });
            return;
        }

        // Any other phase (scoring, hex placement, spell window, board check, break):
        // starting a match here desyncs the flow — warn, and do NOT auto-advance.
        _openFlowConfirm({
            title: 'Out-of-Flow Match Start',
            bodyHtml: `<p>The tournament is in <strong>${_esc(phaseLabel)}</strong> — matches normally start during a playing phase.</p>` +
                      `<p><strong>${_esc(matchLabel)}</strong> will start, but the phase will <strong>not</strong> advance. The Flow Panel may no longer match reality.</p>`,
            confirmLabel: 'Start Anyway',
            danger: true,
            onConfirm: () => _startAll(ids)
        });
    }

    // ══════════════════════════════════════════════════════════════
    //  WIN CONDITION — editable after setup (experimental)
    // ══════════════════════════════════════════════════════════════
    //
    // setup.html writes gameState.winCondition once and nothing in the
    // full/admin.html + phase-manager flow ever reads it again — the only
    // code that checks it (board-manager.js) is loaded by god.html, not by
    // admin.html. So today it's a number nobody can see or change after
    // setup, and nothing enforces it in this flow either. This adds an
    // editable "Win At" badge plus a lightweight leader-vs-target check.

    function _renderWinConditionBadge() {
        const el = document.getElementById('winConditionValue');
        if (el) el.textContent = gameState?.winCondition ?? 50;
        _renderWinPaceBadge();
    }

    /**
     * "N rounds" until the front-runner reaches the win target on heart
     * income alone. A floor, not a forecast — match wins and hearts not yet
     * captured are excluded because they can't be known. Hidden entirely
     * until at least one team holds a heart.
     */
    function _renderWinPaceBadge() {
        const badge = document.getElementById('winPaceBadge');
        const value = document.getElementById('winPaceValue');
        if (!badge || !value) return;

        if (typeof projectRoundsToWin !== 'function' || !boardModule) {
            badge.style.display = 'none';
            return;
        }

        const leader = projectRoundsToWin(gameState, boardModule)
            .find(t => t.roundsToWin !== null);

        if (!leader) {
            badge.style.display = 'none';
            return;
        }

        badge.style.display = '';
        value.textContent = leader.roundsToWin === 0
            ? `${leader.teamName} — target reached`
            : `${leader.teamName} in ~${leader.roundsToWin} rd`;
    }

    window.openWinConditionModal = () => {
        const modal = document.getElementById('winConditionModal');
        if (!modal) return;
        const input = document.getElementById('winConditionInput');
        if (input) input.value = gameState?.winCondition ?? 50;

        const note = document.getElementById('winConditionLeaderNote');
        if (note) {
            const teams = gameState?.teams || [];
            const leader = teams.reduce((a, b) => ((b?.points || 0) > (a?.points || 0) ? b : a), teams[0]);
            const pace = (typeof projectRoundsToWin === 'function' && boardModule)
                ? projectRoundsToWin(gameState, boardModule).find(t => t.roundsToWin !== null)
                : null;
            const paceNote = (pace && pace.roundsToWin > 0)
                ? ` At current heart income (${pace.incomePerRound}/round, match wins not counted), ` +
                  `${pace.teamName} reaches ${gameState?.winCondition ?? 50} in ~${pace.roundsToWin} rounds.`
                : '';
            note.textContent = leader
                ? `Current leader: ${leader.name || 'Team ' + leader.id} with ${leader.points || 0} points.${paceNote}`
                : '';
        }
        modal.style.display = 'flex';
    };

    window.closeWinConditionModal = () => {
        const modal = document.getElementById('winConditionModal');
        if (modal) modal.style.display = 'none';
    };

    window.saveWinCondition = async (triggerBtn) => {
        const input = document.getElementById('winConditionInput');
        const value = parseInt(input?.value, 10);
        if (!value || value < 1) {
            showStatus('Enter a valid win condition.', 'warning');
            return;
        }
        const prev = gameState.winCondition;
        gameState.winCondition = value;
        await saveGameState(triggerBtn);
        _actionLogger?.logAction('win_condition_changed', 'admin', {
            newValue: value, previousValue: prev
        }, { winCondition: prev });
        showStatus(`Win condition set to ${value} points.`, 'success');
        window.closeWinConditionModal();
        _renderWinConditionBadge();
        _checkWinCondition();
    };

    /**
     * Lightweight win-condition check — the modern phase flow has no
     * equivalent to god.html's checkWinCondition(), so a team could sail
     * past the target with nothing but the Win At badge changing color.
     * This only surfaces a one-time banner; it does NOT auto-end the
     * tournament (that stays a deliberate admin action via the state
     * change modal / phase system, matching how tournament_end works).
     */
    let _winConditionAlertShown = false;
    function _checkWinCondition() {
        const target = gameState?.winCondition;
        if (!target || !gameState?.teams) return;
        const winner = gameState.teams.find(t => (t.points || 0) >= target);
        const badge = document.getElementById('winConditionValue')?.closest('.stat-badge');

        if (winner) {
            if (badge) badge.classList.add('win-reached');
            if (!_winConditionAlertShown) {
                _winConditionAlertShown = true;
                showStatus(`${winner.name || 'A team'} reached ${target} points — win condition met!`, 'success');
            }
        } else {
            if (badge) badge.classList.remove('win-reached');
            _winConditionAlertShown = false;
        }
    }

    // ══════════════════════════════════════════════════════════════
    //  SPELLS ACTIVE — toggle whether team.html shows digital spell UI
    // ══════════════════════════════════════════════════════════════
    //
    // Spell windows (spell_window_1..4) still run in the phase flow either
    // way — this only controls whether players see the spell cards sidebar
    // and the spell-casting overlay on team.html. Defaults to false/off:
    // spells are now resolved physically at the table unless an admin
    // opts a tournament in.

    function _renderSpellsActiveBadge() {
        const el = document.getElementById('spellsActiveValue');
        if (el) el.textContent = gameState?.spellsActive === true ? 'On' : 'Off';
    }

    window.openSpellsActiveModal = () => {
        const modal = document.getElementById('spellsActiveModal');
        if (!modal) return;
        const input = document.getElementById('spellsActiveInput');
        if (input) input.checked = gameState?.spellsActive === true;
        modal.style.display = 'flex';
    };

    window.closeSpellsActiveModal = () => {
        const modal = document.getElementById('spellsActiveModal');
        if (modal) modal.style.display = 'none';
    };

    window.saveSpellsActive = async (triggerBtn) => {
        const input = document.getElementById('spellsActiveInput');
        const value = !!input?.checked;
        const prev = gameState.spellsActive === true;
        gameState.spellsActive = value;
        await saveGameState(triggerBtn);
        _actionLogger?.logAction('spells_active_changed', 'admin', {
            newValue: value, previousValue: prev
        }, { spellsActive: prev });
        showStatus(`Spells ${value ? 'enabled' : 'disabled'} for players.`, 'success');
        window.closeSpellsActiveModal();
        _renderSpellsActiveBadge();
    };

    // ══════════════════════════════════════════════════════════════
    //  LOBBY CHECK — must players confirm the game lobby? (default OFF)
    // ══════════════════════════════════════════════════════════════
    //
    // gameState.lobbyConfirmRequired. Off: a match lobby is ready as soon
    // as the Discord bot has moved everyone (players never press anything).
    // On: each player also taps "Lobby" on team.html. Switchable at any
    // point; phase-manager.lobbyConfirmRequired() is the single reader on
    // the admin side, team-controls.js / display-manager.js read the flag
    // directly.

    function _lobbyWaitText() {
        return gameState?.lobbyConfirmRequired === true
            ? 'Waiting for players to ready up (auto-advances when done).'
            : 'Waiting for Discord to move everyone in (auto-advances when done). Lobby check is off.';
    }

    function _renderLobbyConfirmBadge() {
        const el = document.getElementById('lobbyConfirmValue');
        if (el) el.textContent = gameState?.lobbyConfirmRequired === true ? 'On' : 'Off';
    }

    window.openLobbyConfirmModal = () => {
        const modal = document.getElementById('lobbyConfirmModal');
        if (!modal) return;
        const input = document.getElementById('lobbyConfirmInput');
        if (input) input.checked = gameState?.lobbyConfirmRequired === true;
        modal.style.display = 'flex';
    };

    window.closeLobbyConfirmModal = () => {
        const modal = document.getElementById('lobbyConfirmModal');
        if (modal) modal.style.display = 'none';
    };

    window.saveLobbyConfirm = async (triggerBtn) => {
        const input = document.getElementById('lobbyConfirmInput');
        const value = !!input?.checked;
        const prev = gameState.lobbyConfirmRequired === true;
        gameState.lobbyConfirmRequired = value;
        await saveGameState(triggerBtn);
        _actionLogger?.logAction('lobby_confirm_changed', 'admin', {
            newValue: value, previousValue: prev
        }, { lobbyConfirmRequired: prev });
        showStatus(value
            ? 'Lobby check on: players must confirm the game lobby.'
            : 'Lobby check off: Discord move alone makes a player ready.', 'success');
        window.closeLobbyConfirmModal();
        _renderLobbyConfirmBadge();
    };

    // ══════════════════════════════════════════════════════════════
    //  LOG SPELL CAST — manual actionLog entry (spell_cast) for cross-
    //  referencing board actions against spell timing later (rules
    //  disputes / replay). This is a pure logging aid, not a spell-
    //  resolution engine — it does not apply any effect.
    //
    //  Distinct from the Spell Log bar above (_renderSpellLogBar,
    //  addSpellLogEntry): that one is the per-window list for physical
    //  cards (card picker, target, hex, points; each line is logged as
    //  'spell_used_manual' the moment it is added) and is only shown
    //  during spell_window_* phases. Several spells in data/spells.json
    //  have "anytime"/"reactive"/"instant" timing and can be cast outside
    //  a spell window entirely, so this control is always available.
    // ══════════════════════════════════════════════════════════════

    let _spellCastDefs = null; // cached data/spells.json spells[], lazy-loaded

    async function _loadSpellCastDefs() {
        if (_spellCastDefs) return _spellCastDefs;
        try {
            const base = window.BOARDGAME_BASE || '..';
            const res = await fetch(`${base}/data/spells.json`);
            const data = await res.json();
            _spellCastDefs = Array.isArray(data?.spells) ? data.spells : [];
        } catch (error) {
            console.error('[SpellCast] Error loading data/spells.json:', error);
            _spellCastDefs = [];
        }
        return _spellCastDefs;
    }

    function _populateSpellCastTeamSelects() {
        const teams = gameState?.teams || [];
        const teamOptions = teams
            .map(t => `<option value="${_esc(_jsStr(t.id))}">${_esc(t.name || 'Team ' + t.id)}</option>`)
            .join('');

        const teamSelect = document.getElementById('spellCastTeamSelect');
        if (teamSelect) teamSelect.innerHTML = teamOptions || '<option value="">No teams</option>';

        const targetSelect = document.getElementById('spellCastTargetSelect');
        if (targetSelect) targetSelect.innerHTML = '<option value="">— None —</option>' + teamOptions;
    }

    window.openSpellCastModal = async () => {
        const modal = document.getElementById('spellCastModal');
        if (!modal) return;

        _populateSpellCastTeamSelects();

        const spellSelect = document.getElementById('spellCastSpellSelect');
        if (spellSelect) spellSelect.innerHTML = '<option value="">Loading spells...</option>';

        modal.style.display = 'flex';

        const defs = await _loadSpellCastDefs();
        if (spellSelect) {
            spellSelect.innerHTML = defs.length
                ? defs.map(s => `<option value="${_esc(_jsStr(s.id))}">${_esc(s.name || s.id)}</option>`).join('')
                : '<option value="">No spells found in data/spells.json</option>';
        }
    };

    window.closeSpellCastModal = () => {
        const modal = document.getElementById('spellCastModal');
        if (modal) modal.style.display = 'none';
    };

    window.logSpellCast = async (triggerBtn) => {
        const teams = gameState?.teams || [];
        const teamId = document.getElementById('spellCastTeamSelect')?.value;
        const spellId = document.getElementById('spellCastSpellSelect')?.value;
        const targetTeamId = document.getElementById('spellCastTargetSelect')?.value || null;

        if (!teamId) {
            showStatus('Choose a casting team.', 'warning');
            return;
        }
        if (!spellId) {
            showStatus('Choose a spell.', 'warning');
            return;
        }

        const team = teams.find(t => String(t.id) === String(teamId));
        const spellDef = (_spellCastDefs || []).find(s => s.id === spellId);
        const targetTeam = targetTeamId ? teams.find(t => String(t.id) === String(targetTeamId)) : null;

        if (triggerBtn) triggerBtn.disabled = true;
        try {
            await _actionLogger?.logAction('spell_cast', 'spell', {
                teamId,
                teamName: team?.name || `Team ${teamId}`,
                spellId,
                spellName: spellDef?.name || spellId,
                targetTeamId: targetTeamId || undefined,
                targetTeamName: targetTeam?.name || undefined
            }, null);
        } finally {
            if (triggerBtn) triggerBtn.disabled = false;
        }

        showStatus(`Logged: ${team?.name || 'Team'} cast "${spellDef?.name || spellId}".`, 'success');
        window.closeSpellCastModal();
    };

    // ══════════════════════════════════════════════════════════════
    //  HEX PLACEMENT POPUP — show which match it's for, gate the wrong team
    // ══════════════════════════════════════════════════════════════
    //
    // The stock popup (admin.js handleHexClick) renders one identical button
    // per team with zero reference to pendingHexWins — an admin at 3am can
    // place a hex for any team with no indication of who actually won the
    // match. This augments the already-rendered popup in place: adds a
    // "who's owed a placement" banner, badges the correct team button(s),
    // and gates every OTHER team behind a skippable warning.

    function _pendingTeamIdsSet(pending) {
        const ids = new Set();
        pending.forEach(win => {
            (win.teamIds || []).forEach(id => ids.add(String(id)));
        });
        return ids;
    }

    function _augmentTeamPicker(coord) {
        const container = document.getElementById('teamPickerOptions');
        if (!container) return;

        // Scoped to the current phase's slot during hex_placement_1/2, so
        // Match 2's still-pending winner doesn't show up (or get badged) as
        // "owed" while the admin is specifically placing Match 1's hex, and
        // vice versa. Outside those phases, every outstanding win is relevant.
        const phase = _phaseManager?.getCurrentPhase() || '';
        const pending = _relevantPendingWinsForPhase(phase);

        // Remove a stale banner from a previous popup open
        const oldInfo = container.querySelector('.hex-pending-info');
        if (oldInfo) oldInfo.remove();

        if (pending.length > 0) {
            const rows = pending.map(win => {
                const label = win.matchNumber ? `Match #${win.matchNumber}` : 'A match';
                const names = (win.teamNames || []).join(', ') || 'a team';
                return `<div class="hex-pending-row">${_esc(label)}: <strong>${_tn(names)}</strong> still needs to place a hex</div>`;
            }).join('');
            const info = document.createElement('div');
            info.className = 'hex-pending-info';
            info.innerHTML = rows;
            container.insertBefore(info, container.firstChild);
        }

        const pendingIds = _pendingTeamIdsSet(pending);
        if (pendingIds.size === 0) return; // no outstanding win — free-form editing, no gating

        container.querySelectorAll('.team-picker-btn').forEach(btn => {
            const onclickAttr = btn.getAttribute('onclick') || '';
            const m = onclickAttr.match(/assignTeamToHex\('([^']*)',\s*(-?\d+|null)[,)]/);
            if (!m) return; // room toggle button etc — leave untouched
            const btnCoord = m[1];
            const teamIdStr = m[2];
            if (teamIdStr === 'null') return; // "Clear Hex" button — leave untouched

            if (pendingIds.has(teamIdStr)) {
                btn.classList.add('team-picker-pending');
                const badge = document.createElement('span');
                badge.className = 'pending-badge';
                badge.innerHTML = ICON_SVGS.hourglass + ' owed';
                btn.appendChild(badge);

                // There's no way to detect "this is a spell-claimed hex, not
                // their earned placement" from the coordinate alone (earned
                // placements have no fixed target hex) — so make the admin
                // say which one it is. assignTeamToHex() itself no longer
                // auto-consumes a team's pending credit (see its comment in
                // admin.js); credit consumption is this modal's job, and
                // only on the explicit "earned placement" path below. The
                // other path is a plain assignment — their credit stays
                // fully intact, available for a LATER hex click through
                // this same modal.
                btn.onclick = (e) => {
                    e.preventDefault();
                    const team = gameState?.teams?.find(t => String(t.id) === teamIdStr);
                    const teamName = team?.name || `Team ${teamIdStr}`;
                    _openFlowConfirm({
                        title: 'Earned Placement, or Spell Claim?',
                        bodyHtml: `<p><strong>${_tn(teamName)}</strong> has an unplaced match-win hex credit.</p>` +
                                  `<p>Is <strong>this</strong> hex their <strong>earned placement</strong>? Assigning it below will also mark their credit as fulfilled.</p>` +
                                  `<p>Is this hex from a <strong>spell or an admin ruling</strong> instead? Use the button below — it assigns the hex but leaves their earned credit untouched, so they can still place it separately later.</p>`,
                        confirmLabel: 'This Is Their Earned Placement — Assign',
                        onConfirm: async () => {
                            await window.assignTeamToHex(btnCoord, parseInt(teamIdStr, 10));
                            await window.clearPendingHexWin(teamIdStr);
                        },
                        secondaryLabel: `${ICON_SVGS.hexagon} Spell / Admin Claim — Assign, Keep Credit`,
                        onSecondary: () => window.assignTeamToHex(btnCoord, parseInt(teamIdStr, 10))
                    });
                };
                return;
            }

            // Not the team that won — allow it, but make the admin confirm first
            btn.onclick = (e) => {
                e.preventDefault();
                const team = gameState?.teams?.find(t => String(t.id) === teamIdStr);
                const teamName = team?.name || `Team ${teamIdStr}`;
                const owedNames = pending.flatMap(w => w.teamNames || []).join(', ') || 'another team';
                _openFlowConfirm({
                    title: 'Wrong Team?',
                    bodyHtml: `<p><strong>${_tn(owedNames)}</strong> still owe${
                        pending.length === 1 && (pending[0].teamNames || []).length === 1 ? 's' : ''
                    } a hex placement from a recent match win. Assign this hex to <strong>${_tn(teamName)}</strong> instead?</p>`,
                    confirmLabel: 'Assign Anyway',
                    danger: true,
                    onConfirm: () => window.assignTeamToHex(btnCoord, parseInt(teamIdStr, 10))
                });
            };
        });
    }

    const _origHandleHexClick = window.handleHexClick;
    window.handleHexClick = function (coord) {
        _origHandleHexClick(coord);
        _augmentTeamPicker(coord);
    };

    // ══════════════════════════════════════════════════════════════
    //  PLAYER VOTES IN RESULT CONFIRM — who voted what, highlighted
    // ══════════════════════════════════════════════════════════════

    const _origOpenQuickConfirm = window.openQuickConfirm;
    window.openQuickConfirm = function (gameId) {
        _origOpenQuickConfirm(gameId);
        _injectVoteInfoIntoConfirm(gameId);
    };

    /**
     * Augment the stock result-confirm popup with the player vote tally:
     * per-option rows (count, percentage, voter names) plus a highlight on
     * the team card the players consider the likely winner.
     */
    function _injectVoteInfoIntoConfirm(gameId) {
        const game = (gameState?.gameQueue || []).find(g => g.id === gameId);
        if (!game || game.isBreak === true) return;
        const votes = game.votes || [];
        if (votes.length === 0) return;
        const content = document.getElementById('resultConfirmContent');
        if (!content || content.querySelector('.confirm-votes-block')) return;

        const SIDE_LETTERS = ['A', 'B', 'C', 'D', 'E'];
        const counts = {};
        votes.forEach(v => { counts[v.result] = (counts[v.result] || 0) + 1; });
        const total = votes.length;
        const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
        const [bestResult, bestCount] = sorted[0];
        const bestPct = Math.round((bestCount / total) * 100);
        const isTie = sorted.filter(([, c]) => c === bestCount).length > 1;

        const labelFor = (result) => {
            const m = result.match(/side_(\d+)_won/);
            if (m) return `Side ${SIDE_LETTERS[parseInt(m[1])] || m[1]} wins`;
            return result === 'draw' ? 'Draw' : result;
        };

        const rowsHtml = sorted.map(([result, count]) => {
            const pct = Math.round((count / total) * 100);
            const names = votes.filter(v => v.result === result)
                .map(v => _esc(v.playerName || 'Player')).join(', ');
            const favored = !isTie && result === bestResult;
            return `<div class="vote-row${favored ? ' favored' : ''}">` +
                   `<span class="vote-row-label">${labelFor(result)}</span>` +
                   `<span class="vote-row-bar"><span style="width:${pct}%"></span></span>` +
                   `<span class="vote-row-count">${count}/${total} &middot; ${pct}%</span>` +
                   `<div class="vote-row-names">${names}</div>` +
                   `</div>`;
        }).join('');

        const badge = isTie
            ? '<span class="vote-badge disputed">SPLIT VOTE</span>'
            : (game.voteConsensus?.passedThreshold
                ? '<span class="vote-badge consensus">CONSENSUS</span>'
                : `<span class="vote-badge leading">LEADING ${bestPct}%</span>`);

        const block = document.createElement('div');
        block.className = 'confirm-votes-block';
        block.innerHTML = `<div class="confirm-votes-title">Player votes ${badge}</div>${rowsHtml}`;

        const actions = content.querySelector('.confirm-actions');
        if (actions) content.insertBefore(block, actions);
        else content.appendChild(block);

        // Highlight the team card the players picked as the likely winner
        if (!isTie) {
            const m = bestResult.match(/side_(\d+)_won/);
            if (m) {
                const card = content.querySelectorAll('.confirm-team')[parseInt(m[1])];
                if (card) {
                    card.classList.add('vote-favored');
                    const pick = document.createElement('div');
                    pick.className = 'vote-favored-badge';
                    pick.textContent = `PLAYERS' PICK · ${bestPct}%`;
                    card.insertBefore(pick, card.firstChild);
                }
            }
        }
    }

    // ══════════════════════════════════════════════════════════════
    //  LIVE MATCH EDITING — change players/game on an ongoing match
    // ══════════════════════════════════════════════════════════════
    //
    // The stock openEditMatchModal refuses ongoing matches, but at a LAN
    // matches change mid-flight (player swap on a restart, broken game
    // replaced). saveMatchEdits() is status-agnostic, so editing live is
    // safe — we re-implement the modal init without the "ongoing" block.

    const _origOpenEditMatchModal = window.openEditMatchModal;
    window.openEditMatchModal = function (gameId) {
        const game = (gameState?.gameQueue || []).find(g => g.id === gameId);
        if (!game || game.status !== 'ongoing') {
            return _origOpenEditMatchModal(gameId);
        }

        // Same init as the original, minus the ongoing rejection
        editMatchState.gameId = gameId;
        editMatchState.game = game.game || game.gameType || '';
        editMatchState.isChallenge = game.isChallenge || false;
        const teams = game.teams || game.sides || [];
        editMatchState.sides = teams.map(team => getMatchTeamPlayers(team));
        while (editMatchState.sides.length < 2) {
            editMatchState.sides.push([]);
        }

        const numEl = document.getElementById('editMatchNumber');
        if (numEl) numEl.textContent = (game.matchNumber ? `#${game.matchNumber}` : '') + ' — LIVE';

        // Round/slot retag fields — mirrors the stock openEditMatchModal
        // population in admin.js (always shown; challenges retag among
        // their own 4 slots via _populateEditMatchSlotOptions).
        const tagRow = document.getElementById('editMatchTagRow');
        if (tagRow) tagRow.style.display = 'flex';
        const roundInput = document.getElementById('editMatchRoundInput');
        if (roundInput) roundInput.value = game.roundNumber !== undefined ? game.roundNumber : '';
        _populateEditMatchSlotOptions(game);

        populateEditGameTypeDropdown();
        renderEditMatchModal();
        document.getElementById('editMatchModal').classList.add('active');
    };

    /**
     * Is this live match shown on a flow card (Match 1/2 or Challenge 1-4
     * in its Playing stage)? Those cards own its controls; admin.js's
     * ongoing list only shows live matches that are NOT on a card (left
     * live by a forced phase change), as a recovery entry.
     */
    window.isOnFlowCard = function (game) {
        if (!_initialized) _initPhaseAdapter();
        if (!_phaseManager || !gameState.currentPhase || !game || game.isBreak) return false;
        const phase = _phaseManager.getCurrentPhase();
        if (phase === 'matches_in_progress' && game.isChallenge !== true) {
            return [1, 2].some(s => _belongsToCurrentSlot(game, s) && _phaseManager.getSlotSubPhase(s) === 'playing');
        }
        if (phase === 'challenge_game' && game.isChallenge === true) {
            const slotId = (!game.slot || game.slot === 'challenge') ? 'challenge1' : game.slot;
            return _phaseManager.getSlotSubPhase(slotId) === 'playing';
        }
        return false;
    };

    /** Send a mis-started match back to the queue as not started. */
    window.revertMatchToQueue = function (gameId) {
        const game = (gameState?.gameQueue || []).find(g => g.id === gameId);
        if (!game || game.status !== 'ongoing') return;
        _openFlowConfirm({
            title: 'Move Match Back to Queue',
            bodyHtml: `<p><strong>${_esc(_matchShortLabel(game))}</strong> will return to the queue as not started. Use this when a match was started by mistake or needs a full restart.</p>`,
            confirmLabel: 'Back to Queue ' + ICON_SVGS.rewind,
            onConfirm: async () => {
                game.status = 'pending';
                delete game.startedAt;
                await saveGameState();
                showStatus('Match moved back to queue.', 'info');
            }
        });
    };

    /**
     * Live matches on a Match/Challenge card get ⚙/⏪ from the card itself;
     * the ongoing list (live matches on no card) gets them injected here
     * after every display update.
     */
    function _injectLiveMatchControls() {
        // Ongoing match cards above the queue (id only available via onclick attr)
        document.querySelectorAll('#ongoingMatchesList .ongoing-match').forEach(el => {
            if (el.querySelector('.live-edit-btn')) return;
            const m = (el.getAttribute('onclick') || '').match(/openQuickConfirm\((\d+)\)/);
            if (!m) return;
            const game = (gameState?.gameQueue || []).find(g => g.id === parseInt(m[1]));
            if (!game || game.isBreak === true) return;
            const actions = el.querySelector('.ongoing-actions');
            if (!actions) return;

            const editBtn = document.createElement('button');
            editBtn.className = 'btn-small secondary live-edit-btn';
            editBtn.title = 'Edit live match (players / game)';
            editBtn.innerHTML = ICON_SVGS.settings;
            editBtn.onclick = (e) => { e.stopPropagation(); window.openEditMatchModal(game.id); };
            actions.appendChild(editBtn);

            const revertBtn = document.createElement('button');
            revertBtn.className = 'btn-small secondary live-revert-btn';
            revertBtn.title = 'Move back to queue (undo start)';
            revertBtn.innerHTML = ICON_SVGS.rewind;
            revertBtn.onclick = (e) => { e.stopPropagation(); window.revertMatchToQueue(game.id); };
            actions.appendChild(revertBtn);
        });
    }

    // ── Override old advanceRound to use phase system when available ──

    const _origAdvanceRound = window.advanceRound;
    window.advanceRound = async function () {
        if (_phaseManager && gameState.currentPhase) {
            await window.advancePhase();
            return;
        }
        if (_origAdvanceRound) _origAdvanceRound();
    };

    // ── Tag every match-creation entry point with round/slot metadata ──
    // All four are top-level async function declarations in admin.js, so
    // window.X already exists for each — same override pattern as startMatch.

    const _origAddMatchToQueue = window.addMatchToQueue;
    window.addMatchToQueue = async function (triggerBtn) {
        const beforeIds = _snapshotQueueIds();
        await _origAddMatchToQueue(triggerBtn);
        await _tagNewQueueEntries(beforeIds);
    };

    const _origConfirmChallengeSetup = window.confirmChallengeSetup;
    window.confirmChallengeSetup = async function (triggerBtn) {
        const beforeIds = _snapshotQueueIds();
        await _origConfirmChallengeSetup(triggerBtn);
        await _tagNewQueueEntries(beforeIds);
    };

    const _origConfirmMassImport = window.confirmMassImport;
    window.confirmMassImport = async function (triggerBtn) {
        const beforeIds = _snapshotQueueIds();
        await _origConfirmMassImport(triggerBtn);
        await _tagImportedBatch(beforeIds); // sequence-based — see comment above
    };

    const _origConfirmAutoMatch = window.confirmAutoMatch;
    window.confirmAutoMatch = async function () {
        const beforeIds = _snapshotQueueIds();
        await _origConfirmAutoMatch();
        await _tagNewQueueEntries(beforeIds);
    };

    // ── Carry the match's round/slot tag onto its pendingHexWins entry ──
    // confirmResult() (called by quickConfirmResult) is where
    // pendingHexWins.push() happens, deep inside a large function —
    // wrapping it here is simpler than duplicating that logic.

    const _origConfirmResult = window.confirmResult;
    window.confirmResult = async function (winnerIndex) {
        const game = selectedQueuedGame; // capture before the original may clear related state
        const matchNumber = game?.matchNumber;
        const roundNumber = game?.roundNumber;
        const slot = game?.slot;

        await _origConfirmResult(winnerIndex);

        if (matchNumber !== undefined && roundNumber !== undefined) {
            const win = (pendingHexWins || []).find(w =>
                w.matchNumber === matchNumber && w.roundNumber === undefined);
            if (win) {
                win.roundNumber = roundNumber;
                win.slot = slot;
                // _origConfirmResult() already persisted the pushed entry
                // (see admin.js confirmResult), but that save ran BEFORE
                // this slot/roundNumber tagging — without this second save,
                // the tag would only reach Firestore incidentally, on
                // whatever unrelated save happens to run next. Since
                // _relevantPendingWinsForPhase() depends on `.slot` to keep
                // Match 1 / Match 2's hex_placement gates independent, this
                // needs to be reliably persisted too.
                await saveGameState();
            }
        }
    };

})();
