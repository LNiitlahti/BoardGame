/**
 * ============================================================================
 * ADMIN-LIGHTWEIGHT.JS
 * ============================================================================
 * Simplified tournament management - no spells, no complex rules
 * Focus: matches, results, board control, scoring
 * ============================================================================
 */

// =============================================================================
// TAP-TO-SELECT INTERACTION HELPER
// =============================================================================
/**
 * Generic tap-to-select / tap-to-place interaction, meant to sit ALONGSIDE
 * existing native HTML5 drag-and-drop on the same elements (not replace it).
 * Native drag events (dragstart/dragover/drop) never fire on iOS/iPadOS
 * Safari, so admins on a tablet had no way to reorder/reassign anything.
 * This gives a second path that works identically for mouse clicks and
 * touch taps: tap an item to "arm" it, tap a destination item to complete
 * the move, tap the armed item again (or empty space) to cancel.
 *
 * Reusable across interaction sites (seating order, team/player assignment,
 * match-side drop zones, match-queue reordering) — each call site supplies
 * its own container/selector/key/callback, no shared DOM assumptions.
 *
 * Uses event delegation on `container` (one click listener, not one per
 * item), so it survives re-renders that replace item elements as long as
 * setupTapToSelect() is called again after each re-render — same lifecycle
 * as the native drag-and-drop setup functions already in this file. Pass an
 * AbortController `signal` (same one used for the drag/drop listeners on a
 * re-render) so both interaction paths get cleaned up together.
 *
 * @param {Object} options
 * @param {Element} options.container - scopes the delegated click listener;
 *   also used as the "empty space" boundary (a click outside any item, but
 *   still inside this container's page area, cancels the current selection).
 * @param {string} options.itemSelector - CSS selector (relative to
 *   container) for tappable/droppable item elements.
 * @param {(el: Element) => *} options.getKey - returns a comparable
 *   identifier for an item element (e.g. seat number, player id).
 * @param {(sourceEl: Element, targetEl: Element) => void} options.onSelect -
 *   called once a source item is armed and a *different*, valid target item
 *   is tapped. Perform the actual swap/move/assignment here.
 * @param {(targetEl: Element, sourceEl: Element) => boolean} [options.isValidTarget] -
 *   optional guard; return false to reject a candidate target (e.g. a
 *   locked seat). When rejected, the tapped element is armed instead
 *   (matches the natural "I meant to pick this one" expectation).
 * @param {(targetEl: Element, sourceEl: Element) => void} [options.onInvalidTarget] -
 *   optional callback fired right before the re-arm described above, so a
 *   call site can surface a brief toast/status message explaining why the
 *   tap didn't complete anything (e.g. "tap a team/player then a side").
 * @param {string} [options.selectedClass='tap-armed'] - CSS class toggled
 *   on the currently armed item for visual feedback.
 * @param {AbortSignal} [options.signal] - forwarded to addEventListener so
 *   the listener is cleaned up alongside other listeners on re-render.
 * @returns {{ clear: () => void, get armedKey(): * }}
 */
function setupTapToSelect(options) {
    const {
        container,
        itemSelector,
        getKey,
        onSelect,
        isValidTarget,
        onInvalidTarget,
        selectedClass = 'tap-armed',
        signal,
    } = options;

    if (!container) return { clear() {}, get armedKey() { return null; } };

    let armedEl = null;

    function clearSelection() {
        if (armedEl) armedEl.classList.remove(selectedClass);
        armedEl = null;
    }

    function arm(el) {
        armedEl = el;
        armedEl.classList.add(selectedClass);
    }

    container.addEventListener('click', (e) => {
        const itemEl = e.target.closest(itemSelector);

        // Tapped empty space (no item under the tap) -> cancel any selection.
        if (!itemEl || !container.contains(itemEl)) {
            clearSelection();
            return;
        }

        // Nothing armed yet -> arm this item.
        if (!armedEl) {
            arm(itemEl);
            return;
        }

        // Tapped the already-armed item again -> cancel.
        if (armedEl === itemEl) {
            clearSelection();
            return;
        }

        // Tapped a different item while one is armed -> attempt placement.
        if (typeof isValidTarget === 'function' && !isValidTarget(itemEl, armedEl)) {
            // Invalid target: re-arm to the newly tapped item instead of a no-op.
            if (typeof onInvalidTarget === 'function') onInvalidTarget(itemEl, armedEl);
            clearSelection();
            arm(itemEl);
            return;
        }

        const sourceEl = armedEl;
        clearSelection();
        onSelect(sourceEl, itemEl);
    }, { signal });

    // Clicking completely outside the container (e.g. a modal close button,
    // or the modal backdrop) leaves no chance for the container's own click
    // listener above to fire, so the armed visual state would otherwise
    // linger until the next full re-render. Catch those here.
    document.addEventListener('click', (e) => {
        if (!armedEl) return;
        if (container.contains(e.target)) return;
        clearSelection();
    }, { signal });

    return {
        clear: clearSelection,
        get armedKey() { return armedEl ? getKey(armedEl) : null; },
    };
}

// =============================================================================
// GLOBAL STATE
// =============================================================================

let gameState = {};
let activeListener = null;
let boardModule = null;
let boardRenderer = null;
let currentUser = null;
let currentTournamentId = null;
let currentUserRole = null; // 'god' or 'admin'
let _prevRenderSignature = null;
let _tournamentLoadedShown = false;
let _prevBoardSignature = null;
let discordChannelConfig = null; // tournaments/{id}/discordConfig/state
let discordChannelCache = [];    // tournaments/{id}/discordConfig/channelCache .channels: [{channelId, name}]
let unsubscribeDiscordConfig = null;
let unsubscribeDiscordChannelCache = null;

/**
 * Resolve the real Discord channel name for one side of a match, from the
 * tournament's Discord config (god.html's Discord Setup tab) -- NOT from
 * the legacy match.discordChannels counter, an arbitrary 1-5 value
 * assigned at match-creation time with no relationship to any real
 * Discord channel. Shared with admin-improved-adapter.js's PhaseManager
 * wiring (same global scope, classic scripts).
 * @param {number|string} slot - match.slot (1 or 2)
 * @param {string} sideId - 'TEAM_A' or 'TEAM_B'
 * @returns {string|null}
 */
function resolveDiscordChannelName(slot, sideId) {
    const slotChannels = discordChannelConfig?.slotChannels;
    if (!slotChannels || slot === undefined || slot === null) return null;

    // Backward compat: a tournament's Discord config saved before 4-slot
    // concurrent challenges existed only has the flat 'challenge' pair —
    // alias it onto challenge1 only (never challenge2-4), mirroring
    // discord-move-planner.js's resolveSlotChannelPair on the Cloud
    // Function side. Keep both in sync if this policy ever changes.
    const key = String(slot) === 'challenge1' && !slotChannels['challenge1'] && slotChannels['challenge']
        ? 'challenge'
        : String(slot);

    const pair = slotChannels[key];
    if (!pair) return null;

    const channelId = pair[sideId === 'TEAM_B' ? 1 : 0];
    if (!channelId) return null;

    const channel = discordChannelCache.find(c => String(c.channelId) === String(channelId));
    return channel?.name || null;
}

// Structured action logger — instantiated eagerly (not lazily, unlike some
// other admin.js state) so player add/remove/link/swap always have
// somewhere to log to, matching what team-manager.js already does in god.html.
const actionLogger = new ActionLogger({
    getFirebaseDB: () => window.firebaseDB,
    getTournamentId: () => currentTournamentId,
    getCurrentUser: () => currentUser,
    getCurrentUserRole: () => currentUserRole,
    getGameState: () => gameState
});

// Match creation state - dynamic array of sides
let manualGameSetup = {
    sides: [[], []] // Start with 2 sides (A, B)
};

// Side labels for display
const SIDE_LABELS = ['A', 'B', 'C', 'D', 'E'];

// Queue drag state
let draggedQueueId = null;

// Selected match for confirmation
let selectedQueuedGame = null;

// Pending auto-generated match
let pendingAutoMatch = null;

// Smart match generator instance (uses BalanceOptimizer)
let smartMatchGenerator = null;

// Hex picker state
let selectedHexCoord = null;

// Pending hex wins - wins that haven't had a hex placed yet.
//
// Backed by gameState.pendingHexWins (persisted via saveGameState(), same
// as gameState.gameQueue/teams) instead of a plain in-memory array — TODO.md
// Task 15: this list is the SOLE gate for advancing past hex_placement_1/2
// (phase-manager.js's _getPendingHexCount(), wired at
// admin-improved-adapter.js:136), so a page refresh mid-hex-placement used
// to silently reset it to [], making the gate report "all clear" regardless
// of true state.
//
// Defined as a `window` accessor (not `let`) so every existing bare
// `pendingHexWins` read/write throughout this file AND
// admin-improved-adapter.js (a separate <script>, loaded after this one,
// sharing the same global scope) transparently goes through gameState with
// zero call-site changes — unqualified global identifier lookups fall
// through to accessor properties defined on `window` exactly like they do
// for `var`/function-declaration globals.
Object.defineProperty(window, 'pendingHexWins', {
    configurable: true,
    get() {
        if (!gameState) return [];
        if (!gameState.pendingHexWins) gameState.pendingHexWins = [];
        return gameState.pendingHexWins;
    },
    set(value) {
        if (gameState) {
            gameState.pendingHexWins = value;
        } else {
            console.warn('pendingHexWins set while gameState is not initialized; value discarded.');
        }
    }
});

// Async operation guard — prevents double-clicks on queue actions
let _asyncBusy = false;

// Game ID to display name mapping (fallback for built-in games)
// Use GAMES_CONFIG from games-config.js for game name mapping
// Backward compatibility: build GAME_NAME_MAP from GAMES_CONFIG
const GAME_NAME_MAP = (typeof GAMES_CONFIG !== 'undefined') ? GAMES_CONFIG.buildNameMap() : {};

/**
 * Get display name for a game ID
 * Checks tournament's gameDefinitions first, then falls back to GAMES_CONFIG
 */
function getGameDisplayName(gameId) {
    // First check if tournament has game definitions (for custom games)
    if (gameState?.gameDefinitions && gameState.gameDefinitions[gameId]) {
        return gameState.gameDefinitions[gameId].name;
    }
    // Use GAMES_CONFIG if available
    if (typeof GAMES_CONFIG !== 'undefined') {
        return GAMES_CONFIG.getGameName(gameId);
    }
    // Fall back to built-in mapping
    return GAME_NAME_MAP[gameId] || gameId;
}

/**
 * Get players from a match team - supports both old and new formats
 * Old format: team.players = [{ name, originalTeamId, originalTeamColor, ... }]
 * New format: team.playerIds = ["p_abc123", "p_def456"]
 * @param {Object} matchTeam - Team object from gameQueue entry
 * @returns {Object[]} Array of player objects with id, name, teamId, teamColor
 */
function getMatchTeamPlayers(matchTeam) {
    if (!matchTeam) return [];

    // New format: playerIds - resolve from registry
    if (matchTeam.playerIds && Array.isArray(matchTeam.playerIds)) {
        return matchTeam.playerIds.map(playerId => {
            if (window.PlayerUtils) {
                const info = window.PlayerUtils.getPlayerDisplayInfo(gameState, playerId);
                return {
                    id: playerId,
                    name: info.name,
                    teamId: info.teamId,
                    originalTeamId: info.teamId,
                    teamColor: info.teamColor,
                    originalTeamColor: info.teamColor,
                    teamName: info.teamName,
                    originalTeamName: info.teamName
                };
            }
            // Fallback if PlayerUtils not loaded
            const player = gameState?.players?.[playerId];
            const team = player ? gameState?.teams?.find(t => t.id === player.teamId) : null;
            return {
                id: playerId,
                name: player?.name || 'Unknown',
                teamId: player?.teamId,
                originalTeamId: player?.teamId,
                teamColor: team?.color || '#666666',
                originalTeamColor: team?.color || '#666666',
                teamName: team?.name,
                originalTeamName: team?.name
            };
        });
    }

    // Old format: players array - look up current names from team roster
    if (matchTeam.players && Array.isArray(matchTeam.players)) {
        return matchTeam.players.map(p => {
            // Try to get current name from team roster
            let currentName = p.name;
            const teamId = p.originalTeamId || p.teamId;
            if (p.id && teamId && gameState?.teams) {
                const team = gameState.teams.find(t => t.id === teamId);
                if (team && team.players) {
                    const rosterPlayer = team.players.find(tp => tp.id === p.id);
                    if (rosterPlayer && rosterPlayer.name) {
                        currentName = rosterPlayer.name;
                    }
                }
            }
            return {
                id: p.id || null,
                name: currentName,
                teamId: teamId,
                originalTeamId: teamId,
                teamColor: p.originalTeamColor || p.teamColor,
                originalTeamColor: p.originalTeamColor || p.teamColor,
                teamName: p.originalTeamName || p.teamName,
                originalTeamName: p.originalTeamName || p.teamName
            };
        });
    }

    return [];
}

// =============================================================================
// INITIALIZATION
// =============================================================================

document.addEventListener('firebase-ready', async function() {
    console.log('Firebase ready, initializing admin...');

    // Check authentication
    firebase.auth().onAuthStateChanged(async (user) => {
        if (!user || user.isAnonymous) {
            window.location.href = (window.BOARDGAME_BASE || '.') + '/login.html';
            return;
        }

        currentUser = user;

        // Check role
        try {
            const userDoc = await window.firebaseDB.collection('users').doc(user.uid).get();
            const userData = userDoc.data();

            if (!userData || (!userData.isGod && !userData.isAdmin)) {
                showToast('Access denied. God or Admin role required.', 'error', 4000);
                setTimeout(() => {
                    window.location.href = (window.BOARDGAME_BASE || '.') + '/full/home.html';
                }, 1500);
                return;
            }

            // Store user role
            currentUserRole = userData.isGod ? 'god' : 'admin';

            // Update UI (navbar elements may be rendered async by navbar.js)
            const userNameEl = document.getElementById('userName');
            const roleBadgeEl = document.getElementById('roleBadge');
            if (userNameEl) userNameEl.textContent = userData.displayName || user.email;
            if (roleBadgeEl) {
                roleBadgeEl.textContent = userData.isGod ? 'GOD' : 'ADMIN';
                roleBadgeEl.className = `navbar-role-badge ${userData.isGod ? 'god' : 'admin'}`;
            }

            // Initialize modules
            initializeBoardModules();

            // Monitor Firebase connection status
            initConnectionMonitor();

            // Tap-to-select alternative to native drag-and-drop for team/player
            // match-side assignment (delegated on a static container, so this
            // only needs to run once -- see setupMatchAssignmentTapToSelect doc).
            setupMatchAssignmentTapToSelect();

            // Tournament context comes from the navbar switcher: URL param first,
            // falling back to the shared storage contract it maintains.
            const tournamentId = resolveTournamentId({
                search: window.location.search,
                paramNames: ['tournamentId'],
                legacyParamNames: ['tournament', 'gameId', 'game'],
                cached: sessionStorage.getItem('currentTournamentId') || localStorage.getItem('currentTournamentId')
            });

            if (tournamentId) {
                await loadTournament(tournamentId);
            }

        } catch (error) {
            console.error('Error checking user role:', error);
            showStatus('Error loading user data', 'error');
        } finally {
            // Always hide the loading overlay — it covers the whole page
            // (including the navbar) at z-index 2000, so leaving it up after
            // an error silently blocks every click, not just this page's UI.
            document.getElementById('loadingOverlay')?.classList.add('hidden');
        }
    });
});

function initializeBoardModules() {
    boardModule = new BoardModule(1);

    const hexBoardContainer = document.getElementById('hexBoard');
    boardRenderer = new BoardRenderer(hexBoardContainer, boardModule, {
        responsive: true,
        showHeartImages: true
    });
    // Phones: pinch-zoom/pan so hexes can be hit accurately. No double-tap:
    // its first tap would already act on a hex (pick modes complete at once).
    if (window.BoardZoom) window.BoardZoom.attach(boardRenderer, { doubleTap: false });

    // Initial empty render
    boardRenderer.render({});

    // Initialize effects panel
    initEffectsPanel();
}

/**
 * Apply hex terrain images dynamically via CSS
 * Creates coordinate-specific background-image rules for each hex
 */
function applyHexImages(enabled) {
    let styleEl = document.getElementById('hex-images-dynamic-css');

    if (!enabled) {
        if (styleEl) styleEl.remove();
        return;
    }

    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'hex-images-dynamic-css';
        document.head.appendChild(styleEl);
    }

    styleEl.textContent = window.BoardLayouts.hexImagesCss(
        boardModule.layout, window.BOARDGAME_BASE || '.'
    );
}

/**
 * Initialize the visual effects panel
 */
function initEffectsPanel() {
    document.querySelectorAll('.effect-btn').forEach(btn => {
        const effectName = btn.dataset.effect;

        // Apply initial state for buttons that start active
        if (btn.classList.contains('active')) {
            document.body.classList.add(`effect-${effectName}`);
            // Special handling for hex-images
            if (effectName === 'hex-images') {
                applyHexImages(true);
            }
            // Special handling for heart-images
            if (effectName === 'heart-images' && boardRenderer) {
                boardRenderer.toggleHeartImages(true);
            }
        }

        btn.addEventListener('click', () => {
            btn.classList.toggle('active');
            const isActive = btn.classList.contains('active');

            // Toggle body class for CSS effects
            document.body.classList.toggle(`effect-${effectName}`, isActive);

            // Special handling for hex-images (generates dynamic CSS)
            if (effectName === 'hex-images') {
                applyHexImages(isActive);
            }

            // Special handling for heart-images (uses renderer method)
            if (effectName === 'heart-images' && boardRenderer) {
                boardRenderer.toggleHeartImages(isActive);
            }

            console.log(`Effect "${effectName}": ${isActive ? 'ON' : 'OFF'}`);
        });
    });
}

// =============================================================================
// TOURNAMENT LOADING
// =============================================================================

async function refreshCurrentTournament() {
    if (!currentTournamentId) {
        showStatus('No tournament selected', 'error');
        return;
    }
    showStatus('Refreshing tournament...', 'info');
    await loadTournament(currentTournamentId);
    showStatus('Tournament refreshed', 'success');
}

async function loadTournament(tournamentId) {
    if (!tournamentId) return;

    // Cleanup previous listener
    if (activeListener) {
        activeListener();
        activeListener = null;
    }
    if (unsubscribeDiscordConfig) {
        unsubscribeDiscordConfig();
        unsubscribeDiscordConfig = null;
    }
    if (unsubscribeDiscordChannelCache) {
        unsubscribeDiscordChannelCache();
        unsubscribeDiscordChannelCache = null;
    }

    currentTournamentId = tournamentId;

    // Cache tournament context for navbar and cross-page navigation
    sessionStorage.setItem('currentTournamentId', tournamentId);
    localStorage.setItem('currentTournamentId', tournamentId);

    // Tournament chat — mount once, then just re-point it at the new tournament.
    // Admins aren't on a team, so no teamId is passed.
    if (window.ChatModule) {
        if (window._chatModule) {
            window._chatModule.switchTournament(tournamentId);
        } else {
            window._chatModule = new ChatModule({ tournamentId });
            window._chatModule.mount();
        }
    }

    showStatus('Loading tournament...', 'info');
    _tournamentLoadedShown = false;

    try {
        const tournamentRef = window.firebaseDB.collection('tournaments').doc(tournamentId);

        // Set up real-time listener
        activeListener = window.firebaseOnSnapshot(tournamentRef, async (docSnapshot) => {
            _connectivityProbe?.noteSnapshot();
            if (docSnapshot.exists) {
                const newData = docSnapshot.data();
                // In-place update keeps the object reference stable for OOP modules
                Object.keys(gameState).forEach(k => { if (!(k in newData)) delete gameState[k]; });
                Object.assign(gameState, newData);
                gameState.tournamentId = tournamentId;

                // Check if migration to normalized players is needed
                if (window.PlayerUtils && window.PlayerUtils.needsPlayerMigration(gameState)) {
                    console.log('Migrating tournament to normalized player structure...');
                    window.PlayerUtils.migrateToNormalizedPlayers(gameState);
                    await saveGameState();
                    showStatus('Tournament migrated to new format', 'info');
                }

                // Update connection status
                updateConnectionStatus('connected');

                // Cache tournament name for navbar
                const tName = gameState.tournamentName || gameState.name || tournamentId;
                sessionStorage.setItem('currentTournamentName', tName);
                localStorage.setItem('currentTournamentName', tName);
                const navLabel = document.getElementById('navTournamentLabel');
                if (navLabel) {
                    const navLabelText = navLabel.querySelector('.navbar-tournament-name-text') || navLabel;
                    navLabelText.textContent = tName;
                    navLabel.title = tName;
                    navLabel.classList.remove('empty');
                }

                // Update all displays (skip if nothing display-relevant changed)
                const newSignature = window.RenderSignature.computeFieldSignature(
                    gameState, window.RenderSignature.EXCLUDED_KEYS
                );
                if (newSignature !== _prevRenderSignature) {
                    _prevRenderSignature = newSignature;
                    updateDisplay();

                    // Apply custom team colors from Firebase
                    applyTeamColors();
                }

                // "Tournament loaded" once per load, not on every snapshot:
                // a snapshot lands right after each save and used to wipe
                // whatever the save had just put in the status line (the
                // result toast with its Undo button, for one).
                if (gameState.status === 'archived') {
                    showStatus('This tournament is archived. Changes are blocked by the server.', 'warning');
                } else if (!_tournamentLoadedShown) {
                    _tournamentLoadedShown = true;
                    showStatus('Tournament loaded', 'success');
                }
            } else {
                showStatus('Tournament not found', 'error');
                gameState = null;
            }
        }, (error) => {
            console.error('Listener error:', error);
            updateConnectionStatus('disconnected');
            showStatus('Connection error', 'error');
        });

        startConnectivityProbe(tournamentRef);

        // Real Discord channel mapping (slot+side -> channel id -> name),
        // configured on god.html's Discord Setup tab. Loaded eagerly here
        // (not gated behind DiscordPanel's own tab-open fetch) so the flow
        // panel's channel badges have data as soon as a tournament loads.
        const discordConfigRef = tournamentRef.collection('discordConfig');
        unsubscribeDiscordConfig = window.firebaseOnSnapshot(discordConfigRef.doc('state'), (doc) => {
            discordChannelConfig = doc.exists ? doc.data() : null;
            updateDisplay();
        }, (error) => {
            console.error('Error loading discordConfig/state:', error);
        });
        unsubscribeDiscordChannelCache = window.firebaseOnSnapshot(discordConfigRef.doc('channelCache'), (doc) => {
            discordChannelCache = doc.exists ? (doc.data().channels || []) : [];
            updateDisplay();
        }, (error) => {
            console.error('Error loading discordConfig/channelCache:', error);
        });

    } catch (error) {
        console.error('Error loading tournament:', error);
        showStatus('Error loading tournament', 'error');
    }
}

// =============================================================================
// TOURNAMENT STATE MANAGEMENT
// =============================================================================

const TOURNAMENT_STATES = ['setup', 'playing', 'finished', 'archived'];

function updateTournamentStateButton() {
    const btn = document.getElementById('tournamentStateBtn');
    if (!btn) return;

    if (!gameState.teams) {
        btn.style.display = 'none';
        return;
    }

    const state = gameState.status || 'setup';
    btn.textContent = state;
    btn.style.display = 'inline-block';
    btn.className = 'btn-small tournament-state-btn state-' + state;
}

function openStateChangeModal() {
    if (!gameState || !currentTournamentId) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    const currentState = gameState.status || 'setup';
    const options = document.querySelectorAll('#stateOptions .state-option');
    options.forEach(opt => {
        const state = opt.dataset.state;
        opt.classList.toggle('current', state === currentState);

        // Archive button only visible when current state is 'finished' or already 'archived'
        if (state === 'archived') {
            opt.style.display = (currentState === 'finished' || currentState === 'archived') ? '' : 'none';
        }

        // When archived, only God can see other state options to unarchive
        if (currentState === 'archived' && state !== 'archived') {
            opt.style.display = (currentUserRole === 'god') ? '' : 'none';
        }
    });

    // Show warning for non-God users viewing archived tournament
    const warningEl = document.getElementById('archivedWarning');
    if (warningEl) {
        warningEl.style.display = (currentState === 'archived' && currentUserRole !== 'god') ? 'block' : 'none';
    }

    document.getElementById('stateChangeModal').classList.add('active');
}

function closeStateChangeModal() {
    document.getElementById('stateChangeModal').classList.remove('active');
}

async function confirmStateChange(newState) {
    if (!gameState || !currentTournamentId) return;

    const currentState = gameState.status || 'setup';
    if (newState === currentState) {
        closeStateChangeModal();
        return;
    }

    // ── Phase-system coupling ──
    // "finished" must go through the phase machine (endTournament sets both
    // currentPhase and status atomically); otherwise the next phase advance
    // silently flips status back to 'playing'.
    if (newState === 'finished' && gameState.currentPhase &&
        gameState.currentPhase.name !== 'tournament_end') {
        if (!confirm('End the tournament? The phase flow jumps to Tournament End. This cannot be undone.')) return;
        closeStateChangeModal();
        if (typeof window.endTournamentViaPhase === 'function') {
            await window.endTournamentViaPhase();
            updateTournamentStateButton();
        } else {
            showStatus('Phase adapter not ready — try again in a moment.', 'warning');
        }
        return;
    }
    // Going back to "setup" while the phase flow is running would desync the
    // two state systems permanently (the Flow Panel keys off currentPhase).
    if (newState === 'setup' && gameState.currentPhase) {
        showStatus('Phase flow is already running — cannot return to setup. Use Set Phase (god) if you need to rewind.', 'warning');
        return;
    }

    // Archive requires confirmation
    if (newState === 'archived') {
        if (!confirm('Archive this tournament? Archived tournaments are protected from edits. Only God users can unarchive.')) {
            return;
        }
        gameState.archivedAt = new Date().toISOString();
    }

    // Unarchiving requires God role
    if (currentState === 'archived') {
        if (currentUserRole !== 'god') {
            showStatus('Only God users can unarchive tournaments', 'error');
            return;
        }
        gameState.archivedAt = null;
    }

    gameState.status = newState;
    await saveGameState();
    updateTournamentStateButton();
    closeStateChangeModal();
    showStatus(`Tournament state changed to ${newState}`, 'success');
}

// =============================================================================
// DISPLAY UPDATES
// =============================================================================

function updateDisplay() {
    if (!gameState.teams) return;

    // Load room hexes into board module if available
    if (gameState.rooms && boardModule) {
        boardModule.setRoomHexes(gameState.rooms);
    }

    // Update navbar (element may not exist if navbar.js hasn't rendered yet)
    const navTournament = document.getElementById('navTournamentName');
    if (navTournament) navTournament.textContent = gameState.name || 'Tournament';

    // Update tournament state button
    updateTournamentStateButton();

    // Update round info
    document.getElementById('currentRound').textContent = gameState.currentRound || 0;
    document.getElementById('gamesPlayed').textContent = gameState.gamesPlayed || 0;

    // Count hexes
    const hexCount = Object.keys(gameState.board || {}).length;
    document.getElementById('hexCount').textContent = hexCount;

    // Count hearts controlled
    const heartsControlled = Object.keys(gameState.heartHexControl || {}).length;
    document.getElementById('heartsControlled').textContent = heartsControlled;

    // Update game type dropdown
    updateGameTypeDropdown();

    // Update teams
    renderTeamsList();

    // Update board
    renderBoard();

    // Update queue (not-started entries) and the live list (live breaks and
    // any live match that isn't on a Match/Challenge card)
    renderMatchQueue();
    renderOngoingMatches();

    // Render match creation zones (in case sides changed)
    renderMatchCreationZones();

    // Board / Match layout follows the phase (admin-layout.js)
    window.AdminLayout?.onPhase(gameState.currentPhase?.name || null);

    // Hook for phase adapter (full/admin.html)
    if (window._onAdminDisplayUpdate) window._onAdminDisplayUpdate();

    updateCurrentTaskCard();
}

/**
 * Populate game type dropdown from tournament's selectedGames
 */
function updateGameTypeDropdown() {
    const select = document.getElementById('gameType');
    if (!select) return;
    const selectedGames = gameState?.selectedGames || [];

    // If no games defined, show placeholder
    if (selectedGames.length === 0) {
        select.innerHTML = '<option value="">No games defined in tournament</option>';
        return;
    }

    // Build options from tournament's selected games. Keep the admin's
    // current choice: this runs on every live update, including while the
    // match pop-up is open.
    const previous = select.value;
    select.innerHTML = selectedGames.map(gameId => {
        const displayName = getGameDisplayName(gameId);
        return `<option value="${gameId}">${displayName}</option>`;
    }).join('');
    if (previous && selectedGames.includes(previous)) select.value = previous;
}

function updateConnectionStatus(status) {
    const indicator = document.getElementById('connectionStatus');
    if (!indicator) return;
    indicator.classList.remove('connected', 'disconnected', 'warning');
    indicator.classList.add(status);
    indicator.title = `Firebase: ${status}`;

    // Sync with connection banner from toast.js
    if (status === 'disconnected') {
        if (typeof showConnectionBanner === 'function') showConnectionBanner();
    } else {
        if (typeof hideConnectionBanner === 'function') hideConnectionBanner();
    }
}

/**
 * Monitor browser connection state using native online/offline events.
 * Shows/hides the offline banner and sets window._isOffline flag.
 */
function initConnectionMonitor() {
    // Set initial state
    if (!navigator.onLine) {
        updateConnectionStatus('disconnected');
    }

    // The native events are only hints: 'online' means an interface came
    // up, not that the server answers. The probe (startConnectivityProbe)
    // has the last word; here only 'offline' is trusted at once.
    window.addEventListener('online', () => {
        if (_connectivityProbe) _connectivityProbe.probe();
        else updateConnectionStatus('connected');
    });

    window.addEventListener('offline', () => {
        updateConnectionStatus('disconnected');
    });
}

/**
 * Server probe (shared/scripts/connectivity.js): a tiny server read every
 * CONNECTIVITY_INTERVAL_MS. "Wi-Fi connected, no internet" shows the banner
 * and sets window._isOffline, which saveGameState() and confirmResult()
 * check. Started once the tournament listener exists; restarted on a
 * tournament switch.
 */
const CONNECTIVITY_INTERVAL_MS = 20000;
let _connectivityProbe = null;

function startConnectivityProbe(tournamentRef) {
    if (typeof ConnectivityProbe === 'undefined') return;
    if (_connectivityProbe) _connectivityProbe.stop();
    _connectivityProbe = ConnectivityProbe.create({
        getRef: () => tournamentRef.collection('meta').doc('actionLogCounter'),
        intervalMs: window.__connectivityIntervalMs || CONNECTIVITY_INTERVAL_MS, // __connectivityIntervalMs: test-only override
        onChange: (state) => updateConnectionStatus(state === 'offline' ? 'disconnected' : 'connected')
    });
    _connectivityProbe.start();
}

// =============================================================================
// TEAMS DISPLAY
// =============================================================================

/**
 * Draggable/tappable team + player chips for building a match. Same
 * classes and data-* attributes the drag-and-drop and tap-to-select code
 * already uses (.team-header / .player-item with data-team-id,
 * data-player-index), so dragTeam/dragPlayer/assignTeamToSide work as before.
 * Rendered inside the match pop-up (match-dialog.js).
 */
function buildMatchPickerHTML() {
    if (!gameState?.teams || gameState.teams.length === 0) {
        return '<p class="queue-empty">No teams found</p>';
    }
    const duplicateNames = getDuplicateRosterNames(gameState.teams);
    return gameState.teams.map(team => {
        const teamColor = team.color || getTeamColor(team.id);
        const players = team.players || [];
        const playerItems = players.map((p, idx) => {
            const isDuplicate = duplicateNames.has((p.name || '').trim().toLowerCase());
            const disambiguator = isDuplicate ? getPlayerDisambiguator(p) : '';
            const disambiguatorHtml = disambiguator
                ? `<span class="player-disambiguator" title="Shown because another player in this tournament has the same name">(${escapeHtml(disambiguator)})</span>`
                : '';
            return `
            <div class="player-item"
                 draggable="true"
                 data-team-id="${team.id}"
                 data-player-index="${idx}"
                 title="Drag to add this player, or tap this and a side (either one first)"
                 ondragstart="dragPlayer(event, ${team.id}, ${idx})"
                 ondragend="dragEnd(event)">
                <span class="player-drag-handle">${ICON_SVGS.gripVertical}</span>
                <span class="player-name">${escapeHtml(p.name)}</span>${disambiguatorHtml}
            </div>`;
        }).join('');
        return `
            <div class="picker-team" style="--team-color: ${teamColor}">
                <div class="team-header"
                     draggable="true"
                     data-team-id="${team.id}"
                     ondragstart="dragTeam(event, ${team.id})"
                     ondragend="dragEnd(event)"
                     title="Drag to add entire team, or tap this and a side (either one first)">
                    <span class="team-name" style="color: ${teamColor}">${escapeHtml(team.name || 'Team ' + team.id)}</span>
                </div>
                <div class="team-players-list">${playerItems}</div>
            </div>`;
    }).join('');
}

/**
 * Left column: one compact row per team, sorted by points. Point
 * corrections and the roster live in the team details pop-up.
 */
function renderTeamsList() {
    const container = document.getElementById('teamsList');
    if (!container) return;
    if (!gameState?.teams || gameState.teams.length === 0) {
        container.innerHTML = '<p class="queue-empty">No teams found</p>';
        return;
    }
    const board = gameState.board || {};
    const hearts = gameState.heartHexControl || {};
    const sorted = [...gameState.teams].sort((a, b) => (b.points || 0) - (a.points || 0));
    // Column headings instead of glyphs: at a glance the admin must tell points, hexes,
    // hearts and wins apart without hovering.
    const head = `
            <div class="team-row team-row-head" aria-hidden="true">
                <span class="team-row-name">Team</span>
                <span class="team-row-stat">Pts</span>
                <span class="team-row-stat">Hex</span>
                <span class="team-row-stat">Hearts</span>
                <span class="team-row-stat">Wins</span>
            </div>`;
    container.innerHTML = head + sorted.map(team => {
        const color = team.color || getTeamColor(team.id);
        const hexes = Object.values(board).filter(t => String(t) === String(team.id)).length;
        // heartHexControl maps coord -> teamId
        const heartCount = Object.values(hearts).filter(h => String(h) === String(team.id)).length;
        return `
            <button type="button" class="team-row" style="--team-color: ${color}"
                    onclick="openTeamDetails(${team.id})" title="${escapeHtml(team.name || 'Team ' + team.id)}: details and point corrections">
                <span class="team-row-name">${escapeHtml(team.name || 'Team ' + team.id)}</span>
                <span class="team-row-stat team-row-points" title="Points">${team.points || 0}</span>
                <span class="team-row-stat" title="Hexes held">${hexes}</span>
                <span class="team-row-stat" title="Hearts held">${heartCount}</span>
                <span class="team-row-stat" title="Games won">${team.gamesWon || 0}</span>
            </button>`;
    }).join('');
    if (_teamDetailsOpenId !== null) renderTeamDetails(_teamDetailsOpenId);
}

// ── Spell history pop-up (⋯ More → Spell history) ──
// spell-engine.js renders the list into #spellHistory whenever state changes.
function openSpellHistory() {
    document.getElementById('spellHistoryModal')?.classList.add('active');
}

function closeSpellHistory() {
    document.getElementById('spellHistoryModal')?.classList.remove('active');
}

// ── Team details pop-up (opened from a team row) ──
let _teamDetailsOpenId = null;

// Point corrections are tucked behind "Correct points…": the flow awards
// points itself (match results, territory points), so ± is a correction
// tool, not the normal way to change a score. Remembered while the pop-up
// is open, because live updates re-render it.
let _teamPointsCorrectionOpen = false;

function openTeamDetails(teamId) {
    _teamDetailsOpenId = teamId;
    _teamPointsCorrectionOpen = false;
    renderTeamDetails(teamId);
    document.getElementById('teamDetailsModal')?.classList.add('active');
}

function closeTeamDetails() {
    _teamDetailsOpenId = null;
    document.getElementById('teamDetailsModal')?.classList.remove('active');
}

function renderTeamDetails(teamId) {
    const team = gameState?.teams?.find(t => String(t.id) === String(teamId));
    const body = document.getElementById('teamDetailsBody');
    const title = document.getElementById('teamDetailsTitle');
    if (!team || !body) return;
    const color = team.color || getTeamColor(team.id);
    if (title) { title.textContent = team.name || `Team ${team.id}`; title.style.color = color; }
    const players = (team.players || []).map(p => `<li>${escapeHtml(p.name)}</li>`).join('');
    body.innerHTML = `
        <p class="team-details-points"><span>Points</span> <strong>${team.points || 0}</strong></p>
        <details class="points-correction" ${_teamPointsCorrectionOpen ? 'open' : ''}
                 ontoggle="_teamPointsCorrectionOpen = this.open">
            <summary>Correct points&hellip;</summary>
            <p class="modal-hint">Points are awarded by the flow (match results and territory points). Use this only to fix a mistake; every change is logged and can be undone.</p>
            <div class="team-points-row">
                <button class="btn secondary points-btn" onclick="adjustTeamPoints(${team.id}, -1, event)">-</button>
                <input type="number" class="points-input" value="${team.points || 0}"
                       onchange="setTeamPoints(${team.id}, this.value)">
                <button class="btn secondary points-btn" onclick="adjustTeamPoints(${team.id}, 1, event)">+</button>
            </div>
        </details>
        <p class="team-split-count">
            Split: <b>${team.splitCount || 0}</b> &middot; Challenge: <b>${team.challengeSplitCount || 0}</b> &middot; Wins: <b>${team.gamesWon || 0}</b>
        </p>
        <ul class="team-details-players">${players}</ul>`;
}

function getTeamColor(teamId) {
    if (teamId == null) return '#666666';

    // First check if team has a custom color set in Firebase
    // Use string comparison to handle type mismatches (string vs number IDs)
    if (gameState?.teams) {
        const team = gameState.teams.find(t => String(t.id) === String(teamId));
        if (team?.color) {
            return team.color;
        }
    }

    // Fallback to default colors
    const colors = {
        1: '#de392c',
        2: '#2278a3',
        3: '#2e9158',
        4: '#f7ba32',
        5: '#22241d'
    };
    return colors[teamId] || '#666666';
}

async function adjustTeamPoints(teamId, delta, e) {
    if (e) e.stopPropagation();
    await changeTeamPointsTx(teamId, { delta, source: 'correction', reason: 'Manual adjustment' });
}

/**
 * Change one team's points inside a Firestore transaction and write the
 * points_changed ledger entry. `change` is PointsLedger.change()'s second
 * argument ({delta|set, source, reason, ref}). Resolves to {entry, logId}
 * or null when nothing was written.
 */
async function changeTeamPointsTx(teamId, change, { undoable = true } = {}) {
    if (!gameState?.teams || !currentTournamentId) return null;

    // Delta adjustments must go through a transaction: two admin devices
    // both reading their own stale local gameState, adding a delta, then
    // saveGameState()-ing the whole doc (which fully overwrites the `teams`
    // array — Firestore merge:true doesn't merge array elements) can silently
    // drop one device's edit (bug #5a). The transaction re-reads the current
    // server value immediately before writing, so concurrent deltas
    // correctly accumulate instead of racing.
    const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
    let updatedTeams = null;
    let entry = null;
    try {
        await window.firebaseDB.runTransaction(async (transaction) => {
            const doc = await transaction.get(tournamentRef);
            const teams = (doc.data() || {}).teams || [];
            const idx = teams.findIndex(t => String(t.id) === String(teamId));
            if (idx === -1) return;
            const fresh = { ...teams[idx] };
            entry = PointsLedger.change(fresh, change);
            teams[idx] = fresh;
            transaction.update(tournamentRef, { teams });
            updatedTeams = teams;
        });
    } catch (error) {
        console.error('Error adjusting team points:', error);
        showStatus('Error saving points to Firebase', 'error');
        return null;
    }

    if (!updatedTeams || !entry) return null;
    gameState.teams = updatedTeams;
    renderTeamsList();
    const logId = await PointsLedger.log(entry, window.logAction, { undoable });
    return { entry, logId };
}
window.changeTeamPointsTx = changeTeamPointsTx;

async function setTeamPoints(teamId, value) {
    if (!gameState?.teams) return;

    const team = gameState.teams.find(t => t.id === teamId);
    if (team) {
        const entry = PointsLedger.change(team, { set: parseInt(value) || 0, source: 'correction', reason: 'Points set by admin' });
        await saveGameState();
        PointsLedger.log(entry, window.logAction);
    }
}

// =============================================================================
// PLAYER MANAGEMENT (LOCAL - NO FIREBASE USERS)
// =============================================================================

/**
 * Open the player manager modal
 */
function openPlayerManager() {
    if (!gameState?.teams) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    renderPlayerManager();
    document.getElementById('playerManagerModal').classList.add('active');
}

/**
 * Close the player manager modal
 */
function closePlayerManager() {
    document.getElementById('playerManagerModal').classList.remove('active');
}

/**
 * Render the player manager content
 */
function renderPlayerManager() {
    const container = document.getElementById('playerManagerTeams');

    if (!gameState?.teams || gameState.teams.length === 0) {
        container.innerHTML = '<p class="queue-empty">No teams in this tournament</p>';
        return;
    }

    // NOT a display-only cap. The scoring rule "only a team whose FULL team is
    // on the winning side scores" is implemented everywhere as the literal
    // `count >= 2`, which is correct ONLY while this is 2. Raising it silently
    // grants full credit to split teams (2-of-3 on the winning side).
    // Duplicated in team-manager.js. See docs/architecture/scoring.md.
    const MAX_PLAYERS_PER_TEAM = 2;

    const duplicateNames = getDuplicateRosterNames(gameState.teams);

    container.innerHTML = gameState.teams.map(team => {
        const teamColor = team.color || getTeamColor(team.id);
        const players = team.players || [];
        const canAddMore = players.length < MAX_PLAYERS_PER_TEAM;

        const playersList = players.map((player, idx) => {
            const isLinked = !!player.uid;
            const isDuplicate = duplicateNames.has((player.name || '').trim().toLowerCase());
            const disambiguator = isDuplicate ? getPlayerDisambiguator(player) : '';
            const disambiguatorHtml = disambiguator
                ? `<span class="pm-player-disambiguator" title="Another player in this tournament has the same name" style="font-size:0.7rem;color:var(--text-tertiary);white-space:nowrap;">${escapeHtml(disambiguator)}</span>`
                : '';
            return `
            <div class="pm-player">
                <div class="pm-player-info" style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;">
                    <input type="text" value="${escapeHtml(player.name || '')}"
                           onchange="updatePlayerName(${team.id}, ${idx}, this.value)"
                           placeholder="Player name">
                    <span class="pm-player-badge" style="font-size:0.7rem;color:${isLinked ? '#10b981' : '#f59e0b'};">
                        ${isLinked ? '● Linked' : '○ Placeholder'}
                    </span>
                    ${disambiguatorHtml}
                </div>
                <button class="btn-remove" onclick="removePlayerFromTeam(${team.id}, ${idx})" title="Delete this slot" aria-label="Delete this slot">${ICON_SVGS.x}</button>
            </div>
        `;
        }).join('');

        // Only show add player section if under the limit
        const addPlayerSection = canAddMore ? `
            <div class="pm-add-player">
                <input type="text" id="newPlayer-${team.id}" placeholder="New player name..."
                       onkeypress="if(event.key === 'Enter') addPlayerToTeam(${team.id})">
                <button class="btn secondary" onclick="addPlayerToTeam(${team.id})">Add</button>
            </div>
        ` : '';

        return `
            <div class="pm-team" style="--team-color: ${teamColor}">
                <div class="pm-team-header">
                    <input type="text" class="pm-team-name" value="${team.name || 'Team ' + team.id}"
                           onchange="updateTeamName(${team.id}, this.value)"
                           style="color: ${teamColor}">
                    <span class="team-wins">${players.length}/${MAX_PLAYERS_PER_TEAM} players</span>
                </div>
                <div class="pm-team-color">
                    <label style="font-size: 0.75rem; color: var(--text-tertiary);">Team Color:</label>
                    <input type="color" value="${teamColor}"
                           onchange="updateTeamColor(${team.id}, this.value)"
                           style="width: 40px; height: 28px; cursor: pointer; border: none; background: none;">
                    <span style="font-size: 0.7rem; color: var(--text-tertiary); font-family: monospace;">${teamColor}</span>
                </div>
                <div class="pm-players-list">
                    ${playersList || '<p class="queue-empty" style="padding: 8px;">No players yet</p>'}
                </div>
                ${addPlayerSection}
            </div>
        `;
    }).join('');
}

/**
 * Add a new player to a team
 * Uses normalized player registry for consistent ID management
 */
async function addPlayerToTeam(teamId) {
    const input = document.getElementById(`newPlayer-${teamId}`);
    const playerName = input.value.trim();

    if (!playerName) {
        showStatus('Enter a player name', 'warning');
        return;
    }

    const team = gameState.teams.find(t => t.id === teamId);
    if (!team) return;

    // Generate player ID and add to registry
    let playerId;
    if (window.PlayerUtils) {
        playerId = window.PlayerUtils.addPlayerToTeam(gameState, teamId, { name: playerName });
    } else {
        // Fallback if PlayerUtils not loaded
        playerId = `p_${Date.now().toString(36)}${Math.random().toString(36).substring(2, 6)}`;
        gameState.players = gameState.players || {};
        gameState.players[playerId] = {
            id: playerId,
            name: playerName,
            teamId: teamId,
            createdAt: new Date().toISOString()
        };
        team.playerIds = team.playerIds || [];
        team.playerIds.push(playerId);
    }

    // Also maintain legacy players array for backward compatibility during transition
    team.players = team.players || [];
    team.players.push({
        id: playerId,
        name: playerName
    });

    await saveGameState();
    actionLogger.logAction('player_added', 'admin', {
        teamId, teamName: team.name, playerName, playerId
    }, { playerId, teamId });
    input.value = '';
    renderPlayerManager();
    renderTeamsList();
    showStatus(`Added ${playerName} to ${team.name}`, 'success');
}

/**
 * Remove a player from a team
 * Also removes from registry and playerIds
 */
async function removePlayerFromTeam(teamId, playerIndex) {
    const team = gameState.teams.find(t => t.id === teamId);
    if (!team || !team.players) return;

    const player = team.players[playerIndex];
    const playerName = player?.name || 'Player';
    const playerId = player?.id;
    const isLinked = !!player?.uid;

    const confirmMsg = isLinked
        ? `Delete "${playerName}"'s slot from ${team.name}? This permanently removes their match history attribution and cannot be undone — if you're replacing this player, use god.html's Users tab to swap instead.`
        : `Delete this empty slot from ${team.name}? This cannot be undone.`;
    if (!confirm(confirmMsg)) return;

    if (playerId && window.PlayerUtils) {
        window.PlayerUtils.deletePlayerSlot(gameState, teamId, playerId);
    } else {
        team.players.splice(playerIndex, 1);
        if (playerId && team.playerIds) {
            team.playerIds = team.playerIds.filter(id => id !== playerId);
        }
    }

    // Linked players need their Firestore user doc unhooked too, or a stale
    // assignedTeamId strands them on a team they've been removed from.
    if (isLinked && window.firebaseDB) {
        try {
            if (!team.formerPlayers) team.formerPlayers = [];
            team.formerPlayers.push({
                uid: player.uid, playerId, name: playerName,
                leftAt: new Date().toISOString(), pointsWhenLeft: team.points || 0
            });
            // Only clear if their account still points at this exact slot —
            // they may have since been linked into a different tournament,
            // whose assignment must not get wiped out here.
            const userRef = window.firebaseDB.collection('users').doc(player.uid);
            const userSnap = await userRef.get();
            if (window.UserAssignment.shouldClearUserAssignment(userSnap.data(), { tournamentId: currentTournamentId, playerId })) {
                await userRef.update({
                    assignedTournamentId: null, assignedTeamId: null, assignedTeamName: null,
                    assignedPlayerId: null, isPlayer: false,
                    unassignedAt: new Date().toISOString(),
                    unassignedBy: firebase.auth().currentUser?.uid || 'admin'
                });
            }
        } catch (error) {
            console.error('[Admin] Failed to clear removed player\'s user doc:', error);
        }
    }

    await saveGameState();
    actionLogger.logAction('player_removed', 'admin', {
        teamId, teamName: team.name, playerName, playerId, wasLinked: isLinked
    }, { player });
    renderPlayerManager();
    renderTeamsList();
    showStatus(`Removed ${playerName}`, 'success');
}

/**
 * Update a player's name
 * Also updates in registry if using normalized structure
 */
async function updatePlayerName(teamId, playerIndex, newName) {
    const team = gameState.teams.find(t => t.id === teamId);
    if (!team || !team.players || !team.players[playerIndex]) return;

    const trimmedName = newName.trim();
    const playerId = team.players[playerIndex].id;

    // Update in legacy players array
    team.players[playerIndex].name = trimmedName;

    // Also update in registry if using normalized structure
    if (playerId && gameState.players && gameState.players[playerId]) {
        gameState.players[playerId].name = trimmedName;
    }

    await saveGameState();
    renderTeamsList();
    renderMatchQueue(); // Also update match queue with new player names
    renderOngoingMatches();
}

/**
 * Update a team's name
 */
async function updateTeamName(teamId, newName) {
    const team = gameState.teams.find(t => t.id === teamId);
    if (!team) return;

    const trimmed = newName.trim();
    if (!trimmed || trimmed === team.name) return;

    const oldName = team.name;

    // Name history
    if (!team.nameHistory) team.nameHistory = [];
    team.nameHistory.push({
        oldName,
        newName: trimmed,
        changedAt: new Date().toISOString(),
        changedBy: firebase.auth().currentUser?.uid || 'unknown'
    });

    team.name = trimmed;

    await saveGameState();
    renderTeamsList();
    renderPlayerManager();

    // Update user docs with new team name
    try {
        const db = window.firebaseDB;
        if (db && team.players) {
            const batch = db.batch();
            let hasBatchOps = false;
            for (const player of team.players) {
                if (player.uid) {
                    batch.update(db.collection('users').doc(player.uid), {
                        assignedTeamName: trimmed
                    });
                    hasBatchOps = true;
                }
            }
            if (hasBatchOps) await batch.commit();
        }
    } catch (e) {
        console.warn('[Admin] Failed to update user docs with new team name:', e);
    }
}

/**
 * Update a team's color
 */
async function updateTeamColor(teamId, newColor) {
    const team = gameState.teams.find(t => t.id === teamId);
    if (!team) return;

    team.color = newColor;

    await saveGameState();

    // Update CSS variables for this team
    applyTeamColors();

    renderTeamsList();
    renderPlayerManager();
    renderBoard();

    showStatus(`Team color updated to ${newColor}`, 'success');
}

/**
 * Apply custom team colors to CSS variables
 * This ensures all UI elements use the correct colors from Firebase
 */
function applyTeamColors() {
    if (!gameState?.teams) return;

    const root = document.documentElement;

    gameState.teams.forEach(team => {
        if (team.color) {
            root.style.setProperty(`--team-${team.id}-color`, team.color);

            // Also set alpha version for backgrounds
            const hex = team.color.replace('#', '');
            const r = parseInt(hex.substring(0, 2), 16);
            const g = parseInt(hex.substring(2, 4), 16);
            const b = parseInt(hex.substring(4, 6), 16);
            root.style.setProperty(`--team-${team.id}-alpha`, `rgba(${r}, ${g}, ${b}, 1)`);
        }
    });
}

// =============================================================================
// SEATING ORDER
// =============================================================================

/**
 * Escape HTML to prevent XSS in rendered player names
 */
function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Names (case-insensitive, trimmed) that appear on more than one roster
 * slot across all teams in the currently loaded tournament. Used to decide
 * when a player needs a disambiguator in the roster UI — two different
 * users can share a display name (e.g. both named "Eve") while linked to
 * different teams, and without this the admin has no way to tell them
 * apart by name alone.
 */
function getDuplicateRosterNames(teams) {
    const seen = new Map();
    (teams || []).forEach(team => {
        (team.players || []).forEach(p => {
            const key = (p.name || '').trim().toLowerCase();
            if (!key) return;
            seen.set(key, (seen.get(key) || 0) + 1);
        });
    });
    const duplicates = new Set();
    seen.forEach((count, key) => { if (count > 1) duplicates.add(key); });
    return duplicates;
}

/**
 * Short, stable text to tell apart two roster players who share a display
 * name. Prefers email (most human-readable); falls back to a short uid
 * suffix for linked accounts; unlinked placeholders get no reliable
 * identity to show, so they're left unmarked.
 */
function getPlayerDisambiguator(player) {
    if (!player) return '';
    if (player.email) return player.email;
    if (player.uid) return `id ${player.uid.slice(-6)}`;
    return '';
}

/**
 * Get the current seating order, validated as a permutation of 1..10.
 * Falls back to default [1..10] if absent or invalid.
 */
function getSeatingOrder() {
    const order = gameState?.seatingOrder;
    if (!Array.isArray(order) || order.length !== 10) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

    const sorted = [...order].sort((a, b) => a - b);
    const isValid = sorted.every((val, idx) => val === idx + 1);
    if (!isValid) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

    return [...order];
}

/**
 * Build a lookup of logical player numbers to player info.
 * Iterates teams in the same order as getPlayerMapping() in the view page.
 */
function getAllPlayersInOrder() {
    const players = [];
    const teams = gameState?.teams || [];
    let playerNum = 1;

    for (const team of teams) {
        const teamPlayers = team.players || [];
        for (const player of teamPlayers) {
            if (playerNum <= 10) {
                players.push({
                    playerNum,
                    name: player.name || 'Player ' + playerNum,
                    teamId: team.id,
                    teamName: team.name || 'Team ' + team.id,
                    teamColor: team.color || '#666666'
                });
                playerNum++;
            }
        }
    }

    while (playerNum <= 10) {
        const teamIndex = Math.floor((playerNum - 1) / 2);
        const team = teams[teamIndex] || {};
        players.push({
            playerNum,
            name: 'Player ' + playerNum,
            teamId: team.id || teamIndex + 1,
            teamName: team.name || 'Team ' + (teamIndex + 1),
            teamColor: team.color || '#666666'
        });
        playerNum++;
    }

    return players;
}

/**
 * Open the seating order modal
 */
function openSeatingOrder() {
    if (!gameState?.teams) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    renderSeatingOrder();
    document.getElementById('seatingOrderModal').classList.add('active');
}

/**
 * Close the seating order modal
 */
function closeSeatingOrder() {
    const modal = document.getElementById('seatingOrderModal');
    if (modal) modal.classList.remove('active');
}

/**
 * Render the seating order modal contents
 */
function renderSeatingOrder() {
    const order = getSeatingOrder();
    const allPlayers = getAllPlayersInOrder();
    const playerLookup = {};
    for (const p of allPlayers) {
        playerLookup[p.playerNum] = p;
    }

    const leftWall = document.getElementById('seatingLeftWall');
    const rightWall = document.getElementById('seatingRightWall');

    let leftHtml = '';
    for (let seat = 1; seat <= 5; seat++) {
        const pNum = order[seat - 1];
        leftHtml += buildSeatItemHTML(seat, pNum, playerLookup[pNum]);
    }
    leftWall.innerHTML = leftHtml;

    let rightHtml = '';
    for (let seat = 6; seat <= 10; seat++) {
        const pNum = order[seat - 1];
        rightHtml += buildSeatItemHTML(seat, pNum, playerLookup[pNum]);
    }
    rightWall.innerHTML = rightHtml;

    setupSeatingDragDrop();
}

/**
 * Build HTML for a single seat item
 */
function buildSeatItemHTML(seatNum, playerNum, info) {
    const name = info ? escapeHtml(info.name) : 'Player ' + playerNum;
    const color = info ? info.teamColor : '#666666';

    return `<div class="seating-item" draggable="true" data-seat="${seatNum}" title="Drag to swap seats, or tap this and another seat">
        <span class="seating-drag-handle">&#9776;</span>
        <span class="seating-seat-num">${seatNum}</span>
        <span class="seating-team-dot" style="background: ${color}"></span>
        <span class="seating-player-name">${name}</span>
    </div>`;
}

/**
 * Set up drag-and-drop on all seating items (swap on drop, across both walls)
 * Uses an AbortController so all listeners are cleaned up on re-render.
 */
let _seatingDragAbort = null;

function setupSeatingDragDrop() {
    // Abort previous listeners before adding new ones
    if (_seatingDragAbort) _seatingDragAbort.abort();
    _seatingDragAbort = new AbortController();
    const signal = _seatingDragAbort.signal;

    const items = document.querySelectorAll('.seating-item');
    let draggedSeat = null;

    items.forEach(item => {
        item.addEventListener('dragstart', (e) => {
            draggedSeat = parseInt(item.dataset.seat);
            item.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
        }, { signal });

        item.addEventListener('dragend', () => {
            item.classList.remove('dragging');
            draggedSeat = null;
            items.forEach(el => el.classList.remove('drag-over'));
        }, { signal });

        item.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (parseInt(item.dataset.seat) !== draggedSeat) {
                item.classList.add('drag-over');
            }
        }, { signal });

        item.addEventListener('dragleave', () => {
            item.classList.remove('drag-over');
        }, { signal });

        item.addEventListener('drop', (e) => {
            e.preventDefault();
            item.classList.remove('drag-over');
            const targetSeat = parseInt(item.dataset.seat);
            if (draggedSeat !== null && draggedSeat !== targetSeat) {
                swapSeatingPositions(draggedSeat, targetSeat);
            }
        }, { signal });
    });

    // Tap-to-select path (mouse click OR touch tap), for devices where
    // native HTML5 drag-and-drop above never fires (iOS/iPadOS Safari).
    // Delegated on the shared wrapper so it works across both walls and
    // survives the per-render listener churn via the same abort signal.
    const seatingColumns = document.querySelector('.seating-columns');
    setupTapToSelect({
        container: seatingColumns,
        itemSelector: '.seating-item',
        getKey: (el) => parseInt(el.dataset.seat),
        onSelect: (sourceEl, targetEl) => {
            const sourceSeat = parseInt(sourceEl.dataset.seat);
            const targetSeat = parseInt(targetEl.dataset.seat);
            swapSeatingPositions(sourceSeat, targetSeat);
        },
        selectedClass: 'tap-armed',
        signal,
    });
}

/**
 * Swap two seats in the seating order and save
 */
async function swapSeatingPositions(seatA, seatB) {
    const order = getSeatingOrder();
    const temp = order[seatA - 1];
    order[seatA - 1] = order[seatB - 1];
    order[seatB - 1] = temp;

    gameState.seatingOrder = order;
    await saveGameState();
    renderSeatingOrder();
}

/**
 * Reset seating order to default [1..10]
 */
async function resetSeatingOrder() {
    gameState.seatingOrder = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    await saveGameState();
    renderSeatingOrder();
    showStatus('Seating order reset to default', 'success');
}

// =============================================================================
// GAME MANAGER
// =============================================================================

/**
 * Open the game manager modal
 */
function openGameManager() {
    if (!gameState.teams) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    renderGameManagerList();
    renderGameCatalog();
    document.getElementById('gameManagerModal').classList.add('active');
}

/**
 * Close the game manager modal
 */
function closeGameManager() {
    document.getElementById('gameManagerModal').classList.remove('active');
}

/**
 * Switch between catalog/custom tabs in the add game section
 */
function switchGameManagerTab(tab) {
    document.getElementById('gmTabCatalog').classList.toggle('active', tab === 'catalog');
    document.getElementById('gmTabCustom').classList.toggle('active', tab === 'custom');
    document.getElementById('gmCatalogTab').style.display = tab === 'catalog' ? '' : 'none';
    document.getElementById('gmCustomTab').style.display = tab === 'custom' ? '' : 'none';
}

/**
 * Count queued/ongoing matches for a given game
 */
function countMatchesForGame(gameId) {
    if (!gameState?.gameQueue) return 0;
    return gameState.gameQueue.filter(m =>
        (m.game === gameId || m.gameType === gameId) &&
        (m.status === 'pending' || m.status === 'queued' || m.status === 'ongoing')
    ).length;
}

/**
 * Render the list of current tournament games with enable/disable toggles
 */
function renderGameManagerList() {
    const container = document.getElementById('gmGamesList');
    const selectedGames = gameState?.selectedGames || [];

    if (selectedGames.length === 0) {
        container.innerHTML = '<p class="queue-empty">No games in this tournament</p>';
        return;
    }

    container.innerHTML = selectedGames.map(gameId => {
        const name = getGameDisplayName(gameId);
        const def = gameState?.gameDefinitions?.[gameId] || {};
        const configGame = (typeof GAMES_CONFIG !== 'undefined') ? GAMES_CONFIG.getGame(gameId) : null;
        const format = def.format || configGame?.format || '5v5';
        const icon = def.icon || configGame?.icon || '🎮';
        const image = def.image || configGame?.image || '';
        const resolvedImage = (typeof GAMES_CONFIG !== 'undefined' && image) ? GAMES_CONFIG.resolveImagePath(image) : image;
        const matchCount = countMatchesForGame(gameId);

        const imageHtml = image
            ? `<img src="${resolvedImage}" alt="${name}" class="gm-game-icon-img" onerror="this.style.display='none';this.nextElementSibling.style.display=''">`
            : '';
        const iconFallback = image
            ? `<span class="gm-game-icon-emoji" style="display:none">${icon}</span>`
            : `<span class="gm-game-icon-emoji">${icon}</span>`;

        return `
            <div class="gm-game-item">
                <div class="gm-game-icon">${imageHtml}${iconFallback}</div>
                <div class="gm-game-info">
                    <span class="gm-game-name">${name}</span>
                    <span class="gm-game-meta">${format}${matchCount > 0 ? ` · ${matchCount} queued` : ''}</span>
                </div>
                <button class="btn-small danger" onclick="removeGameFromTournament('${gameId}')" title="Remove from tournament">Remove</button>
            </div>
        `;
    }).join('');
}

/**
 * Render the catalog of available games that aren't already in the tournament
 */
function renderGameCatalog() {
    const container = document.getElementById('gmCatalogList');
    const selectedGames = gameState?.selectedGames || [];

    if (typeof GAMES_CONFIG === 'undefined') {
        container.innerHTML = '<p class="queue-empty">Games catalog not loaded</p>';
        return;
    }

    const allGames = GAMES_CONFIG.getAllGames();
    const available = allGames.filter(g => !selectedGames.includes(g.id));

    if (available.length === 0) {
        container.innerHTML = '<p class="queue-empty">All catalog games are already added</p>';
        return;
    }

    container.innerHTML = available.map(game => {
        const resolvedCatalogImage = game.image ? GAMES_CONFIG.resolveImagePath(game.image) : '';
        const imageHtml = game.image
            ? `<img src="${resolvedCatalogImage}" alt="${game.name}" class="gm-game-icon-img" onerror="this.style.display='none';this.nextElementSibling.style.display=''">`
            : '';
        const iconFallback = game.image
            ? `<span class="gm-game-icon-emoji" style="display:none">${game.icon || '🎮'}</span>`
            : `<span class="gm-game-icon-emoji">${game.icon || '🎮'}</span>`;

        return `
            <div class="gm-game-item gm-catalog-item">
                <div class="gm-game-icon">${imageHtml}${iconFallback}</div>
                <div class="gm-game-info">
                    <span class="gm-game-name">${game.name}</span>
                    <span class="gm-game-meta">${game.format}</span>
                </div>
                <button class="btn-small primary" onclick="addCatalogGameToTournament('${game.id}')">Add</button>
            </div>
        `;
    }).join('');
}

/**
 * Persist a selectedGames addition via arrayUnion + a dotted-path
 * gameDefinitions write in one targeted update, instead of a whole-object
 * saveGameState() -- see docs/superpowers/specs/2026-08-10-atomic-array-writes-design.md.
 * arrayUnion needs no local read, so there's nothing for a concurrent
 * snapshot to race against. Local gameState is still mutated by the
 * callers for immediate re-render; this is purely how the write persists.
 */
async function _persistSelectedGameAdd(gameId, gameDefEntry, triggerBtn) {
    const stopLoading = (typeof btnLoading === 'function' && triggerBtn) ? btnLoading(triggerBtn) : null;
    try {
        const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
        await tournamentRef.update({
            selectedGames: firebase.firestore.FieldValue.arrayUnion(gameId),
            [`gameDefinitions.${gameId}`]: gameDefEntry
        });
    } finally {
        if (stopLoading) stopLoading();
    }
}

/**
 * Add a game from GAMES_CONFIG catalog to the tournament
 */
async function addCatalogGameToTournament(gameId) {
    if (!gameState.teams) return;

    const game = GAMES_CONFIG.getGame(gameId);
    if (!game) {
        showStatus('Game not found in catalog', 'error');
        return;
    }

    // Check if already added
    if (gameState.selectedGames && gameState.selectedGames.includes(gameId)) {
        showStatus('Game is already in the tournament', 'warning');
        return;
    }

    // Add to selectedGames
    if (!gameState.selectedGames) gameState.selectedGames = [];
    gameState.selectedGames.push(gameId);

    // Add to gameDefinitions
    if (!gameState.gameDefinitions) gameState.gameDefinitions = {};
    const gameDefEntry = {
        name: game.name,
        shortName: game.shortName || game.name,
        format: game.format,
        icon: game.icon || '🎮',
        image: game.image || '',
        splitFormat: game.splitFormat || false,
        custom: false
    };
    gameState.gameDefinitions[gameId] = gameDefEntry;

    await _persistSelectedGameAdd(gameId, gameDefEntry);
    reinitializeMatchGenerator();
    updateDisplay();
    renderGameManagerList();
    renderGameCatalog();
    showStatus(`Added ${game.name} to tournament`, 'success');
}

/**
 * Add a custom game to the tournament
 */
async function addCustomGameToTournament(triggerBtn) {
    if (!gameState.teams) return;

    const id = document.getElementById('gmCustomId').value.trim().toLowerCase().replace(/[^a-z0-9\-]/g, '');
    const name = document.getElementById('gmCustomName').value.trim();
    const shortName = document.getElementById('gmCustomShortName').value.trim() || name;
    const format = document.getElementById('gmCustomFormat').value;
    const icon = document.getElementById('gmCustomIcon').value.trim() || '🎮';
    const image = document.getElementById('gmCustomImage').value.trim();

    if (!id) {
        showStatus('Game ID is required', 'error');
        return;
    }
    if (!name) {
        showStatus('Game name is required', 'error');
        return;
    }

    // Check for duplicate
    if (gameState.selectedGames && gameState.selectedGames.includes(id)) {
        showStatus('A game with this ID already exists in the tournament', 'warning');
        return;
    }

    // Add to selectedGames
    if (!gameState.selectedGames) gameState.selectedGames = [];
    gameState.selectedGames.push(id);

    // Add to gameDefinitions
    if (!gameState.gameDefinitions) gameState.gameDefinitions = {};
    const gameDefEntry = {
        name,
        shortName,
        format,
        icon,
        image,
        splitFormat: format === '3v3+2v2',
        custom: true
    };
    gameState.gameDefinitions[id] = gameDefEntry;

    await _persistSelectedGameAdd(id, gameDefEntry, triggerBtn);
    reinitializeMatchGenerator();
    updateDisplay();
    renderGameManagerList();
    renderGameCatalog();

    // Clear the form
    document.getElementById('gmCustomId').value = '';
    document.getElementById('gmCustomName').value = '';
    document.getElementById('gmCustomShortName').value = '';
    document.getElementById('gmCustomFormat').value = '5v5';
    document.getElementById('gmCustomIcon').value = '';
    document.getElementById('gmCustomImage').value = '';

    showStatus(`Added ${name} to tournament`, 'success');
}

/**
 * Remove a game from the tournament
 */
async function removeGameFromTournament(gameId) {
    if (!gameState || !gameState.selectedGames) return;

    const name = getGameDisplayName(gameId);
    const matchCount = countMatchesForGame(gameId);

    if (matchCount > 0) {
        if (!confirm(`"${name}" has ${matchCount} queued/ongoing match(es). Remove it anyway?`)) {
            return;
        }
    }

    // Remove from selectedGames
    gameState.selectedGames = gameState.selectedGames.filter(id => id !== gameId);

    // Keep gameDefinitions entry for historical matches display

    // arrayRemove needs no local read -- nothing for a concurrent snapshot
    // to race against. See docs/superpowers/specs/2026-08-10-atomic-array-writes-design.md.
    const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
    await tournamentRef.update({
        selectedGames: firebase.firestore.FieldValue.arrayRemove(gameId)
    });
    reinitializeMatchGenerator();
    updateDisplay();
    renderGameManagerList();
    renderGameCatalog();
    showStatus(`Removed ${name} from tournament`, 'success');
}

/**
 * Reinitialize the smart match generator after game list changes
 */
function reinitializeMatchGenerator() {
    if (smartMatchGenerator) {
        smartMatchGenerator.initializeGameRotation();
    }
}

// =============================================================================
// BOARD RENDERING
// =============================================================================

function renderBoard() {
    if (!boardRenderer || !boardModule) return;

    // Switch to the tournament's board (Legacy / Version 2) before drawing
    if (window.BoardLayouts.sync(boardModule, boardRenderer, gameState)) _prevBoardSignature = null;

    const boardSignature = window.RenderSignature.computeBoardSignature(gameState?.board, gameState?.rooms);
    if (boardSignature === _prevBoardSignature) return;
    _prevBoardSignature = boardSignature;

    // Render board with current state
    boardRenderer.render(gameState || {});

    // Add team colors and click handlers to hexes
    const hexes = document.querySelectorAll('.board-hex');
    hexes.forEach(hex => {
        const coord = hex.dataset.coord;

        // Remove old team classes
        hex.classList.remove('team-1', 'team-2', 'team-3', 'team-4', 'team-5');

        // Add team color if occupied
        if (gameState?.board && gameState.board[coord]) {
            const teamId = gameState.board[coord];
            hex.classList.add(`team-${teamId}`);
        }

        // Add click handler
        hex.onclick = () => handleHexClick(coord);
    });

    // render() above rebuilds every hex element from scratch, so any
    // classes applyChallengeHexPickHighlights() painted on are gone —
    // repaint them if the admin is mid-pick when a re-render happens.
    if (_challengeHexPickActive) {
        applyChallengeHexPickHighlights();
    }
    if (_spellHexPickActive) {
        applySpellHexPickHighlights();
    }
}

function handleHexClick(coord) {
    // While picking a hex for a spell Process/Active-Effects field,
    // intercept every hex click here before the challenge-hex-pick and
    // normal team-assignment picker branches below.
    if (_spellHexPickActive) {
        if (_spellHexPickEligibleCoords.includes(coord)) {
            completeSpellHexPick(coord);
        } else {
            showStatus('That hex is not a valid choice for this field', 'warning');
        }
        return;
    }

    // While picking the challenge's contested hex directly on the board,
    // intercept every hex click here instead of opening the normal
    // team-assignment picker below: only eligible heart hexes (the same
    // set listed in #challengeHexSelect) complete the pick.
    if (_challengeHexPickActive) {
        if (_challengeHexPickEligibleCoords.includes(coord)) {
            completeChallengeHexPick(coord);
        } else {
            showStatus('That hex is not one of the contested heart hexes', 'warning');
        }
        return;
    }

    selectedHexCoord = coord;

    const currentOwner = gameState?.board?.[coord];
    const modal = document.getElementById('teamPickerModal');
    const coordSpan = document.getElementById('pickerHexCoord');
    const optionsContainer = document.getElementById('teamPickerOptions');

    coordSpan.textContent = coord;

    // Check hex type to determine if room toggle is allowed
    const matches = coord.match(/q(-?\d+)r(-?\d+)/);
    let canBeRoom = true;
    let hexType = 'normal';
    if (matches) {
        const [, q, r] = matches;
        hexType = boardModule.getHexType(parseInt(q), parseInt(r));
        // Hearts cannot be rooms
        if (hexType === 'mountain-heart' || hexType === 'side-heart') {
            canBeRoom = false;
        }
    }

    // Check if hex is currently a room
    const isRoom = (gameState?.rooms && gameState.rooms.includes(coord)) ||
                   (boardModule.roomHexes && boardModule.roomHexes.includes(coord));

    // Build team options
    let optionsHtml = '';

    // Room toggle option (if allowed)
    if (canBeRoom) {
        optionsHtml += `
            <button class="team-picker-btn ${isRoom ? 'room-active' : ''}"
                    onclick="toggleRoomHex('${coord}')"
                    style="border-left: 4px solid #8b5cf6;">
                ${isRoom ? ICON_SVGS.doorOpen + ' Remove Room' : ICON_SVGS.doorOpen + ' Mark as Room'}
            </button>
        `;
    } else {
        optionsHtml += `
            <div class="team-picker-hint" style="padding: 8px; color: var(--text-tertiary); font-size: 0.8rem;">
                ${hexType === 'mountain-heart' ? ICON_SVGS.heart + ICON_SVGS.heart + ' Mountain Heart' :
                  hexType === 'side-heart' ? ICON_SVGS.heart + ' Side Heart' :
                  ICON_SVGS.star + ' Starting Location'} - Cannot be a room
            </div>
        `;
    }

    // Divider
    optionsHtml += '<div style="border-top: 1px solid var(--border-color); margin: 8px 0;"></div>';

    // Clear options: the reason is recorded on the plate_removed entry
    optionsHtml += `
        <div class="team-picker-hint">Clear hex (no owner), because of a</div>
        <div class="team-picker-clear-row">
            <button class="team-picker-btn clear-btn" onclick="assignTeamToHex('${coord}', null, 'correction')">Correction</button>
            <button class="team-picker-btn clear-btn" onclick="assignTeamToHex('${coord}', null, 'spell')">Spell</button>
            <button class="team-picker-btn clear-btn" onclick="assignTeamToHex('${coord}', null, 'challenge')">Challenge</button>
        </div>
    `;

    // Team options
    if (gameState?.teams) {
        gameState.teams.forEach(team => {
            const isCurrentOwner = currentOwner === team.id;
            const teamColor = team.color || getTeamColor(team.id);
            optionsHtml += `
                <button class="team-picker-btn"
                        onclick="assignTeamToHex('${coord}', ${team.id})"
                        style="border-left: 4px solid ${teamColor}; ${isCurrentOwner ? 'background: var(--bg-elevated);' : ''}">
                    ${team.name || 'Team ' + team.id}
                    ${isCurrentOwner ? ' (current)' : ''}
                </button>
            `;
        });
    }

    optionsContainer.innerHTML = optionsHtml;
    modal.classList.add('active');
}

async function assignTeamToHex(coord, teamId, cause = 'correction') {
    gameState.board = gameState.board || {};

    if (teamId === null) {
        // Remove from local state
        const oldTeamId = gameState.board[coord];
        delete gameState.board[coord];

        // Also remove from heart hex control if applicable
        if (gameState.heartHexControl && gameState.heartHexControl[coord]) {
            delete gameState.heartHexControl[coord];
        }

        // For Firebase, we need to explicitly delete the field using FieldValue.delete()
        // Regular merge won't remove fields
        closeTeamPicker();
        try {
            const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
            const deleteUpdate = {
                [`board.${coord}`]: firebase.firestore.FieldValue.delete()
            };
            // Also delete from heartHexControl if it existed
            if (gameState.heartHexControl !== undefined) {
                deleteUpdate[`heartHexControl.${coord}`] = firebase.firestore.FieldValue.delete();
            }
            await tournamentRef.update(deleteUpdate);

            // Delete the most recent tile_capture event for this hex (likely a mistake)
            deleteLastTileCaptureEvent(coord);

            window.logAction?.('plate_removed', 'board', {
                hexCoord: coord, teamId: oldTeamId, cause
            }, { board: { [coord]: oldTeamId } });

            showStatus(`Cleared hex ${coord}`, 'success');
        } catch (error) {
            console.error('Error clearing hex:', error);
            showStatus('Error clearing hex', 'error');
        }
        renderBoard();
        return;
    }

    // Reject coordinates that aren't on this tournament's board
    if (!boardModule.isValidCoord(coord)) {
        showStatus(`${coord} is not on this tournament's board`, 'error');
        return;
    }

    // Assign team to hex
    const oldOccupier = gameState.board[coord] || null;
    gameState.board[coord] = teamId;

    // Check if this is a heart hex
    const matches = coord.match(/q(-?\d+)r(-?\d+)/);
    let isHeartHex = false;
    if (matches) {
        const [, q, r] = matches;
        const hexType = boardModule.getHexType(parseInt(q), parseInt(r));

        if (hexType === 'side-heart' || hexType === 'mountain-heart') {
            gameState.heartHexControl = gameState.heartHexControl || {};
            gameState.heartHexControl[coord] = teamId;
            isHeartHex = true;
        }

        // Heart-hex dispute eligibility trigger (rulebook: placing your own
        // plate adjacent to a heart hex already controlled by ANOTHER team
        // creates the OPPORTUNITY to dispute it -- doesn't force immediate
        // action). Mark it in gameState.heartHexChallengeEligibility, a
        // persisted per-hex/per-team flag that, once set, never expires --
        // see team-controls.js's _getEligibleChallengeHexes() for the read
        // side of this.
        markAdjacentHeartHexesEligible(parseInt(q), parseInt(r), teamId);
    }

    closeTeamPicker();
    await saveGameState();

    // Log tile capture event
    const team = gameState.teams?.find(t => t.id === teamId);
    logEvent('tile_capture', {
        teamName: team?.name || `Team ${teamId}`,
        teamId: teamId,
        teamColor: team?.color || getTeamColor(teamId),
        hexCoord: coord,
        isHeart: isHeartHex
    });
    window.logAction?.('plate_placed', 'board', {
        teamId, teamName: team?.name || `Team ${teamId}`, hexCoord: coord, isHeart: isHeartHex
    }, oldOccupier ? { board: { [coord]: oldOccupier } } : null);

    // Room hex spell draw (SpellEngine integration) — mirrors
    // board-manager.js's BoardManager._onRoomHexPlacement, which only
    // fires on god.html today. admin.html is the primary live-play
    // surface, so it needs the same hook (see spec's role-split section).
    const isRoomHex = (gameState.rooms || []).includes(coord);
    if (isRoomHex && teamId !== null && window.spellEngine) {
        const drawn = window.spellEngine.drawSpell(teamId);
        if (drawn.length > 0) {
            const names = drawn.map(id => {
                const def = window.spellEngine.getSpellDef(id);
                return def?.nameEn || def?.name || id;
            }).join(', ');
            showStatus(`Team drew spell: ${names}`, 'success');
            await saveGameState();
        }
    }

    // Deliberately does NOT auto-clear a pending hex win here anymore.
    // Assigning a hex is a general board action (spells, admin rulings,
    // ordinary play) that happens for all kinds of reasons unrelated to a
    // team's earned match-win credit — it used to consume that credit
    // unconditionally on ANY assignment, so a team could lose their earned
    // placement just because the admin placed some other hex for them for
    // an unrelated reason. Credit consumption is now an explicit, separate
    // action: see clearPendingHexWin(), called only from the "This Is
    // Their Earned Placement — Assign" path in the hex team-picker popup
    // (admin-improved-adapter.js's _augmentTeamPicker).

    renderBoard();
}

/**
 * Trigger heart-hex dispute eligibility for `teamId` against any heart hex
 * adjacent to the plate it just placed at (q, r) that's currently controlled
 * by a DIFFERENT team. Uses boardModule.getHexNeighbors() -- the same axial
 * neighbor math used everywhere else (canPlaceAt, spell-engine's
 * destroy_adjacent) -- rather than reimplementing hex adjacency here.
 *
 * Persists into gameState.heartHexChallengeEligibility[heartCoord][teamId] = true.
 * Additive-only: once set, this flag is never cleared by this function, so
 * eligibility to dispute a given heart hex persists indefinitely for the
 * team that triggered it, even across later ownership changes of that hex --
 * per the rulebook, the placement only creates the OPPORTUNITY to dispute,
 * which the team can act on whenever it likes in a later "challenges" phase.
 */
function markAdjacentHeartHexesEligible(q, r, teamId) {
    if (!boardModule?.getHexNeighbors || !gameState) return;

    const neighbors = boardModule.getHexNeighbors(q, r);
    neighbors.forEach(neighborCoord => {
        const nm = neighborCoord.match(/q(-?\d+)r(-?\d+)/);
        if (!nm) return;
        const [, nq, nr] = nm;
        const neighborType = boardModule.getHexType(parseInt(nq), parseInt(nr));
        if (neighborType !== 'side-heart' && neighborType !== 'mountain-heart') return;

        const ownerId = gameState.heartHexControl?.[neighborCoord];
        if (ownerId == null || String(ownerId) === String(teamId)) return;

        gameState.heartHexChallengeEligibility = gameState.heartHexChallengeEligibility || {};
        gameState.heartHexChallengeEligibility[neighborCoord] =
            gameState.heartHexChallengeEligibility[neighborCoord] || {};
        gameState.heartHexChallengeEligibility[neighborCoord][teamId] = true;
    });
}

function closeTeamPicker() {
    document.getElementById('teamPickerModal').classList.remove('active');
    selectedHexCoord = null;
}

/**
 * Toggle a hex as a room
 * Rooms are stored in gameState.rooms array and synced to Firebase
 */
async function toggleRoomHex(coord) {
    // Initialize rooms array if not exists
    gameState.rooms = gameState.rooms || [];

    const roomIndex = gameState.rooms.indexOf(coord);

    // arrayUnion/arrayRemove need no local read of the server value --
    // nothing for a concurrent snapshot to race against. Local gameState
    // is still mutated below for the immediate boardModule/render update;
    // this is purely how the write persists. See
    // docs/superpowers/specs/2026-08-10-atomic-array-writes-design.md.
    const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);

    if (roomIndex >= 0) {
        // Remove from rooms
        gameState.rooms.splice(roomIndex, 1);
        await tournamentRef.update({ rooms: firebase.firestore.FieldValue.arrayRemove(coord) });
        showStatus(`Removed room: ${coord}`, 'info');
    } else {
        // Add to rooms
        gameState.rooms.push(coord);
        await tournamentRef.update({ rooms: firebase.firestore.FieldValue.arrayUnion(coord) });
        showStatus(`Added room: ${coord}`, 'success');
    }

    // Update boardModule
    boardModule.setRoomHexes(gameState.rooms);

    closeTeamPicker();
    renderBoard();
}

// =============================================================================
// DEFAULT ROOMS - SAVE/LOAD
// =============================================================================

async function saveDefaultRooms() {
    const rooms = gameState.rooms || [];
    try {
        // The default-rooms doc is ONE doc shared across every tournament of this board version -
        // confirm before silently clobbering whatever another tournament
        // (possibly a throwaway/test one) last saved there.
        const existing = await loadDefaultRoomsMeta(window.firebaseDB, boardModule.layout.defaultRoomsDocId);
        const tournamentLabel = currentTournamentId || 'tuntematon turnaus';
        const authIdentity = firebase.auth().currentUser?.email || firebase.auth().currentUser?.uid;
        const savedBy = authIdentity ? `${authIdentity} (${tournamentLabel})` : `admin.html (${tournamentLabel})`;
        if (existing) {
            const savedAt = existing.updatedAt ? new Date(existing.updatedAt).toLocaleString() : 'unknown time';
            const savedByPrev = existing.updatedBy || 'unknown';
            const confirmed = confirm(
                `The shared default room layout for the ${boardModule.layout.name} board (used by ALL tournaments of this board) currently has ${existing.rooms.length} rooms, ` +
                `last saved by "${savedByPrev}" (${savedAt}).\n\n` +
                `This will PERMANENTLY overwrite it with the current layout (${rooms.length} rooms, saved by "${savedBy}").\n\n` +
                `Continue?`
            );
            if (!confirmed) return;
        }
        await saveDefaultRoomsDoc(window.firebaseDB, rooms, savedBy, boardModule.layout.defaultRoomsDocId);
        showStatus(`Saved ${rooms.length} default rooms`, 'success');
    } catch (error) {
        console.error('Error saving default rooms:', error);
        showStatus('Error saving default rooms', 'error');
    }
}

async function loadDefaultRooms() {
    try {
        const rooms = await loadDefaultRoomsDoc(window.firebaseDB, boardModule.layout.defaultRoomsDocId);
        if (!rooms) {
            showStatus('No default rooms found', 'error');
            return;
        }
        gameState.rooms = rooms;
        boardModule.setRoomHexes(gameState.rooms);
        await saveGameState();
        renderBoard();
        showStatus(`Loaded ${rooms.length} default rooms`, 'success');
    } catch (error) {
        console.error('Error loading default rooms:', error);
        showStatus('Error loading default rooms', 'error');
    }
}

// =============================================================================
// MATCH CREATION - DRAG & DROP
// =============================================================================

function dragTeam(event, teamId) {
    event.stopPropagation();
    event.dataTransfer.setData('application/json', JSON.stringify({
        type: 'team',
        teamId: teamId
    }));
    event.target.classList.add('dragging');
}

function dragPlayer(event, teamId, playerIndex) {
    event.stopPropagation();
    const team = gameState?.teams?.find(t => t.id === teamId);
    if (!team || !team.players || !team.players[playerIndex]) return;

    const player = team.players[playerIndex];
    event.dataTransfer.setData('application/json', JSON.stringify({
        type: 'player',
        teamId: teamId,
        playerIndex: playerIndex,
        player: {
            id: player.id || player.uid,
            name: player.name,
            originalTeamId: teamId,
            originalTeamName: team.name,
            originalTeamColor: team.color || getTeamColor(teamId)
        }
    }));
    event.target.classList.add('dragging');
}

function dragEnd(event) {
    event.target.classList.remove('dragging');
}

function allowDrop(event) {
    event.preventDefault();
    event.currentTarget.classList.add('drag-over');
}

function dragLeave(event) {
    event.currentTarget.classList.remove('drag-over');
}

function dropToSide(event, sideIndex) {
    event.preventDefault();
    event.currentTarget.classList.remove('drag-over');

    try {
        const data = JSON.parse(event.dataTransfer.getData('application/json'));

        if (data.type === 'team') {
            assignTeamToSide(data.teamId, sideIndex);
        } else if (data.type === 'player') {
            assignPlayerToSide(data.player, sideIndex);
        }
    } catch (error) {
        console.error('Drop error:', error);
    }
}

/**
 * Add an entire team's players to a match side. Shared by the native
 * drag-and-drop drop handler (dropToSide) and the tap-to-select path
 * (setupMatchAssignmentTapToSelect) -- both interaction methods perform
 * the exact same assignment.
 * @param {number|string} teamId
 * @param {number} sideIndex
 */
function assignTeamToSide(teamId, sideIndex) {
    const team = gameState?.teams?.find(t => t.id === teamId);
    if (!team) return;

    // Check if team is already on this side
    const alreadyOnThisSide = manualGameSetup.sides[sideIndex].some(p => p.originalTeamId === team.id);
    if (alreadyOnThisSide) {
        showStatus('Team already on this side', 'warning');
        return;
    }

    // Add all players from the team
    const players = (team.players || []).map(p => ({
        id: p.id || p.uid,
        name: p.name,
        originalTeamId: team.id,
        originalTeamName: team.name,
        originalTeamColor: team.color || getTeamColor(team.id)
    }));

    manualGameSetup.sides[sideIndex].push(...players);
    renderMatchCreationZones();
}

/**
 * Add a single player to a match side, removing them from any other side
 * first. Shared by the native drag-and-drop drop handler (dropToSide) and
 * the tap-to-select path (setupMatchAssignmentTapToSelect).
 * @param {Object} player
 * @param {number} sideIndex
 */
function assignPlayerToSide(player, sideIndex) {
    if (!player) return;

    // Check if player is already on this side
    const alreadyOnSide = manualGameSetup.sides[sideIndex].some(
        p => p.name === player.name && p.originalTeamId === player.originalTeamId
    );

    if (alreadyOnSide) {
        showStatus('Player already on this side', 'warning');
        return;
    }

    // Remove player from any other side
    manualGameSetup.sides.forEach((side, idx) => {
        if (idx !== sideIndex) {
            const existingIndex = side.findIndex(
                p => p.name === player.name && p.originalTeamId === player.originalTeamId
            );
            if (existingIndex !== -1) {
                side.splice(existingIndex, 1);
            }
        }
    });

    manualGameSetup.sides[sideIndex].push(player);
    renderMatchCreationZones();
}

/**
 * Tap-to-select path for match-side assignment (mouse click OR touch tap),
 * for devices where native HTML5 drag-and-drop above never fires (iOS/
 * iPadOS Safari). Sits alongside the existing drag-and-drop, not instead of
 * it -- tap a team header or player item to arm it, then tap a side's
 * drop-zone to complete the same assignment dropToSide would perform.
 *
 * Delegated on `#matchDialog` (the match pop-up), the stable ancestor of both
 * its team/player picker and the sides container (#sidesContainer). Both are
 * rebuilt via innerHTML on every render, but the delegated listener lives on
 * their unchanging parent, so -- unlike setupSeatingDragDrop(), which has to
 * re-run after every render of a modal that's opened fresh each time -- this
 * only needs to be set up once, at page init.
 *
 * Either tap order works, the way native drag-and-drop's "drag FROM a
 * source TO a target" doesn't actually care which element the interaction
 * conceptually starts from -- only that one end is a team/player and the
 * other is a side. isValidTarget below judges the (armed, tapped) pair by
 * TYPE, not by which one happened to be armed first, so tapping a drop-zone
 * first is a legitimate arm (it's the other tap, the team/player, that
 * completes it) rather than a dead end.
 */
let _matchAssignTapAbort = null;

function setupMatchAssignmentTapToSelect() {
    const container = document.getElementById('matchDialog') || document.getElementById('adminShell');
    if (!container) return;

    if (_matchAssignTapAbort) _matchAssignTapAbort.abort();
    _matchAssignTapAbort = new AbortController();
    const signal = _matchAssignTapAbort.signal;

    setupTapToSelect({
        container,
        itemSelector: '.team-header, .player-item, .drop-zone',
        getKey: (el) => {
            if (el.classList.contains('drop-zone')) return `side:${el.dataset.sideIndex}`;
            if (el.classList.contains('player-item')) return `player:${el.dataset.teamId}:${el.dataset.playerIndex}`;
            return `team:${el.dataset.teamId}`;
        },
        isValidTarget: (targetEl, sourceEl) => {
            // A valid pair is one team/player + one drop-zone, in EITHER
            // order -- judge both taps by type, not by which one happened to
            // be armed first, so tapping a drop-zone first is a real arm
            // (waiting for a team/player) rather than a guaranteed dead end.
            const isUnit = (el) => el.classList.contains('team-header') || el.classList.contains('player-item');
            const isDropZone = (el) => el.classList.contains('drop-zone');
            return (isUnit(sourceEl) && isDropZone(targetEl)) || (isDropZone(sourceEl) && isUnit(targetEl));
        },
        // No onInvalidTarget here: since isValidTarget only ever rejects a
        // same-type pair (two units or two drop-zones), every rejection is a
        // legitimate re-arm ("I meant to pick this one instead"), not a
        // mistaken tap -- there's no genuinely confusing case left to warn
        // about once either-order is supported, so a toast here would fire
        // on ordinary "changed my mind" selection changes.
        onSelect: (sourceEl, targetEl) => {
            // Either tap could have been the drop-zone or the team/player --
            // figure out which is which rather than assuming sourceEl is
            // always the unit (see isValidTarget above).
            const zoneEl = sourceEl.classList.contains('drop-zone') ? sourceEl : targetEl;
            const unitEl = zoneEl === sourceEl ? targetEl : sourceEl;
            const sideIndex = parseInt(zoneEl.dataset.sideIndex, 10);
            if (unitEl.classList.contains('team-header')) {
                const teamId = parseInt(unitEl.dataset.teamId, 10);
                assignTeamToSide(teamId, sideIndex);
            } else if (unitEl.classList.contains('player-item')) {
                const teamId = parseInt(unitEl.dataset.teamId, 10);
                const playerIndex = parseInt(unitEl.dataset.playerIndex, 10);
                const team = gameState?.teams?.find(t => t.id === teamId);
                const player = team?.players?.[playerIndex];
                if (!player) return;
                assignPlayerToSide({
                    id: player.id || player.uid,
                    name: player.name,
                    originalTeamId: teamId,
                    originalTeamName: team.name,
                    originalTeamColor: team.color || getTeamColor(teamId)
                }, sideIndex);
            }
        },
        selectedClass: 'tap-armed',
        signal,
    });
}

function renderMatchCreationZones() {
    const container = document.getElementById('sidesContainer');
    if (!container) return;

    // Build HTML for each side
    const sidesHtml = manualGameSetup.sides.map((side, idx) => {
        const label = SIDE_LABELS[idx] || (idx + 1);
        const hasPlayers = side.length > 0;

        const playersHtml = side.map((p, playerIdx) => `
            <div class="dropped-player" style="--team-color: ${p.originalTeamColor || 'var(--text-secondary)'}">
                <span>${escapeHtml(p.name)} (${escapeHtml(p.originalTeamName || 'Unknown')})</span>
                <button class="remove-btn" onclick="removeFromSide(${idx}, ${playerIdx}, event)">x</button>
            </div>
        `).join('');

        return `
            <div class="drop-zone ${hasPlayers ? 'has-players' : ''}" id="side${idx}Zone"
                 data-side-index="${idx}"
                 ondrop="dropToSide(event, ${idx})"
                 ondragover="allowDrop(event)"
                 ondragleave="dragLeave(event)"
                 title="Drop a team/player, or tap this and a team/player (either one first)">
                <span class="placeholder">Drop or Tap Team/Player ${label}</span>
                <div class="side-players">${playersHtml}</div>
            </div>
            ${idx < manualGameSetup.sides.length - 1 ? '<div class="vs-divider">VS</div>' : ''}
        `;
    }).join('');

    container.innerHTML = sidesHtml;

    // Update auto-calculated format display
    updateAutoFormat();
}

/**
 * Calculate and display the match format based on dropped players
 */
function updateAutoFormat() {
    const formatDisplay = document.getElementById('autoFormat');
    if (!formatDisplay) return;
    const counts = manualGameSetup.sides.map(s => s.length);
    const allEmpty = counts.every(c => c === 0);
    const allEqual = counts.every(c => c === counts[0]);

    if (allEmpty) {
        formatDisplay.textContent = '--';
        formatDisplay.style.color = 'var(--text-tertiary)';
    } else if (!allEqual) {
        // Uneven teams - show warning
        formatDisplay.textContent = counts.join('v');
        formatDisplay.style.color = 'var(--accent-warning, #f7ba32)';
    } else {
        formatDisplay.textContent = counts.join('v');
        formatDisplay.style.color = 'var(--accent-primary)';
    }
}

/**
 * Get the calculated play type format
 */
function getCalculatedPlayType() {
    return manualGameSetup.sides.map(s => s.length).join('v');
}

function removeFromSide(sideIndex, playerIndex, event) {
    // Stop the click from bubbling up to the tap-to-select delegated
    // listener on #matchDialog, which would otherwise treat it as a tap
    // on the enclosing .drop-zone and arm it as a (nonsensical) source.
    event?.stopPropagation();
    manualGameSetup.sides[sideIndex].splice(playerIndex, 1);
    renderMatchCreationZones();
}

function clearMatchSetup() {
    manualGameSetup = { sides: [[], []] }; // Reset to 2 empty sides
    renderMatchCreationZones();
}

/**
 * Add another side to the match (for 2v2v2, etc.)
 */
function addMatchSide() {
    if (manualGameSetup.sides.length >= SIDE_LABELS.length) {
        showStatus(`Maximum ${SIDE_LABELS.length} sides allowed`, 'warning');
        return;
    }
    manualGameSetup.sides.push([]);
    renderMatchCreationZones();
}

/**
 * Remove the last side from match creation
 */
function removeMatchSide() {
    if (manualGameSetup.sides.length <= 2) {
        showStatus('Minimum 2 sides required', 'warning');
        return;
    }
    manualGameSetup.sides.pop();
    renderMatchCreationZones();
}

/** The one team with players on both sides of a 2-sided match, else null. */
function deriveSplitTeamIdFromSides(sides) {
    if (!sides || sides.length !== 2) return null;
    const teamsA = new Set(sides[0].map(p => String(p.originalTeamId)));
    const both = [...new Set(sides[1].map(p => String(p.originalTeamId)))].filter(id => teamsA.has(id) && id !== 'undefined');
    if (both.length !== 1) return null;
    const team = gameState?.teams?.find(t => String(t.id) === both[0]);
    return team ? team.id : null;
}

async function addMatchToQueue(triggerBtn) {
    // Check all sides have at least one player
    const emptySides = manualGameSetup.sides.filter(s => s.length === 0);
    if (emptySides.length > 0) {
        showStatus('All sides need at least one player', 'warning');
        return;
    }

    const playType = getCalculatedPlayType();

    // Build teams array from sides - store player IDs for normalized structure
    const teams = manualGameSetup.sides.map((side, idx) => ({
        id: `TEAM_${SIDE_LABELS[idx]}`,
        playerIds: side.map(p => p.id).filter(Boolean)
    }));

    // Get next match number (persistent, doesn't change with reordering)
    const matchNumber = getNextMatchNumber();

    const queueEntry = {
        id: Date.now(),
        matchNumber: matchNumber,
        game: document.getElementById('gameType').value,
        playType: playType,
        teams: teams,
        status: 'pending',
        createdAt: new Date().toISOString()
    };

    // A two-sided match with exactly one team on both sides splits that
    // team. Record it like auto-generated matches do, so the team's Split
    // count (incremented on result) and the generator see it.
    const splitTeamId = deriveSplitTeamIdFromSides(manualGameSetup.sides);
    if (splitTeamId !== null) {
        queueEntry.splitTeamId = splitTeamId;
        queueEntry.splitTeamName = gameState.teams?.find(t => String(t.id) === String(splitTeamId))?.name || null;
    }

    gameState.gameQueue = gameState.gameQueue || [];
    assignDiscordAndLobby([queueEntry]);
    gameState.gameQueue.push(queueEntry);

    await saveGameState(triggerBtn);
    clearMatchSetup();
    showStatus(`Match #${matchNumber} (${playType}) added to queue!`, 'success');
}

// =============================================================================
// BREAK QUEUE ENTRIES
// =============================================================================

const BREAK_TYPES = {
    piss:      { label: 'Piss Break',      emoji: iconSvg('toilet', '#9ca3af') },
    cigarette: { label: 'Cigarette Break',  emoji: iconSvg('cigarette', '#fef9c3') },
    food:      { label: 'Food Break',       emoji: iconSvg('pizza', '#f97316') },
    sleep:     { label: 'Sleep',            emoji: iconSvg('moon', '#818cf8') }
};

async function addBreakToQueue(breakType) {
    const def = BREAK_TYPES[breakType];
    if (!def) return;

    const breakEntry = {
        id: Date.now(),
        isBreak: true,
        breakType: breakType,
        breakLabel: def.label,
        breakEmoji: def.emoji,
        status: 'pending',
        teams: [],
        createdAt: new Date().toISOString()
    };

    gameState.gameQueue = gameState.gameQueue || [];

    // Insert as next up: right after ongoing matches, before all pending
    const queue = gameState.gameQueue;
    const firstPendingIndex = queue.findIndex(g =>
        g.status === 'pending' || g.status === undefined || g.status === 'queued'
    );
    if (firstPendingIndex === -1) {
        queue.push(breakEntry);
    } else {
        queue.splice(firstPendingIndex, 0, breakEntry);
    }

    await saveGameState();
    showStatus(`${def.label} added — playing next`, 'success');
}

async function completeBreak(breakId) {
    if (_asyncBusy) return;
    _asyncBusy = true;
    try {
        const breakEntry = (gameState?.gameQueue || []).find(g => g.id === breakId && g.isBreak);
        if (!breakEntry) {
            showStatus('Break not found', 'error');
            return;
        }

        breakEntry.status = 'completed';
        breakEntry.completedAt = new Date().toISOString();

        await saveGameState();

        logEvent('break_completed', {
            breakType: breakEntry.breakType,
            breakLabel: breakEntry.breakLabel,
            message: `${breakEntry.breakEmoji || ''} ${breakEntry.breakLabel} completed`
        });
        window.logAction?.('break_completed', 'admin', {
            breakId, breakType: breakEntry.breakType, breakLabel: breakEntry.breakLabel
        });

        showStatus(`${breakEntry.breakLabel} completed!`, 'success');
        closeResultConfirm();
    } finally { _asyncBusy = false; }
}

/**
 * Open the challenge setup modal to select disputing teams
 * Called when clicking the "Challenge" button
 * Supports up to 2 disputes per side (4 teams total)
 */
function addChallengeToQueue() {
    // Check all sides have at least one player
    const emptySides = manualGameSetup.sides.filter(s => s.length === 0);
    if (emptySides.length > 0) {
        showStatus('All sides need at least one player', 'warning');
        return;
    }

    if (!gameState?.teams || gameState.teams.length < 2) {
        showStatus('Need at least 2 teams for a challenge', 'warning');
        return;
    }

    // Build team options with color indicators (required fields)
    const teamOptionsRequired = gameState.teams.map(team => {
        const color = team.color || getTeamColor(team.id) || '#666';
        const name = team.name || 'Team ' + team.id;
        return `<option value="${team.id}" data-color="${color}">● ${name}</option>`;
    }).join('');

    // Optional fields have "None" option
    const teamOptionsOptional = `<option value="" data-color="">— None —</option>` + teamOptionsRequired;

    // Populate all dropdowns
    document.getElementById('challengeSideA1').innerHTML = teamOptionsRequired;
    document.getElementById('challengeSideA2').innerHTML = teamOptionsOptional;
    document.getElementById('challengeSideB1').innerHTML = teamOptionsRequired;
    document.getElementById('challengeSideB2').innerHTML = teamOptionsOptional;

    // Default: select different teams for Side A and Side B primary disputes
    if (gameState.teams.length >= 2) {
        document.getElementById('challengeSideA1').value = gameState.teams[0].id;
        document.getElementById('challengeSideB1').value = gameState.teams[1].id;
    }

    // Apply color styling to all dropdowns (use onchange to avoid listener accumulation)
    ['challengeSideA1', 'challengeSideA2', 'challengeSideB1', 'challengeSideB2'].forEach(id => {
        const select = document.getElementById(id);
        select.onchange = () => {
            updateChallengeSelectColor(id);
            updateChallengeHexPicker();
        };
        updateChallengeSelectColor(id);
    });

    updateChallengeHexPicker();
    document.getElementById('challengeSetupModal').classList.add('active');
}

/**
 * Populate the contested hex picker with heart hexes controlled by the selected teams
 */
function updateChallengeHexPicker() {
    const hexField = document.getElementById('challengeHexField');
    const hexSelect = document.getElementById('challengeHexSelect');
    if (!hexField || !hexSelect) return;

    // Gather all selected team IDs from both sides
    const teamIds = ['challengeSideA1', 'challengeSideA2', 'challengeSideB1', 'challengeSideB2']
        .map(id => document.getElementById(id)?.value)
        .filter(Boolean)
        .map(v => parseInt(v) || v);

    // Find heart hexes controlled by any of these teams
    const heartHexes = [];
    Object.entries(gameState.heartHexControl || {}).forEach(([coord, ownerId]) => {
        if (teamIds.some(tid => String(tid) === String(ownerId))) {
            const team = gameState.teams?.find(t => String(t.id) === String(ownerId));
            const teamName = team?.name || `Team ${ownerId}`;
            const hexType = boardModule?.getHexType
                ? (() => {
                    const m = coord.match(/q(-?\d+)r(-?\d+)/);
                    return m ? boardModule.getHexType(parseInt(m[1]), parseInt(m[2])) : '';
                })()
                : '';
            const typeLabel = hexType === 'mountain-heart' ? 'Mountain Heart' : hexType === 'side-heart' ? 'Side Heart' : 'Heart';
            heartHexes.push({ coord, ownerId, teamName, typeLabel });
        }
    });

    if (heartHexes.length === 0) {
        hexField.style.display = 'none';
        hexSelect.innerHTML = '<option value="">— No specific hex —</option>';
        return;
    }

    hexField.style.display = '';
    hexSelect.innerHTML = '<option value="">— No specific hex —</option>' +
        heartHexes.map(h =>
            `<option value="${h.coord}">${h.typeLabel} (${h.coord}) — ${h.teamName}</option>`
        ).join('');
}

// =============================================================================
// CHALLENGE HEX "PICK ON BOARD" MODE
// =============================================================================
// Lets the admin click a heart hex directly on the live board instead of
// reading coord strings out of the #challengeHexSelect dropdown built by
// updateChallengeHexPicker() above. This writes into that SAME <select>,
// so confirmChallengeSetup()'s read of challengeHexSelect.value (further
// below) needs no changes, and the text-dropdown flow keeps working
// unchanged for anyone who never uses picking mode.

let _challengeHexPickActive = false;
let _challengeHexPickEligibleCoords = [];

/**
 * Enter pick-on-board mode: hide the challenge modal so the live board
 * underneath becomes visible/clickable, then highlight every heart hex
 * that's a valid contested-hex choice (the same coords already listed as
 * <option>s in #challengeHexSelect).
 */
function startChallengeHexPickMode() {
    const hexSelect = document.getElementById('challengeHexSelect');
    if (!hexSelect || _challengeHexPickActive) return;

    _challengeHexPickEligibleCoords = Array.from(hexSelect.options)
        .map(o => o.value)
        .filter(Boolean);

    if (_challengeHexPickEligibleCoords.length === 0) {
        showStatus('No contested heart hexes available to pick', 'warning');
        return;
    }

    _challengeHexPickActive = true;
    document.getElementById('challengeSetupModal')?.classList.remove('active');
    document.body.classList.add('challenge-hex-picking');

    applyChallengeHexPickHighlights();
    document.addEventListener('keydown', _challengeHexPickKeyHandler);
}

function _challengeHexPickKeyHandler(e) {
    if (e.key === 'Escape') cancelChallengeHexPickMode();
}

/**
 * Paint candidate/picked classes onto the live #hexBoard hexes for every
 * eligible coord. Called when picking mode starts, and again from
 * renderBoard() after every re-render while picking mode is active (see
 * renderBoard() above), since render() rebuilds hex elements from scratch
 * and would otherwise silently wipe the highlighting.
 */
function applyChallengeHexPickHighlights() {
    const selectedCoord = document.getElementById('challengeHexSelect')?.value || null;

    document.querySelectorAll('.board-hex.challenge-hex-candidate, .board-hex.challenge-hex-picked')
        .forEach(hex => hex.classList.remove('challenge-hex-candidate', 'challenge-hex-picked'));

    _challengeHexPickEligibleCoords.forEach(coord => {
        const hex = document.querySelector(`#hexBoard [data-coord="${coord}"]`);
        if (!hex) return;
        hex.classList.add('challenge-hex-candidate');
        if (coord === selectedCoord) hex.classList.add('challenge-hex-picked');
    });
}

/**
 * Finish picking: write the clicked coord into #challengeHexSelect (the
 * exact field confirmChallengeSetup() reads), then leave pick mode.
 */
function completeChallengeHexPick(coord) {
    const hexSelect = document.getElementById('challengeHexSelect');
    if (hexSelect) hexSelect.value = coord;
    exitChallengeHexPickMode();
    showStatus(`Contested hex set to ${coord}`, 'success');
}

/**
 * Cancel picking without changing the current #challengeHexSelect value.
 */
function cancelChallengeHexPickMode() {
    exitChallengeHexPickMode();
}

/**
 * Leave pick-on-board mode: strip highlight classes, drop the Escape
 * listener, and bring the challenge modal back so the admin can finish
 * (or keep editing) the challenge.
 */
function exitChallengeHexPickMode() {
    if (!_challengeHexPickActive) return;

    document.querySelectorAll('.board-hex.challenge-hex-candidate, .board-hex.challenge-hex-picked')
        .forEach(hex => hex.classList.remove('challenge-hex-candidate', 'challenge-hex-picked'));
    document.removeEventListener('keydown', _challengeHexPickKeyHandler);
    document.body.classList.remove('challenge-hex-picking');

    _challengeHexPickActive = false;
    _challengeHexPickEligibleCoords = [];

    document.getElementById('challengeSetupModal')?.classList.add('active');
}

// ── Generic spell field-picker board-takeover mode ──────────────────────
// Same shape as _challengeHexPickActive above, generalized: caller supplies
// the eligible coords and what happens when a valid hex is clicked, instead
// of this being hardcoded to challenge-hex picking.

let _spellHexPickActive = false;
let _spellHexPickEligibleCoords = [];
let _spellHexPickOnComplete = null;
let _spellHexPickOnCancel = null;

/**
 * Enter pick-on-board mode for a spell field. `bannerText` is shown in the
 * banner; `onComplete(coord)` fires when an eligible hex is clicked;
 * `onCancel()` (optional) fires when the picker is dismissed without a pick
 * (e.g. Escape) so callers can restore whatever UI they hid to make room
 * for the board takeover.
 */
function startSpellHexPickMode(eligibleCoords, bannerText, onComplete, onCancel) {
    if (_spellHexPickActive) exitSpellHexPickMode();

    _spellHexPickEligibleCoords = eligibleCoords || [];
    if (_spellHexPickEligibleCoords.length === 0) {
        showStatus('No valid hexes available to pick', 'warning');
        return;
    }

    _spellHexPickActive = true;
    _spellHexPickOnComplete = onComplete;
    _spellHexPickOnCancel = onCancel;
    document.getElementById('spellHexPickBannerText').textContent = bannerText;
    document.body.classList.add('spell-hex-picking');

    applySpellHexPickHighlights();
    document.addEventListener('keydown', _spellHexPickKeyHandler);
}

function _spellHexPickKeyHandler(e) {
    if (e.key === 'Escape') cancelSpellHexPickMode();
}

function applySpellHexPickHighlights() {
    document.querySelectorAll('.board-hex.challenge-hex-candidate')
        .forEach(hex => hex.classList.remove('challenge-hex-candidate'));

    _spellHexPickEligibleCoords.forEach(coord => {
        const hex = document.querySelector(`#hexBoard [data-coord="${coord}"]`);
        if (hex) hex.classList.add('challenge-hex-candidate');
    });
}

function completeSpellHexPick(coord) {
    const callback = _spellHexPickOnComplete;
    exitSpellHexPickMode();
    if (typeof callback === 'function') callback(coord);
}

function cancelSpellHexPickMode() {
    const callback = _spellHexPickOnCancel;
    exitSpellHexPickMode();
    if (typeof callback === 'function') callback();
}

function exitSpellHexPickMode() {
    if (!_spellHexPickActive) return;

    document.querySelectorAll('.board-hex.challenge-hex-candidate')
        .forEach(hex => hex.classList.remove('challenge-hex-candidate'));
    document.removeEventListener('keydown', _spellHexPickKeyHandler);
    document.body.classList.remove('spell-hex-picking');

    _spellHexPickActive = false;
    _spellHexPickEligibleCoords = [];
    _spellHexPickOnComplete = null;
    _spellHexPickOnCancel = null;
}
window.cancelSpellHexPickMode = cancelSpellHexPickMode;

/**
 * Update select border color based on selected team
 */
function updateChallengeSelectColor(selectId) {
    const select = document.getElementById(selectId);
    const selectedOption = select.options[select.selectedIndex];
    const color = selectedOption?.dataset?.color || '';

    if (select.value && color) {
        select.style.borderLeft = `4px solid ${color}`;
        select.style.paddingLeft = '8px';
    } else {
        select.style.borderLeft = '1px solid var(--border-color)';
        select.style.paddingLeft = '10px';
    }
}

/**
 * Close the challenge setup modal
 */
function closeChallengeSetupModal() {
    // Defensive: pick mode normally hides this modal itself, but if it's
    // somehow still open (or being closed) mid-pick, tear down the board
    // highlighting instead of leaving stray highlights/listeners behind.
    if (_challengeHexPickActive) {
        document.querySelectorAll('.board-hex.challenge-hex-candidate, .board-hex.challenge-hex-picked')
            .forEach(hex => hex.classList.remove('challenge-hex-candidate', 'challenge-hex-picked'));
        document.removeEventListener('keydown', _challengeHexPickKeyHandler);
        document.body.classList.remove('challenge-hex-picking');
        _challengeHexPickActive = false;
        _challengeHexPickEligibleCoords = [];
    }
    document.getElementById('challengeSetupModal').classList.remove('active');

    // Reset bundle-builder UI so reopening the modal starts fresh rather
    // than showing stale rows/preview text from a previous attempt.
    const bundleSection = document.getElementById('challengeBundleSection');
    if (bundleSection) bundleSection.style.display = 'none';
    const bundleRows = document.getElementById('challengeBundleRows');
    if (bundleRows) bundleRows.innerHTML = '';
    const bundlePreview = document.getElementById('challengeBundlePreview');
    if (bundlePreview) bundlePreview.textContent = '';
}

/**
 * Pseudo-slot ids for the 4 concurrently-runnable challenges — mirrors
 * phase-manager.js's own same-valued CHALLENGE_SLOT_IDS. Named differently
 * on purpose: classic (non-module) <script> tags share ONE global lexical
 * scope for top-level const/let/class across the whole page, and admin.html
 * loads both this file and phase-manager.js — an identical top-level const
 * name in both caused phase-manager.js to throw "Identifier
 * 'CHALLENGE_SLOT_IDS' has already been declared" and silently abort its
 * entire script (including its `window.PhaseManager = PhaseManager` export)
 * every time admin.js's declaration ran first.
 */
const ADMIN_CHALLENGE_SLOT_IDS = ['challenge1', 'challenge2', 'challenge3', 'challenge4'];

/**
 * First challenge slot (1-4) not currently occupied by a non-completed
 * challenge this round, or null if all 4 are in use. A legacy 'challenge'
 * tag (from before 4-slot concurrency) counts as occupying challenge1,
 * matching phase-manager.js's _slotTagMatches alias.
 *
 * Round filter deliberately mirrors phase-manager.js's getSlotRequirements
 * / belongsToSlot exactly (`m.roundNumber === undefined || m.roundNumber
 * === currentRoundNumber`) rather than also treating an undefined CURRENT
 * round as "match everything" — that extra leniency would let a stale
 * prior-round challenge entry with no roundNumber block a slot even once
 * the tournament has moved past it into a round where currentRoundNumber
 * is well-defined. Kept in sync with that function; if this policy ever
 * changes, change both.
 */
function getNextFreeChallengeSlot() {
    const queue = gameState?.gameQueue || [];
    const roundNumber = gameState?.currentPhase?.roundNumber;
    const usedSlots = new Set(
        queue.filter(m => m.isChallenge === true && m.status !== 'completed' &&
            (m.roundNumber === undefined || m.roundNumber === roundNumber))
            .map(m => m.slot === 'challenge' ? 'challenge1' : m.slot)
    );
    return ADMIN_CHALLENGE_SLOT_IDS.find(id => !usedSlots.has(id)) || null;
}

/**
 * Confirm and create the challenge match with selected disputing teams
 * Supports multiple disputes - Side A teams vs Side B teams
 */
async function confirmChallengeSetup(triggerBtn) {
    // Get teams from each side
    const sideA1 = document.getElementById('challengeSideA1').value;
    const sideA2 = document.getElementById('challengeSideA2').value;
    const sideB1 = document.getElementById('challengeSideB1').value;
    const sideB2 = document.getElementById('challengeSideB2').value;

    // Build arrays of disputing teams per side
    const sideATeams = [sideA1, sideA2].filter(Boolean).map(id => parseInt(id) || id);
    const sideBTeams = [sideB1, sideB2].filter(Boolean).map(id => parseInt(id) || id);

    // Validate: need at least 1 team per side
    if (sideATeams.length === 0 || sideBTeams.length === 0) {
        showStatus('Each side needs at least one team', 'warning');
        return;
    }

    // Validate: no team should appear on both sides
    const overlap = sideATeams.filter(id => sideBTeams.some(bid => String(bid) === String(id)));
    if (overlap.length > 0) {
        showStatus('A team cannot be on both sides', 'warning');
        return;
    }

    // Validate: no duplicate teams on same side
    if (sideATeams.length === 2 && String(sideATeams[0]) === String(sideATeams[1])) {
        showStatus('Cannot select the same team twice on Side A', 'warning');
        return;
    }
    if (sideBTeams.length === 2 && String(sideBTeams[0]) === String(sideBTeams[1])) {
        showStatus('Cannot select the same team twice on Side B', 'warning');
        return;
    }

    // Up to 4 challenges can run concurrently (see phase-manager.js's
    // CHALLENGE_SLOT_IDS) — assign this one to the first free challenge
    // slot right away, so the TD sees where it landed and the phase
    // system's per-slot lobby/advance machinery can pick it up.
    const assignedChallengeSlot = getNextFreeChallengeSlot();
    if (!assignedChallengeSlot) {
        showStatus('All 4 challenge slots are already in use — resolve one before adding another.', 'warning');
        return;
    }

    closeChallengeSetupModal();

    const playType = getCalculatedPlayType();

    // Build teams array from sides - store player IDs for normalized structure
    const teams = manualGameSetup.sides.map((side, idx) => ({
        id: `TEAM_${SIDE_LABELS[idx]}`,
        playerIds: side.map(p => p.id).filter(Boolean)
    }));

    // Get next match number (persistent, doesn't change with reordering)
    const matchNumber = getNextMatchNumber();

    // Get contested hex (if selected)
    const challengeHexCoord = document.getElementById('challengeHexSelect')?.value || null;

    // Store disputing teams per side for proper hex placement logic
    const queueEntry = {
        id: Date.now(),
        matchNumber: matchNumber,
        game: document.getElementById('gameType').value,
        playType: playType,
        teams: teams,
        status: 'pending',
        isChallenge: true,
        challengeHexCoord: challengeHexCoord,
        // Which of the 4 concurrent challenge slots this runs in — same
        // role .slot plays for regular matches_in_progress matches (see
        // phase-manager.js's getSlotRequirements/getSlotSubPhase and the
        // gameHistory write in confirmMatchResult, which carries this
        // field straight through unchanged).
        slot: assignedChallengeSlot,
        roundNumber: gameState.currentPhase?.roundNumber,
        // New structure: teams grouped by side
        disputingSideA: sideATeams,
        disputingSideB: sideBTeams,
        // Legacy field for backward compatibility
        disputingTeamIds: [...sideATeams, ...sideBTeams],
        createdAt: new Date().toISOString()
    };

    gameState.gameQueue = gameState.gameQueue || [];

    // Find insertion position: after ongoing games + first pending match
    const queue = gameState.gameQueue;
    const ongoingCount = queue.filter(g => g.status === 'ongoing').length;
    const firstPendingIndex = queue.findIndex(g =>
        g.status === 'pending' || g.status === undefined || g.status === 'queued'
    );

    let insertIndex;
    if (firstPendingIndex === -1) {
        insertIndex = ongoingCount;
    } else {
        insertIndex = firstPendingIndex + 1;
    }

    assignDiscordAndLobby([queueEntry]);
    queue.splice(insertIndex, 0, queueEntry);

    // Build status message showing all disputes
    const getTeamName = (id) => {
        const team = gameState.teams.find(t => String(t.id) === String(id));
        return team?.name || `Team ${id}`;
    };
    const sideANames = sideATeams.map(getTeamName).join(' & ');
    const sideBNames = sideBTeams.map(getTeamName).join(' & ');
    const disputeCount = Math.max(sideATeams.length, sideBTeams.length);
    const disputeLabel = disputeCount > 1 ? `${disputeCount} disputes` : '1 dispute';

    await saveGameState(triggerBtn);
    clearMatchSetup();
    showStatus(`⚔️ CHALLENGE #${matchNumber}: ${sideANames} vs ${sideBNames} (${disputeLabel})`, 'success');
}

// =============================================================================
// MULTI-HEX CHALLENGE BUNDLING (Round 12B)
// =============================================================================
// Separate, UNRELATED hex disputes (different challenger, different
// defender, different hex — not necessarily the same two teams) can be
// bundled into and resolved by ONE challenge game, if the admin decides to
// combine them. See docs/guides/EVENT_BUG_REPORTS.md ("Challenge matches
// can't run concurrently...") for the full design and worked example, and
// shared/scripts/challenge-bundle.js for the pure bipartition/roster-fill/
// resolution logic this UI calls into. This is fully additive and opt-in —
// the single-dispute flow above (confirmChallengeSetup) is untouched and
// remains the default path.

let _challengeBundleRowSeq = 0;

/**
 * Show/hide the bundle-builder section within the (already-open) challenge
 * setup modal. Seeds two empty dispute rows the first time it's opened.
 */
function toggleChallengeBundleMode() {
    const section = document.getElementById('challengeBundleSection');
    if (!section) return;
    const isOpening = section.style.display === 'none';
    section.style.display = isOpening ? '' : 'none';
    if (isOpening && document.getElementById('challengeBundleRows').children.length === 0) {
        addChallengeBundleRow();
        addChallengeBundleRow();
    }
}

function _bundleTeamOptionsHtml() {
    return (gameState?.teams || []).map(t => {
        return `<option value="${t.id}">${t.name || 'Team ' + t.id}</option>`;
    }).join('');
}

/**
 * Add one dispute row (challenger team, defender team, contested hex) to
 * the bundle builder.
 */
function addChallengeBundleRow() {
    const rowsEl = document.getElementById('challengeBundleRows');
    if (!rowsEl) return;
    const rowId = `bundleRow${_challengeBundleRowSeq++}`;
    const row = document.createElement('div');
    row.className = 'challenge-bundle-row';
    row.id = rowId;
    row.style.cssText = 'display:flex; gap:8px; align-items:center; margin-bottom:6px; flex-wrap:wrap;';
    row.innerHTML = `
        <select class="team-color-select bundle-challenger" onchange="updateChallengeBundleHexOptions('${rowId}')">${_bundleTeamOptionsHtml()}</select>
        <span style="font-size:0.8rem; color: var(--text-tertiary);">challenges</span>
        <select class="team-color-select bundle-defender" onchange="updateChallengeBundleHexOptions('${rowId}')">${_bundleTeamOptionsHtml()}</select>
        <span style="font-size:0.8rem; color: var(--text-tertiary);">on</span>
        <select class="team-color-select bundle-hex"></select>
        <button type="button" class="btn-small secondary" onclick="removeChallengeBundleRow('${rowId}')" title="Remove this dispute" aria-label="Remove this dispute">${ICON_SVGS.x}</button>
    `;
    rowsEl.appendChild(row);
    updateChallengeBundleHexOptions(rowId);
}

function removeChallengeBundleRow(rowId) {
    document.getElementById(rowId)?.remove();
}

/**
 * Repopulate a bundle row's hex dropdown with the heart hexes currently
 * held by that row's selected defender team.
 */
function updateChallengeBundleHexOptions(rowId) {
    const row = document.getElementById(rowId);
    if (!row) return;
    const defenderSelect = row.querySelector('.bundle-defender');
    const hexSelect = row.querySelector('.bundle-hex');
    if (!defenderSelect || !hexSelect) return;

    const defenderId = defenderSelect.value;
    const heartHexes = Object.entries(gameState?.heartHexControl || {})
        .filter(([, ownerId]) => String(ownerId) === String(defenderId))
        .map(([coord]) => coord);

    const prevValue = hexSelect.value;
    hexSelect.innerHTML = heartHexes.length === 0
        ? '<option value="">— No hearts held —</option>'
        : heartHexes.map(coord => `<option value="${coord}">${coord}</option>`).join('');
    if (heartHexes.includes(prevValue)) hexSelect.value = prevValue;
}

/**
 * Read the current bundle-builder rows into ChallengeBundle's dispute
 * shape. Rows with no hex selected (e.g. defender owns no hearts) are
 * dropped rather than sent through as invalid.
 */
function _collectChallengeBundleDisputes() {
    return Array.from(document.querySelectorAll('#challengeBundleRows .challenge-bundle-row'))
        .map(row => {
            const challengerRaw = row.querySelector('.bundle-challenger')?.value;
            const defenderRaw = row.querySelector('.bundle-defender')?.value;
            const hexCoord = row.querySelector('.bundle-hex')?.value;
            return {
                challengerTeamId: parseInt(challengerRaw) || challengerRaw,
                defenderTeamId: parseInt(defenderRaw) || defenderRaw,
                hexCoord
            };
        })
        .filter(d => d.hexCoord);
}

/**
 * Validate + bipartition + fill roster for the current bundle rows, and
 * create the resulting queue entry in the first free challenge slot.
 * Mirrors confirmChallengeSetup()'s queue-insertion/Discord/save sequence,
 * but the "teams" (rosters) come from ChallengeBundle.buildChallengeBundle()
 * instead of the general manual player-assignment UI, since bundled
 * rosters are auto-filled from the bipartition + uninvolved teams.
 */
async function confirmChallengeBundleSetup(triggerBtn) {
    const previewEl = document.getElementById('challengeBundlePreview');
    const disputes = _collectChallengeBundleDisputes();
    const format = document.getElementById('challengeBundleFormat')?.value || '3v3';

    if (disputes.length < 2) {
        const msg = 'Bundling needs at least 2 disputes — use the single-dispute flow above for just one.';
        if (previewEl) { previewEl.textContent = msg; previewEl.style.color = 'var(--accent-warning, #f7ba32)'; }
        showStatus(msg, 'warning');
        return;
    }

    const result = window.ChallengeBundle.buildChallengeBundle({
        disputes,
        allTeams: gameState.teams || [],
        format
    });

    if (result.error) {
        if (previewEl) { previewEl.textContent = result.error.message; previewEl.style.color = 'var(--accent-danger)'; }
        showStatus(result.error.message, 'error');
        return;
    }

    const assignedChallengeSlot = getNextFreeChallengeSlot();
    if (!assignedChallengeSlot) {
        showStatus('All 4 challenge slots are already in use — resolve one before adding another.', 'warning');
        return;
    }

    closeChallengeSetupModal();

    const matchNumber = getNextMatchNumber();
    const getTeamName = (id) => {
        const team = gameState.teams.find(t => String(t.id) === String(id));
        return team?.name || `Team ${id}`;
    };

    const teams = [
        { id: 'TEAM_A', playerIds: result.sideAPlayers.map(p => p.id).filter(Boolean) },
        { id: 'TEAM_B', playerIds: result.sideBPlayers.map(p => p.id).filter(Boolean) }
    ];

    const queueEntry = {
        id: Date.now(),
        matchNumber: matchNumber,
        game: document.getElementById('gameType').value,
        playType: format,
        teams: teams,
        status: 'pending',
        isChallenge: true,
        // Bundle-specific fields — additive, never present on a normal
        // single-hex challenge. See resolveBundledChallengeResult() in
        // confirmResult() below for how these get consumed on confirm.
        isBundle: true,
        bundleDisputes: result.disputes,
        bundleSideA: result.sideA,
        bundleSideB: result.sideB,
        bundleSplitTeamIds: result.splitTeamIds,
        // Single-hex field left null for bundles (multiple hexes live in
        // bundleDisputes instead) — keeps every reader of challengeHexCoord
        // elsewhere (display-manager.js, board-module.js contested-hex set)
        // safely no-op-ing on a bundle rather than showing a wrong single hex.
        challengeHexCoord: null,
        slot: assignedChallengeSlot,
        roundNumber: gameState.currentPhase?.roundNumber,
        disputingSideA: result.sideA,
        disputingSideB: result.sideB,
        disputingTeamIds: [...result.sideA, ...result.sideB],
        createdAt: new Date().toISOString()
    };

    gameState.gameQueue = gameState.gameQueue || [];
    const queue = gameState.gameQueue;
    const ongoingCount = queue.filter(g => g.status === 'ongoing').length;
    const firstPendingIndex = queue.findIndex(g =>
        g.status === 'pending' || g.status === undefined || g.status === 'queued'
    );
    const insertIndex = firstPendingIndex === -1 ? ongoingCount : firstPendingIndex + 1;

    assignDiscordAndLobby([queueEntry]);
    queue.splice(insertIndex, 0, queueEntry);

    await saveGameState(triggerBtn);
    clearMatchSetup();

    const disputeSummary = result.disputes
        .map(d => `${getTeamName(d.challengerTeamId)} vs ${getTeamName(d.defenderTeamId)} (${d.hexCoord})`)
        .join(', ');
    showStatus(`⚔️ BUNDLED CHALLENGE #${matchNumber}: ${result.disputes.length} disputes — ${disputeSummary}`, 'success');
}

/**
 * Get the next available match number
 * Looks at all matches (including completed) to ensure unique numbering
 */
/**
 * Assign Discord channels and lobby creators to match queue entries.
 * Channels #1-#5 are available. Simultaneous matches get consecutive pairs.
 * @param {Object[]} entries - Array of queue entries to enrich (mutated in place)
 */
function assignDiscordAndLobby(entries) {
    if (!entries || entries.length === 0) return;

    // Find already-used channels from pending/ongoing matches
    const queue = gameState?.gameQueue || [];
    const usedChannels = new Set();
    queue.forEach(m => {
        if (m.isBreak || m.status === 'completed') return;
        if (m.discordChannels) {
            Object.values(m.discordChannels).forEach(ch => usedChannels.add(ch));
        }
    });

    // Available channels 1-5 (5 is overflow/admin)
    const allChannels = [1, 2, 3, 4, 5];
    const available = allChannels.filter(ch => !usedChannels.has(ch));

    let channelIdx = 0;
    entries.forEach(entry => {
        if (entry.isBreak) return;

        const teams = entry.teams || [];
        if (teams.length < 2) return;

        // Assign Discord channels per side
        const discordChannels = {};
        teams.forEach(team => {
            if (channelIdx < available.length) {
                discordChannels[team.id] = available[channelIdx++];
            }
        });
        entry.discordChannels = discordChannels;

        // Designate lobby creators (first player of each side)
        const lobbyCreators = {};
        teams.forEach(team => {
            const players = team.players || [];
            const playerIds = team.playerIds || [];
            let creator = null;

            if (players.length > 0) {
                creator = { name: players[0].name || players[0].email || 'Player', uid: players[0].uid || null, teamId: players[0].teamId };
            } else if (playerIds.length > 0) {
                // Resolve from player registry
                const pid = playerIds[0];
                const reg = gameState?.players?.[pid];
                if (reg) {
                    creator = { name: reg.name || reg.email || 'Player', uid: reg.uid || null, teamId: reg.teamId };
                }
            }

            if (creator) {
                lobbyCreators[team.id] = creator;
            }
        });
        entry.lobbyCreators = lobbyCreators;
    });
}

function getNextMatchNumber() {
    const allMatches = gameState?.gameQueue || [];
    if (allMatches.length === 0) return 1;

    const maxNumber = Math.max(...allMatches.map(m => m.matchNumber || 0));
    return maxNumber + 1;
}

// =============================================================================
// MASS IMPORT FUNCTIONALITY
// =============================================================================

let pendingImportData = null;

/**
 * Open the file picker for mass import
 */
function openMassImport() {
    if (!gameState || !gameState.teams) {
        showStatus('Load a tournament first', 'warning');
        return;
    }
    document.getElementById('importFileInput').click();
}

/**
 * Handle the imported JSON file
 */
function handleImportFile(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const data = JSON.parse(e.target.result);
            validateAndPreviewImport(data);
        } catch (err) {
            showStatus('Invalid JSON file: ' + err.message, 'error');
        }
    };
    reader.readAsText(file);

    // Reset file input so same file can be selected again
    event.target.value = '';
}

// 5v5 rotation pattern for reconstructing teams from splitTeamId
const ROTATION_5V5_PATTERN = [
    { splitTeamId: 1, sideA: [2, 3], sideB: [4, 5] },
    { splitTeamId: 3, sideA: [2, 1], sideB: [4, 5] },
    { splitTeamId: 2, sideA: [1, 3], sideB: [4, 5] },
    { splitTeamId: 5, sideA: [1, 4], sideB: [2, 3] },
    { splitTeamId: 4, sideA: [1, 2], sideB: [3, 5] },
    { splitTeamId: 1, sideA: [2, 4], sideB: [3, 5] },
    { splitTeamId: 3, sideA: [2, 4], sideB: [1, 5] },
    { splitTeamId: 2, sideA: [1, 4], sideB: [3, 5] },
    { splitTeamId: 5, sideA: [1, 2], sideB: [4, 3] },
    { splitTeamId: 4, sideA: [1, 3], sideB: [2, 5] }
];

// 3v3+2v2 rotation pattern (for 3v3 and 2v2 matches)
const ROTATION_3V3_2V2_PATTERN = [
    { splitTeamId: 5, match3v3: { sideA: [1, 2], sideB: [3, 4] }, match2v2: { sideA: [5, 1], sideB: [5, 2] } },
    { splitTeamId: 4, match3v3: { sideA: [1, 3], sideB: [2, 5] }, match2v2: { sideA: [4, 1], sideB: [4, 3] } },
    { splitTeamId: 3, match3v3: { sideA: [2, 4], sideB: [1, 5] }, match2v2: { sideA: [3, 2], sideB: [3, 4] } },
    { splitTeamId: 1, match3v3: { sideA: [3, 5], sideB: [2, 4] }, match2v2: { sideA: [1, 3], sideB: [1, 5] } },
    { splitTeamId: 2, match3v3: { sideA: [1, 4], sideB: [3, 5] }, match2v2: { sideA: [2, 1], sideB: [2, 4] } },
    { splitTeamId: 3, match3v3: { sideA: [2, 5], sideB: [1, 4] }, match2v2: { sideA: [3, 2], sideB: [3, 5] } },
    { splitTeamId: 1, match3v3: { sideA: [3, 4], sideB: [2, 5] }, match2v2: { sideA: [1, 3], sideB: [1, 4] } },
    { splitTeamId: 2, match3v3: { sideA: [1, 5], sideB: [3, 4] }, match2v2: { sideA: [2, 1], sideB: [2, 5] } },
    { splitTeamId: 1, match3v3: { sideA: [2, 3], sideB: [4, 5] }, match2v2: { sideA: [1, 2], sideB: [1, 3] } },
    { splitTeamId: 3, match3v3: { sideA: [1, 2], sideB: [4, 5] }, match2v2: { sideA: [3, 1], sideB: [3, 2] } }
];

/**
 * Normalize imported match data - handles both minimal and full formats
 */
function normalizeImportedMatch(m) {
    // Check if it's minimal format (short keys)
    if (m.n !== undefined) {
        return {
            matchNumber: m.n,
            game: m.g,
            playType: m.t,
            splitTeamId: m.s || null,
            rotationIndex: m.r || null,
            sideA: m.a || null,        // short key for sideA
            sideB: m.b || null,        // short key for sideB
            linkedMatch: m.l || null   // short key for linkedMatch
        };
    }
    // Already full format
    return m;
}

/**
 * Validate import data and show preview modal
 */
function validateAndPreviewImport(data) {
    if (!data.matches || !Array.isArray(data.matches)) {
        showStatus('Invalid format: missing matches array', 'error');
        return;
    }

    if (data.matches.length === 0) {
        showStatus('No matches in import file', 'warning');
        return;
    }

    // Normalize all matches
    const normalizedMatches = data.matches.map(normalizeImportedMatch);
    pendingImportData = { ...data, matches: normalizedMatches };

    // Build preview HTML
    const preview = document.getElementById('importPreview');
    const matchCount = normalizedMatches.length;
    const games = [...new Set(normalizedMatches.map(m => m.game))];
    const formats = [...new Set(normalizedMatches.map(m => m.playType))];

    // Count splits per team
    const splitCounts = {};
    normalizedMatches.forEach(m => {
        if (m.splitTeamId) {
            splitCounts[m.splitTeamId] = (splitCounts[m.splitTeamId] || 0) + 1;
        }
    });

    // Sample matches for preview
    const sampleMatches = normalizedMatches.slice(0, 5);

    preview.innerHTML = `
        <div class="import-summary">
            <div class="import-stat">
                <span class="import-stat-label">Total Matches:</span>
                <span class="import-stat-value">${matchCount}</span>
            </div>
            <div class="import-stat">
                <span class="import-stat-label">Games:</span>
                <span class="import-stat-value">${games.join(', ')}</span>
            </div>
            <div class="import-stat">
                <span class="import-stat-label">Formats:</span>
                <span class="import-stat-value">${formats.join(', ')}</span>
            </div>
            <div class="import-stat">
                <span class="import-stat-label">Generated:</span>
                <span class="import-stat-value">${data.generatedAt ? new Date(data.generatedAt).toLocaleString() : 'Unknown'}</span>
            </div>
        </div>

        <h5>Sample Matches (first 5):</h5>
        <div class="import-samples">
            ${sampleMatches.map(m => `
                <div class="import-sample-match">
                    <span class="sample-num">#${m.matchNumber}</span>
                    <span class="sample-game">${getGameDisplayName(m.game)}</span>
                    <span class="sample-format">${m.playType}</span>
                    ${m.splitTeamId ? `<span class="sample-split">Split: T${m.splitTeamId}</span>` : ''}
                </div>
            `).join('')}
            ${matchCount > 5 ? `<div class="import-more">... and ${matchCount - 5} more matches</div>` : ''}
        </div>

        <div class="import-warning">
            <strong>Warning:</strong> This will add ${matchCount} matches to the queue.
            Existing queue items will NOT be removed.
        </div>
    `;

    // Show modal
    document.getElementById('massImportModal').classList.add('active');
}

/**
 * Get players from a tournament team
 * Supports both old format (team.players) and new format (team.playerIds)
 */
function getPlayersFromTeam(teamId) {
    // Use PlayerUtils if available (handles both formats properly)
    if (window.PlayerUtils) {
        return window.PlayerUtils.getTeamPlayerIds(gameState, teamId);
    }

    // Fallback: handle both formats manually
    const team = gameState.teams?.find(t => t.id === teamId || String(t.id) === String(teamId));
    if (!team) return [];

    // New format: playerIds array
    if (team.playerIds && Array.isArray(team.playerIds)) {
        return team.playerIds;
    }

    // Old format: players array with id/uid
    if (team.players && Array.isArray(team.players)) {
        return team.players.map(p => p.id || p.uid).filter(Boolean);
    }

    return [];
}

/**
 * Build teams for a 5v5 match from rotation pattern
 * Uses tournament's actual teams and players
 */
function buildTeamsFromRotation(rotationIndex, splitTeamId) {
    // Find the rotation pattern (1-indexed, so subtract 1)
    const patternIdx = ((rotationIndex || 1) - 1) % 10;
    const pattern = ROTATION_5V5_PATTERN[patternIdx];

    // Build Side A: full teams + first player from split team
    const sideAPlayerIds = [];
    pattern.sideA.forEach(teamId => {
        sideAPlayerIds.push(...getPlayersFromTeam(teamId));
    });
    // Add first player from split team
    const splitPlayers = getPlayersFromTeam(splitTeamId || pattern.splitTeamId);
    if (splitPlayers[0]) sideAPlayerIds.push(splitPlayers[0]);

    // Build Side B: full teams + second player from split team
    const sideBPlayerIds = [];
    pattern.sideB.forEach(teamId => {
        sideBPlayerIds.push(...getPlayersFromTeam(teamId));
    });
    // Add second player from split team
    if (splitPlayers[1]) sideBPlayerIds.push(splitPlayers[1]);

    return [
        { id: 'TEAM_A', playerIds: sideAPlayerIds },
        { id: 'TEAM_B', playerIds: sideBPlayerIds }
    ];
}

/**
 * Build teams from explicit player slot lists (v3.0 format from balance optimizer)
 * Player slots are like "1a", "2b" where number = team ID, letter = player index
 *
 * @param {Object} match - Match data with sideAPlayers/sideBPlayers or ap/bp
 * @returns {Array} Array of team objects with playerIds
 */
function buildTeamsFromPlayerLists(match) {
    // Support both full format (sideAPlayers) and minimal format (ap)
    const sideASlots = match.sideAPlayers || match.ap || [];
    const sideBSlots = match.sideBPlayers || match.bp || [];

    /**
     * Convert a player slot (e.g., "2a") to actual player ID from tournament
     * Slot format: "<teamId><playerIndex>" where playerIndex is 'a' (0) or 'b' (1)
     */
    function slotToPlayerId(slot) {
        if (!slot || typeof slot !== 'string') return null;

        // Parse slot: "2a" -> teamId=2, playerIndex=0
        const teamId = parseInt(slot.charAt(0));
        const playerIndex = slot.charCodeAt(1) - 97; // 'a'=0, 'b'=1

        if (isNaN(teamId) || playerIndex < 0) return null;

        // Get players from the team
        const teamPlayers = getPlayersFromTeam(teamId);
        if (!teamPlayers || teamPlayers.length <= playerIndex) return null;

        return teamPlayers[playerIndex];
    }

    const sideAPlayerIds = sideASlots.map(slotToPlayerId).filter(Boolean);
    const sideBPlayerIds = sideBSlots.map(slotToPlayerId).filter(Boolean);

    return [
        { id: 'TEAM_A', playerIds: sideAPlayerIds },
        { id: 'TEAM_B', playerIds: sideBPlayerIds }
    ];
}

/**
 * Build teams for a 3v3 match from sideA/sideB team IDs
 * Each side gets 1 player from each team in sideA/sideB, plus the split team contributes
 */
function buildTeamsFor3v3(match) {
    const sideA = match.sideA || [];
    const sideB = match.sideB || [];
    const splitTeamId = match.splitTeamId;

    // 3v3: Each side needs 3 players
    // sideA/sideB contain team IDs - take 1 player from each + split contribution
    const sideAPlayerIds = [];
    const sideBPlayerIds = [];

    // For each team in sideA, take first player
    sideA.forEach(teamId => {
        const players = getPlayersFromTeam(teamId);
        if (players[0]) sideAPlayerIds.push(players[0]);
    });

    // For each team in sideB, take first player
    sideB.forEach(teamId => {
        const players = getPlayersFromTeam(teamId);
        if (players[0]) sideBPlayerIds.push(players[0]);
    });

    // If we don't have 3 players per side, add from split team or remaining players
    const splitPlayers = splitTeamId ? getPlayersFromTeam(splitTeamId) : [];
    if (sideAPlayerIds.length < 3 && splitPlayers[0]) {
        sideAPlayerIds.push(splitPlayers[0]);
    }
    if (sideBPlayerIds.length < 3 && splitPlayers[1]) {
        sideBPlayerIds.push(splitPlayers[1]);
    }

    return [
        { id: 'TEAM_A', playerIds: sideAPlayerIds },
        { id: 'TEAM_B', playerIds: sideBPlayerIds }
    ];
}

/**
 * Build teams for a 2v2 match from sideA/sideB team IDs
 */
function buildTeamsFor2v2(match) {
    const sideA = match.sideA || [];
    const sideB = match.sideB || [];

    // 2v2: Each side needs 2 players
    const sideAPlayerIds = [];
    const sideBPlayerIds = [];

    // Take second player from teams in sideA (first player is in 3v3)
    sideA.forEach(teamId => {
        const players = getPlayersFromTeam(teamId);
        if (players[1]) sideAPlayerIds.push(players[1]);
        else if (players[0]) sideAPlayerIds.push(players[0]);
    });

    // Take second player from teams in sideB
    sideB.forEach(teamId => {
        const players = getPlayersFromTeam(teamId);
        if (players[1]) sideBPlayerIds.push(players[1]);
        else if (players[0]) sideBPlayerIds.push(players[0]);
    });

    return [
        { id: 'TEAM_A', playerIds: sideAPlayerIds },
        { id: 'TEAM_B', playerIds: sideBPlayerIds }
    ];
}

/**
 * Confirm and execute the mass import
 */
async function confirmMassImport(triggerBtn) {
    if (!pendingImportData || !pendingImportData.matches) {
        showStatus('No import data', 'error');
        closeMassImport();
        return;
    }

    const matches = pendingImportData.matches;
    let imported = 0;
    let startMatchNumber = getNextMatchNumber();

    // Queue entries get renumbered from startMatchNumber, but linkedMatch
    // references still carry the export file's own numbering — remap them,
    // or split-format pairs silently stop resolving whenever the queue
    // wasn't empty at import time (see _tagImportedBatch's partner lookup).
    const matchNumberMap = new Map();
    matches.forEach((m, i) => {
        if (m.matchNumber !== undefined) matchNumberMap.set(m.matchNumber, startMatchNumber + i);
    });

    // Initialize queue if needed
    gameState.gameQueue = gameState.gameQueue || [];

    for (const match of matches) {
        let teams = [];

        // If match has explicit teams with players, use them
        if (match.teams && Array.isArray(match.teams)) {
            teams = match.teams.map(team => {
                const playerIds = [];

                if (team.players && Array.isArray(team.players)) {
                    team.players.forEach(importPlayer => {
                        const playerName = importPlayer.name || importPlayer;
                        const foundPlayer = findPlayerByName(playerName);
                        if (foundPlayer) {
                            playerIds.push(foundPlayer.id);
                        }
                    });
                } else if (team.playerIds && Array.isArray(team.playerIds)) {
                    playerIds.push(...team.playerIds);
                }

                return { id: team.id, playerIds };
            });
        }
        // NEW: For matches with sideAPlayers/sideBPlayers (v3.0 format from balance optimizer)
        else if (match.sideAPlayers || match.sideBPlayers || match.ap || match.bp) {
            teams = buildTeamsFromPlayerLists(match);
        }
        // For 5v5 matches with rotation info, build teams from pattern (legacy)
        else if (match.playType === '5v5' && (match.rotationIndex || match.splitTeamId)) {
            teams = buildTeamsFromRotation(match.rotationIndex, match.splitTeamId);
        }
        // For 3v3 matches with sideA/sideB info
        else if (match.playType === '3v3' && (match.sideA || match.sideB)) {
            teams = buildTeamsFor3v3(match);
        }
        // For 2v2 matches with sideA/sideB info
        else if (match.playType === '2v2' && (match.sideA || match.sideB)) {
            teams = buildTeamsFor2v2(match);
        }
        // Default: empty teams (admin will need to assign manually)
        else {
            teams = [
                { id: 'TEAM_A', playerIds: [] },
                { id: 'TEAM_B', playerIds: [] }
            ];
        }

        const queueEntry = {
            id: Date.now() + imported,
            matchNumber: startMatchNumber + imported,
            game: match.game,
            playType: match.playType,
            teams: teams,
            status: 'pending',
            splitTeamId: match.splitTeamId || null,
            splitTeamName: match.splitTeamId ? getTeamNameById(match.splitTeamId) : null,
            rotationIndex: match.rotationIndex || null,
            linkedMatch: (match.linkedMatch !== undefined && match.linkedMatch !== null)
                ? (matchNumberMap.get(match.linkedMatch) ?? null)
                : null,
            isSimultaneous: match.isSimultaneous || (match.linkedMatch ? true : false),
            autoGenerated: true,
            importedAt: new Date().toISOString(),
            createdAt: new Date().toISOString()
        };

        assignDiscordAndLobby([queueEntry]);
        gameState.gameQueue.push(queueEntry);
        imported++;
    }

    await saveGameState(triggerBtn);
    closeMassImport();
    showStatus(`Imported ${imported} matches to queue!`, 'success');
}

/**
 * Find player by name in tournament player registry
 */
function findPlayerByName(name) {
    if (!gameState?.playerRegistry) return null;

    const normalizedName = name.toLowerCase().trim();
    for (const [id, player] of Object.entries(gameState.playerRegistry)) {
        if (player.name && player.name.toLowerCase().trim() === normalizedName) {
            return { id, ...player };
        }
    }
    return null;
}

/**
 * Get team name by ID
 */
function getTeamNameById(teamId) {
    if (!gameState?.teams) return null;
    const team = gameState.teams.find(t => String(t.id) === String(teamId));
    return team?.name || `Team ${teamId}`;
}

/**
 * Close the mass import modal
 */
function closeMassImport() {
    document.getElementById('massImportModal').classList.remove('active');
    pendingImportData = null;
}

// =============================================================================
// CLEAR QUEUE
// =============================================================================

/**
 * Open the match queue page in a new tab
 */
function openMatchQueuePage() {
    if (!currentTournamentId) {
        showStatus('No tournament selected', 'warning');
        return;
    }
    const url = `match-queue.html?tournamentId=${encodeURIComponent(currentTournamentId)}`;
    window.open(url, '_blank');
}

/**
 * Keep-predicate for Clear Queue. Spares completed history and live matches
 * always; spares future-round scheduled matches (the mass-imported schedule)
 * unless removeFutureRounds is set — that opt-in exists so a corrected
 * schedule can be re-imported without duplicating the old one.
 */
function clearQueueKeepPredicate(removeFutureRounds) {
    const currentRound = gameState.currentPhase?.roundNumber;
    return g =>
        g.status === 'completed' ||
        g.status === 'ongoing' ||
        (!removeFutureRounds &&
            g.roundNumber !== undefined && currentRound !== undefined && g.roundNumber > currentRound);
}

/**
 * Render the Clear Queue preview counts from the SAME predicate
 * confirmClearQueue uses, so the shown numbers match what actually happens.
 * Re-runs when the "also remove future rounds" checkbox is toggled.
 */
function updateClearQueuePreview() {
    const previewContainer = document.getElementById('clearQueuePreview');
    if (!previewContainer) return;

    const removeFuture = document.getElementById('clearFutureRounds')?.checked || false;
    const keep = clearQueueKeepPredicate(removeFuture);
    const removable = (gameState?.gameQueue || []).filter(g => !keep(g));

    if (removable.length === 0) {
        previewContainer.innerHTML = '<p>Nothing to remove with the current selection.</p>';
        return;
    }

    const currentRound = gameState.currentPhase?.roundNumber;
    const breakCount = removable.filter(g => g.isBreak).length;
    const futureCount = removable.filter(g => !g.isBreak &&
        g.roundNumber !== undefined && currentRound !== undefined && g.roundNumber > currentRound).length;
    const pendingCount = removable.length - breakCount - futureCount;

    previewContainer.innerHTML = `
        <p><strong>${removable.length}</strong> entr${removable.length !== 1 ? 'ies' : 'y'} will be removed:</p>
        <ul style="margin: 8px 0; padding-left: 20px; color: var(--text-secondary);">
            ${pendingCount > 0 ? `<li>${pendingCount} pending match${pendingCount !== 1 ? 'es' : ''}</li>` : ''}
            ${futureCount > 0 ? `<li>${futureCount} future-round scheduled match${futureCount !== 1 ? 'es' : ''}</li>` : ''}
            ${breakCount > 0 ? `<li>${breakCount} break${breakCount !== 1 ? 's' : ''}</li>` : ''}
        </ul>
    `;
}

/**
 * Open the Clear Queue confirmation modal
 * Shows count of matches that will be removed
 */
function openClearQueueModal() {
    if (!gameState || !gameState.gameQueue) {
        showStatus('No matches in queue to clear', 'warning');
        return;
    }

    // Anything beyond completed history / live matches is at least
    // potentially removable (future rounds require the checkbox).
    const anyRemovable = (gameState.gameQueue || [])
        .some(g => g.status !== 'completed' && g.status !== 'ongoing');
    if (!anyRemovable) {
        showStatus('No matches in queue to clear', 'warning');
        return;
    }

    const futureCheckbox = document.getElementById('clearFutureRounds');
    if (futureCheckbox) futureCheckbox.checked = false;
    updateClearQueuePreview();

    document.getElementById('clearQueueModal').classList.add('active');
}

/**
 * Close the Clear Queue confirmation modal
 */
function closeClearQueueModal() {
    document.getElementById('clearQueueModal').classList.remove('active');
}

/**
 * Confirm and clear all matches from the queue
 */
async function confirmClearQueue(triggerBtn) {
    // Read the checkbox BEFORE closing the modal (close doesn't reset it,
    // but keep the read-then-close order obvious).
    const removeFuture = document.getElementById('clearFutureRounds')?.checked || false;
    closeClearQueueModal();

    // Spare: completed (history), ongoing (LIVE matches), and — unless the
    // admin opted in to removing them — matches tagged for future rounds
    // (the mass-imported schedule). "Clear All" means "clear this round's
    // pending clutter", not "destroy the tournament".
    const keep = clearQueueKeepPredicate(removeFuture);

    const removedEntries = (gameState.gameQueue || []).filter(g => !keep(g));
    const removedCount = removedEntries.length;
    gameState.gameQueue = (gameState.gameQueue || []).filter(keep);

    await saveGameState(triggerBtn);

    // Log the clear event
    logEvent('queue_cleared', {
        matchesRemoved: removedCount,
        futureRoundsRemoved: removeFuture,
        message: `Cleared ${removedCount} matches from queue (live${removeFuture ? '' : ' + future rounds'} kept)`
    });
    window.logAction?.('queue_cleared', 'match', {
        matchesRemoved: removedCount, futureRoundsRemoved: removeFuture,
        removedMatchIds: removedEntries.map(g => g.id)
    }, { removedEntries: JSON.parse(JSON.stringify(removedEntries)) });

    showStatus(`Cleared ${removedCount} match${removedCount !== 1 ? 'es' : ''} — live matches and future rounds kept`, 'success');
}

// =============================================================================
// EDIT MATCH MODAL
// =============================================================================

// State for the match being edited
let editMatchState = {
    gameId: null,
    game: '',
    sides: [],      // Array of arrays, each containing player objects
    isChallenge: false
};

/**
 * Fill #editMatchSlotSelect's options for the match/challenge currently
 * being edited, and select whichever slot it's currently tagged with (if
 * any). Regular matches get Match 1/Match 2 (unchanged); challenges get
 * Challenge 1-4 (CHALLENGE_SLOT_IDS — see phase-manager.js's same-named
 * constant, which this mirrors). Re-tagging a challenge's slot this way
 * lets a TD fix an auto-assigned slot or free one up for reuse, since
 * getNextFreeChallengeSlot() otherwise only ever assigns at creation time.
 */
function _populateEditMatchSlotOptions(game) {
    const slotSelect = document.getElementById('editMatchSlotSelect');
    const hint = document.getElementById('editMatchTagHint');
    if (!slotSelect) return;

    if (game.isChallenge) {
        slotSelect.innerHTML = ADMIN_CHALLENGE_SLOT_IDS
            .map((id, i) => `<option value="${id}">Challenge ${i + 1}</option>`)
            .join('');
        // A legacy flat 'challenge' tag aliases onto challenge1 (matches
        // phase-manager.js's _slotTagMatches) — reflect that in the UI too.
        const current = game.slot === 'challenge' ? 'challenge1' : game.slot;
        if (ADMIN_CHALLENGE_SLOT_IDS.includes(current)) slotSelect.value = current;
        if (hint) hint.textContent = 'Controls which of the 4 concurrent challenge slots this entry runs in';
    } else {
        slotSelect.innerHTML = '<option value="1">Match 1</option><option value="2">Match 2</option>';
        if (game.slot === 1 || game.slot === 2) slotSelect.value = String(game.slot);
        if (hint) hint.textContent = 'Controls which round & match slot this entry gates';
    }
}

/**
 * Open the edit match modal for a queued match
 */
function openEditMatchModal(gameId) {
    const game = (gameState?.gameQueue || []).find(g => g.id === gameId);
    if (!game) {
        showStatus('Match not found', 'warning');
        return;
    }

    // Don't allow editing ongoing matches
    if (game.status === 'ongoing') {
        showStatus('Cannot edit an ongoing match', 'warning');
        return;
    }

    // Initialize edit state from the match data
    editMatchState.gameId = gameId;
    editMatchState.game = game.game || game.gameType || '';
    editMatchState.isChallenge = game.isChallenge || false;

    // Convert teams to sides with full player info
    const teams = game.teams || game.sides || [];
    editMatchState.sides = teams.map(team => {
        return getMatchTeamPlayers(team);
    });

    // Ensure at least 2 sides
    while (editMatchState.sides.length < 2) {
        editMatchState.sides.push([]);
    }

    // Update modal title
    const matchNumber = game.matchNumber ? `#${game.matchNumber}` : '';
    document.getElementById('editMatchNumber').textContent = matchNumber;

    // Round/slot retag fields. Always shown now — challenge<->regular
    // conversion is still not supported, but a challenge CAN be re-tagged
    // between its own 4 slots (see _populateEditMatchSlotOptions).
    const tagRow = document.getElementById('editMatchTagRow');
    if (tagRow) tagRow.style.display = 'flex';
    const roundInput = document.getElementById('editMatchRoundInput');
    if (roundInput) roundInput.value = game.roundNumber !== undefined ? game.roundNumber : '';
    _populateEditMatchSlotOptions(game);

    // Populate game type dropdown
    populateEditGameTypeDropdown();

    // Render the sides
    renderEditMatchModal();

    // Show modal
    document.getElementById('editMatchModal').classList.add('active');
}

/**
 * Populate the game type dropdown in the edit modal
 */
function populateEditGameTypeDropdown() {
    const select = document.getElementById('editGameType');
    const selectedGames = gameState?.selectedGames || [];

    if (selectedGames.length === 0) {
        select.innerHTML = '<option value="">No games available</option>';
        return;
    }

    select.innerHTML = selectedGames.map(gameId => {
        const displayName = getGameDisplayName(gameId);
        const selected = gameId === editMatchState.game ? 'selected' : '';
        return `<option value="${gameId}" ${selected}>${displayName}</option>`;
    }).join('');
}

/**
 * Render the edit match modal content (sides and players)
 */
function renderEditMatchModal() {
    const container = document.getElementById('editSidesContainer');

    // Sides sit next to each other (admin-dialog.css .dialog-columns), so a
    // 5v5 fits the pop-up without scrolling at 1920x1080.
    const sidesHtml = editMatchState.sides.map((side, sideIdx) => {
        const label = SIDE_LABELS[sideIdx] || (sideIdx + 1);

        // Render players in this side
        const playersHtml = side.map((player, playerIdx) => {
            const color = player.teamColor || player.originalTeamColor || '#666';
            const teamName = player.teamName || player.originalTeamName || '';

            // Build move buttons for other sides
            const moveOptions = editMatchState.sides
                .map((_, otherIdx) => {
                    if (otherIdx === sideIdx) return '';
                    const otherLabel = SIDE_LABELS[otherIdx] || (otherIdx + 1);
                    return `<button class="edit-player-move" onclick="movePlayerInEdit(${sideIdx}, ${otherIdx}, ${playerIdx})" title="Move to Side ${otherLabel}">→${otherLabel}</button>`;
                })
                .filter(Boolean)
                .join('');

            return `
                <div class="edit-player-row" style="--player-color: ${color}">
                    <span class="edit-player-name">${escapeHtml(player.name || 'Unknown')}</span>
                    <span class="edit-player-team">${teamName}</span>
                    <div class="edit-player-actions">
                        ${moveOptions}
                        <button class="edit-player-remove" onclick="removePlayerFromEdit(${sideIdx}, ${playerIdx})" title="Remove player" aria-label="Remove player">${ICON_SVGS.x}</button>
                    </div>
                </div>
            `;
        }).join('');

        // Build player add dropdown - show all available players
        const availablePlayersHtml = buildAvailablePlayersDropdown(sideIdx);

        return `
            <div class="edit-side">
                <div class="edit-side-header">
                    <span class="edit-side-label">Side ${label}</span>
                    <span class="edit-side-count">${side.length} player${side.length !== 1 ? 's' : ''}</span>
                </div>
                <div class="edit-side-players">
                    ${playersHtml || '<p style="color: var(--text-tertiary); font-size: 0.8rem; margin: 4px 0;">No players</p>'}
                </div>
                <div class="edit-add-player">
                    <select id="editAddPlayer_${sideIdx}">
                        <option value="">Add player...</option>
                        ${availablePlayersHtml}
                    </select>
                    <button class="btn-small primary" onclick="addPlayerToEditSide(${sideIdx})">Add</button>
                </div>
            </div>
        `;
    }).join('');
    container.innerHTML = `<div class="dialog-columns" style="--dialog-cols: ${Math.min(editMatchState.sides.length, 3)}">${sidesHtml}</div>`;
}

/**
 * Build dropdown options for available players (not already in any side)
 */
function buildAvailablePlayersDropdown(forSideIdx) {
    if (!gameState?.teams) return '';

    // Collect all player IDs currently in any side
    const usedPlayerIds = new Set();
    editMatchState.sides.forEach(side => {
        side.forEach(p => {
            if (p.id) usedPlayerIds.add(p.id);
        });
    });

    // Build options grouped by team
    let optionsHtml = '';
    gameState.teams.forEach(team => {
        const teamPlayers = (team.players || [])
            .filter(p => !usedPlayerIds.has(p.id))
            .map(p => `<option value="${p.id}" data-team="${team.id}">${escapeHtml(p.name)} (${escapeHtml(team.name)})</option>`)
            .join('');

        if (teamPlayers) {
            optionsHtml += `<optgroup label="${team.name}">${teamPlayers}</optgroup>`;
        }
    });

    return optionsHtml;
}

/**
 * Add a player to a side in the edit modal
 */
function addPlayerToEditSide(sideIdx) {
    const select = document.getElementById(`editAddPlayer_${sideIdx}`);
    const playerId = select.value;

    if (!playerId) {
        showStatus('Select a player to add', 'warning');
        return;
    }

    // Get full player info
    let playerInfo = null;
    if (window.PlayerUtils) {
        const info = window.PlayerUtils.getPlayerDisplayInfo(gameState, playerId);
        playerInfo = {
            id: playerId,
            name: info.name,
            teamId: info.teamId,
            originalTeamId: info.teamId,
            teamColor: info.teamColor,
            originalTeamColor: info.teamColor,
            teamName: info.teamName,
            originalTeamName: info.teamName
        };
    } else {
        // Fallback
        const player = gameState?.players?.[playerId];
        const team = player ? gameState?.teams?.find(t => t.id === player.teamId) : null;
        playerInfo = {
            id: playerId,
            name: player?.name || 'Unknown',
            teamId: player?.teamId,
            originalTeamId: player?.teamId,
            teamColor: team?.color || '#666666',
            originalTeamColor: team?.color || '#666666',
            teamName: team?.name,
            originalTeamName: team?.name
        };
    }

    editMatchState.sides[sideIdx].push(playerInfo);
    renderEditMatchModal();
}

/**
 * Remove a player from a side in the edit modal
 */
function removePlayerFromEdit(sideIdx, playerIdx) {
    editMatchState.sides[sideIdx].splice(playerIdx, 1);
    renderEditMatchModal();
}

/**
 * Move a player from one side to another
 */
function movePlayerInEdit(fromSideIdx, toSideIdx, playerIdx) {
    const player = editMatchState.sides[fromSideIdx][playerIdx];
    editMatchState.sides[fromSideIdx].splice(playerIdx, 1);
    editMatchState.sides[toSideIdx].push(player);
    renderEditMatchModal();
}

/**
 * Add a new side to the edit modal
 */
function addEditMatchSide() {
    if (editMatchState.sides.length >= SIDE_LABELS.length) {
        showStatus(`Maximum ${SIDE_LABELS.length} sides allowed`, 'warning');
        return;
    }
    editMatchState.sides.push([]);
    renderEditMatchModal();
}

/**
 * Remove the last side from the edit modal
 */
function removeEditMatchSide() {
    if (editMatchState.sides.length <= 2) {
        showStatus('Minimum 2 sides required', 'warning');
        return;
    }

    const lastSide = editMatchState.sides[editMatchState.sides.length - 1];
    if (lastSide.length > 0) {
        if (!confirm(`Side ${SIDE_LABELS[editMatchState.sides.length - 1]} has ${lastSide.length} player(s). Remove anyway?`)) {
            return;
        }
    }

    editMatchState.sides.pop();
    renderEditMatchModal();
}

/**
 * Save the edited match back to the queue
 */
async function saveMatchEdits(triggerBtn) {
    // Validate - at least 2 sides with players
    const sidesWithPlayers = editMatchState.sides.filter(s => s.length > 0);
    if (sidesWithPlayers.length < 2) {
        showStatus('At least 2 sides need players', 'warning');
        return;
    }

    // Find and update the match
    const matchIdx = (gameState?.gameQueue || []).findIndex(g => g.id === editMatchState.gameId);
    if (matchIdx === -1) {
        showStatus('Match not found in queue', 'error');
        closeEditMatchModal();
        return;
    }

    const match = gameState.gameQueue[matchIdx];
    const prevMatchSnapshot = JSON.parse(JSON.stringify(match));

    // Update game type
    match.game = document.getElementById('editGameType').value;
    match.gameType = match.game;

    // Calculate play type from sides
    const playType = editMatchState.sides.map(s => s.length).join('v');
    match.playType = playType;

    // Update teams - store player IDs for normalized structure
    match.teams = editMatchState.sides.map((side, idx) => ({
        id: `TEAM_${SIDE_LABELS[idx]}`,
        playerIds: side.map(p => p.id).filter(Boolean)
    }));

    // Remove old format fields if present
    delete match.sides;
    delete match.teamA;
    delete match.teamB;

    // Round/slot retag — only ever SETS values; Firestore merge:true cannot
    // persist a deletion, so there is deliberately no "untag" option.
    {
        const roundInput = document.getElementById('editMatchRoundInput');
        const slotSelect = document.getElementById('editMatchSlotSelect');
        if (roundInput && roundInput.value.trim() !== '') {
            match.roundNumber = parseInt(roundInput.value, 10);
        }
        if (match.isChallenge === true) {
            // Re-tag which of the 4 concurrent challenge slots this
            // challenge runs in (see _populateEditMatchSlotOptions).
            if (slotSelect && ADMIN_CHALLENGE_SLOT_IDS.includes(slotSelect.value)) {
                match.slot = slotSelect.value;
            }
        } else if (slotSelect && (slotSelect.value === '1' || slotSelect.value === '2')) {
            match.slot = parseInt(slotSelect.value, 10);
        }
    }

    await saveGameState(triggerBtn);
    window.logAction?.('match_details_edited', 'match', {
        matchId: match.id, matchNumber: match.matchNumber,
        game: match.game, format: playType,
        sides: match.teams.map(t => ({ id: t.id, playerIds: t.playerIds }))
    }, { matchEntry: prevMatchSnapshot });
    closeEditMatchModal();
    showStatus('Match updated successfully', 'success');
}

/**
 * Close the edit match modal
 */
function closeEditMatchModal() {
    document.getElementById('editMatchModal').classList.remove('active');
    editMatchState = {
        gameId: null,
        game: '',
        sides: [],
        isChallenge: false
    };
}

// generateSuggestedMatches() — the old "Auto" button — now lives in
// match-dialog.js: it opens the match pop-up and Auto-fills it.

/**
 * Build modal content for 3v3+2v2 split format match
 */
function buildSplitFormatModal(result, gameName) {
    const match3v3 = result.matches[0];
    const match2v2 = result.matches[1];

    // Build 3v3 players
    const match3v3SideA = match3v3.teams[0].players.map(p => {
        const color = p.originalTeamColor || getTeamColor(p.originalTeamId) || '#666';
        const splitBadge = p.isSplit ? '<span class="split-badge">SPLIT</span>' : '';
        return `<div class="auto-match-player small" style="--player-color: ${color}">
            <span class="player-name">${escapeHtml(p.name)}</span>
            ${splitBadge}
        </div>`;
    }).join('');

    const match3v3SideB = match3v3.teams[1].players.map(p => {
        const color = p.originalTeamColor || getTeamColor(p.originalTeamId) || '#666';
        const splitBadge = p.isSplit ? '<span class="split-badge">SPLIT</span>' : '';
        return `<div class="auto-match-player small" style="--player-color: ${color}">
            <span class="player-name">${escapeHtml(p.name)}</span>
            ${splitBadge}
        </div>`;
    }).join('');

    // Build 2v2 players
    const match2v2SideA = match2v2.teams[0].players.map(p => {
        const color = p.originalTeamColor || getTeamColor(p.originalTeamId) || '#666';
        return `<div class="auto-match-player small" style="--player-color: ${color}">
            <span class="player-name">${escapeHtml(p.name)}</span>
        </div>`;
    }).join('');

    const match2v2SideB = match2v2.teams[1].players.map(p => {
        const color = p.originalTeamColor || getTeamColor(p.originalTeamId) || '#666';
        return `<div class="auto-match-player small" style="--player-color: ${color}">
            <span class="player-name">${escapeHtml(p.name)}</span>
        </div>`;
    }).join('');

    // Build balance stats display
    const balanceInfo = result.balanceStats ? buildBalanceInfo(result.balanceStats) : '';
    const splitInfo = result.splitStats ? buildSplitInfo(result.splitStats) : '';

    return `
        <h4>Auto-Generated Matches (Simultaneous)</h4>
        <div class="auto-match-header">
            <span class="rotation-badge">Match #${result.rotationInfo?.totalGenerated || '?'}</span>
            <span class="format-badge">${result.format}</span>
            <span class="simultaneous-badge">2 MATCHES</span>
        </div>
        <div class="auto-match-game">
            <span class="game-name">${gameName}</span>
            <span class="play-type">${result.format}</span>
        </div>

        <div class="split-format-matches">
            <div class="split-match-block">
                <div class="match-label">3v3 Match</div>
                <div class="auto-match-sides compact">
                    <div class="auto-match-side">
                        <div class="side-label">A</div>
                        <div class="side-players">${match3v3SideA}</div>
                    </div>
                    <div class="auto-match-vs">VS</div>
                    <div class="auto-match-side">
                        <div class="side-label">B</div>
                        <div class="side-players">${match3v3SideB}</div>
                    </div>
                </div>
            </div>
            <div class="split-match-block">
                <div class="match-label">2v2 Match</div>
                <div class="auto-match-sides compact">
                    <div class="auto-match-side">
                        <div class="side-label">A</div>
                        <div class="side-players">${match2v2SideA}</div>
                    </div>
                    <div class="auto-match-vs">VS</div>
                    <div class="auto-match-side">
                        <div class="side-label">B</div>
                        <div class="side-players">${match2v2SideB}</div>
                    </div>
                </div>
            </div>
        </div>

        <div class="auto-match-info">
            <div class="split-info">${result.splitDescription}</div>
            ${balanceInfo}
            ${splitInfo}
        </div>

        <div class="auto-match-actions dialog-footer">
            <button class="btn primary" onclick="confirmAutoMatch()">Add Both to Queue</button>
            <button class="btn secondary" onclick="closeAutoMatchModal()">Cancel</button>
        </div>
    `;
}

/**
 * Build balance statistics info display
 */
function buildBalanceInfo(stats) {
    if (!stats) return '';

    const withRange = stats.with?.range ?? 0;
    const againstRange = stats.against?.range ?? 0;
    const isBalanced = withRange <= 2 && againstRange <= 2;

    const statusClass = isBalanced ? 'good' : 'warn';
    const statusIcon = isBalanced ? ICON_SVGS.check : ICON_SVGS.triangleAlert;

    return `
        <div class="balance-info ${statusClass}">
            ${statusIcon} Balance: W±${withRange} A±${againstRange}
        </div>
    `;
}

/**
 * Build split distribution info display
 */
function buildSplitInfo(stats) {
    if (!stats || !stats.splitCounts) return '';

    const counts = Object.entries(stats.splitCounts)
        .map(([teamId, count]) => `T${teamId}:${count}`)
        .join(' ');

    return `
        <div class="fairness-note">
            Splits: ${counts} (range: ${stats.range})
        </div>
    `;
}

/**
 * Confirm and add the auto-generated match(es) to queue
 * Handles both single 5v5 matches and 3v3+2v2 simultaneous match pairs
 */
async function confirmAutoMatch() {
    if (_asyncBusy) return;
    _asyncBusy = true;
    try {
    if (!pendingAutoMatch) {
        showStatus('No pending match', 'error');
        closeAutoMatchModal();
        return;
    }

    const { result, gameName } = pendingAutoMatch;

    gameState.gameQueue = gameState.gameQueue || [];

    const addedMatches = [];

    // Add each match from the result (1 for 5v5, 2 for 3v3+2v2)
    // Compute the base number once — getNextMatchNumber() reads from
    // gameState.gameQueue, which isn't updated until after this loop, so
    // calling it per-iteration would stamp every entry in a multi-match
    // batch (e.g. a 3v3+2v2 split) with the same duplicate number (bug #2).
    const baseMatchNumber = getNextMatchNumber();
    for (let i = 0; i < result.matches.length; i++) {
        const match = result.matches[i];
        const matchNumber = baseMatchNumber + i;

        // Create the queue entry
        const queueEntry = {
            id: Date.now() + i, // Ensure unique IDs for simultaneous matches
            matchNumber: matchNumber,
            game: result.gameId,
            playType: match.format,
            teams: [
                {
                    id: 'TEAM_A',
                    name: 'TEAM A',
                    players: match.teams[0].players,
                    fullTeams: match.teams[0].fullTeams,
                    fullTeamNames: match.teams[0].fullTeamNames
                },
                {
                    id: 'TEAM_B',
                    name: 'TEAM B',
                    players: match.teams[1].players,
                    fullTeams: match.teams[1].fullTeams,
                    fullTeamNames: match.teams[1].fullTeamNames
                }
            ],
            splitTeamId: match.splitTeamId || null,
            splitTeamName: match.splitTeamName || null,
            isSimultaneous: match.isSimultaneous || false,
            status: 'pending',
            createdAt: new Date().toISOString(),
            autoGenerated: true
        };

        addedMatches.push({ entry: queueEntry, number: matchNumber, format: match.format });
    }

    // Assign Discord channels + lobby creators to the batch, then push
    assignDiscordAndLobby(addedMatches.map(m => m.entry));
    addedMatches.forEach(m => gameState.gameQueue.push(m.entry));


    await saveGameState();

    // Build success message
    let statusMessage;
    if (addedMatches.length === 1) {
        statusMessage = `Match #${addedMatches[0].number} (${addedMatches[0].format}) added! ${result.splitDescription}`;
    } else {
        const matchNums = addedMatches.map(m => `#${m.number}`).join(' & ');
        statusMessage = `Matches ${matchNums} added! (${result.format}) ${result.splitDescription}`;
    }

    showStatus(statusMessage, 'success');
    closeAutoMatchModal();
    } finally { _asyncBusy = false; }
}

/**
 * Close the auto match modal
 */
function closeAutoMatchModal() {
    // The auto-match preview lives in the match pop-up (#autoMatchContent
    // inside #matchDialog, closed by match-dialog.js); only the pending
    // suggestion needs clearing here.
    pendingAutoMatch = null;
}

// =============================================================================
// MATCH QUEUE
// =============================================================================

/**
 * Shared onclick handler for both queue-item template branches (break and
 * regular match). The card itself opens the quick-confirm modal on tap, but
 * a tap on the drag-handle is reserved for the tap-to-select reorder path
 * (setupQueueTapToSelect) and native drag, so it must not also open the
 * modal. Previously this guard was duplicated inline in each branch's
 * onclick attribute; centralized here so there's one place to fix it.
 */
/**
 * "Tiimi 1 + Tiimi 3 vs Tiimi 2 + Tiimi 4 (split: Tiimi 5)" from the
 * players actually on each side, so it works for every stored shape.
 */
function queueTeamsSummary(game) {
    const sides = (game.teams || game.sides || []).map(team => {
        const counts = new Map();
        getMatchTeamPlayers(team).forEach(p => {
            const id = String(p.originalTeamId ?? p.teamId);
            counts.set(id, (counts.get(id) || 0) + 1);
        });
        return counts;
    });
    if (sides.length < 2) return '';
    // Owner's rule (2026-12-05): a full team against a full team is rare, so
    // who plays whom is told with the player names, each in its team colour.
    const rawSides = (game.teams || game.sides || []);
    const side = (team) => {
        const players = getMatchTeamPlayers(team).filter(p => p && p.name);
        if (players.length === 0) return '&mdash;';
        if (typeof TeamNameColors !== 'undefined') return TeamNameColors.playersHtml(players, gameState?.teams);
        return players.map(p => escapeHtml(p.name)).join(', ');
    };
    return `${side(rawSides[0])} <span class="queue-vs">vs</span> ${side(rawSides[1])}`;
}

const _expandedQueueRows = new Set();

/** ▾ on a queue row shows that match's player list. */
function toggleQueueRowDetails(gameId, event) {
    event?.stopPropagation();
    if (_expandedQueueRows.has(gameId)) _expandedQueueRows.delete(gameId);
    else _expandedQueueRows.add(gameId);
    // The adapter adds the NEXT badge (.next-up) after a full updateDisplay;
    // carry it across this local re-render instead of running all of that.
    const nextUp = new Set([...document.querySelectorAll('#matchQueue .queue-item.next-up')].map(el => el.dataset.queueId));
    renderMatchQueue();
    document.querySelectorAll('#matchQueue .queue-item').forEach(el => {
        if (nextUp.has(el.dataset.queueId)) el.classList.add('next-up');
    });
}

function handleQueueItemClick(event, queueId) {
    if (event.target.closest('.drag-handle')) return;
    openQuickConfirm(queueId);
}

function renderMatchQueue() {
    const container = document.getElementById('matchQueue');
    const countEl = document.getElementById('queueCount');

    // Get all non-completed games
    const allGames = (gameState?.gameQueue || []).filter(g =>
        g.status !== 'completed'
    );

    // Split into ongoing and queued
    const ongoingGames = allGames.filter(g => g.status === 'ongoing');
    const queuedGames = allGames.filter(g =>
        g.status === 'pending' || g.status === undefined || g.status === 'queued'
    );

    const curRound = gameState?.currentPhase?.roundNumber;
    const isFutureRound = g => !g.isBreak && curRound !== undefined &&
        g.roundNumber !== undefined && g.roundNumber > curRound;

    // The queue is for planning: only entries that haven't started. Live
    // matches are run from their Match/Challenge card in the Live panel
    // (result, edit, back to queue); live breaks from the ongoing list.
    if (curRound !== undefined) {
        const thisRound = queuedGames.filter(g => !isFutureRound(g)).length;
        countEl.textContent = `${thisRound} now · ${queuedGames.length} total`;
    } else {
        countEl.textContent = queuedGames.length;
    }

    const allToRender = queuedGames;

    if (allToRender.length === 0) {
        container.innerHTML = '<p class="queue-empty">No matches in queue</p>';
        // Re-run the tap-to-select listener lifecycle (abort + recreate)
        // here too, same as the non-empty path below -- keeps the abort
        // controller in sync with what's actually in the DOM even though an
        // empty queue has nothing to arm today.
        setupQueueTapToSelect();
        return;
    }

    container.innerHTML = allToRender.map((game) => {
        const isOngoing = game.status === 'ongoing';
        const isBreak = game.isBreak === true;

        // Break entries get simplified rendering
        if (isBreak) {
            const breakDef = BREAK_TYPES[game.breakType] || { label: game.breakLabel || 'Break', emoji: ICON_SVGS.pause };
            return `
                <div class="queue-item ${isOngoing ? 'ongoing' : ''} break"
                     draggable="${!isOngoing}"
                     data-queue-id="${game.id}"
                     onclick="handleQueueItemClick(event, ${game.id})"
                     ondragstart="dragQueueItem(event, ${game.id})"
                     ondragover="allowQueueDrop(event)"
                     ondragleave="leaveQueueDrop(event)"
                     ondrop="dropQueueItem(event, ${game.id})"
                     ondragend="endQueueDrag(event)">
                    <span class="drag-handle" title="${isOngoing ? 'Ongoing matches can\'t be reordered' : 'Drag to reorder, or tap this handle and another to swap'}">${isOngoing ? ICON_SVGS.play : ICON_SVGS.menu}</span>
                    <div class="game-info">
                        <div class="game-type-row">
                            <div class="game-type"><span class="break-badge">BREAK</span>${breakDef.emoji} ${breakDef.label}</div>
                            <div class="match-actions">
                                ${!isOngoing ? `<button class="start-btn" onclick="event.stopPropagation(); startMatch(${game.id})" title="Start break" aria-label="Start break">${ICON_SVGS.play}</button>` : ''}
                                ${!isOngoing ? `<button class="move-top-btn" onclick="event.stopPropagation(); moveMatchToTop(${game.id})" title="Play next" aria-label="Play next">${ICON_SVGS.arrowUpToLine}</button>` : ''}
                                <button class="delete-btn" onclick="event.stopPropagation(); removeFromQueue(${game.id})" title="Remove from queue" aria-label="Remove from queue">${ICON_SVGS.x}</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }

        // Extract teams - handle various data formats
        const teams = game.teams || game.sides || [];

        // Build player display with colors (similar to view.html)
        // Supports both old format (players) and new format (playerIds)
        const matchupHtml = teams.map((team, tIdx) => {
            const players = getMatchTeamPlayers(team);

            // Render each player with their individual team color
            const playersHtml = players.map(p => {
                const name = p.name || 'Unknown';
                const color = p.teamColor || p.originalTeamColor || getTeamColor(p.teamId || p.originalTeamId) || '#666';
                const teamName = p.teamName || p.originalTeamName || '';
                return `<span class="queue-player" style="--player-color: ${color}" title="${teamName}">${name}</span>`;
            }).join('');

            // Wrap team players in a container
            const teamBox = `<div class="queue-team">${playersHtml}</div>`;
            const vs = tIdx < teams.length - 1 ? '<span class="queue-vs">VS</span>' : '';
            return teamBox + vs;
        }).join('');

        // Fallback for old format
        let fallbackMatchup = '';
        if (teams.length === 0 && game.teamA && game.teamB) {
            fallbackMatchup = `${game.teamA.name || game.teamA} vs ${game.teamB.name || game.teamB}`;
        }

        const gameName = getGameDisplayName(game.game || game.gameType || 'Unknown');
        const playType = game.playType || game.format || '';
        const isChallenge = game.isChallenge === true;
        // Use persistent match number instead of queue position
        const matchNumber = game.matchNumber ? `#${game.matchNumber} ` : '';
        // Challenge badge HTML
        const challengeBadge = isChallenge ? '<span class="challenge-badge">CHALLENGE</span>' : '';

        // Round/slot tag badge — makes the phase system's invisible tagging
        // visible (this is what every slot gate actually keys off of).
        let tagBadge = '';
        if (game.isChallenge === true) {
            // Up to 4 challenges can be in flight at once now — show WHICH
            // one, same as regular matches show ·M1/·M2. Legacy 'challenge'
            // (pre-4-slot) or no tag at all reads as slot 1.
            const n = /^challenge([1-4])$/.exec(String(game.slot || ''))?.[1] || '1';
            tagBadge = `<span class="tag-badge" title="Challenge slot">C${n}</span>`;
        } else if (game.roundNumber === undefined && game.slot === undefined) {
            tagBadge = '<span class="tag-badge tag-untagged" title="No round/slot tag — counts for either slot this round">R?</span>';
        } else {
            tagBadge = `<span class="tag-badge" title="Round / match slot tag">R${game.roundNumber !== undefined ? game.roundNumber : '?'}${game.slot !== undefined ? '·M' + game.slot : ''}</span>`;
        }

        const expanded = _expandedQueueRows.has(game.id);
        return `
            <div class="queue-item queue-row ${isOngoing ? 'ongoing' : ''} ${isChallenge ? 'challenge' : ''}${isFutureRound(game) ? ' future-round' : ''}${expanded ? ' expanded' : ''}"
                 draggable="${!isOngoing}"
                 data-queue-id="${game.id}"
                 onclick="handleQueueItemClick(event, ${game.id})"
                 ondragstart="dragQueueItem(event, ${game.id})"
                 ondragover="allowQueueDrop(event)"
                 ondragleave="leaveQueueDrop(event)"
                 ondrop="dropQueueItem(event, ${game.id})"
                 ondragend="endQueueDrag(event)">
                <span class="drag-handle" title="${isOngoing ? 'Ongoing matches can\'t be reordered' : 'Drag to reorder, or tap this handle and another to swap'}">${isOngoing ? ICON_SVGS.play : ICON_SVGS.menu}</span>
                <div class="queue-row-main">
                    <div class="queue-row-title">${tagBadge}${challengeBadge}<span class="queue-row-game" title="${escapeHtml(gameName)}">${matchNumber}${escapeHtml(gameName)}${playType ? ' (' + playType + ')' : ''}</span></div>
                    <div class="queue-row-teams">${queueTeamsSummary(game) || fallbackMatchup || 'TBD'}</div>
                    ${expanded ? `<div class="matchup-players">${matchupHtml}</div>` : ''}
                </div>
                <div class="match-actions">
                    <button class="expand-btn" onclick="toggleQueueRowDetails(${game.id}, event)" title="${expanded ? 'Hide players' : 'Show players'}">${expanded ? '&#x25B4;' : '&#x25BE;'}</button>
                    ${!isOngoing ? `<button class="edit-btn" onclick="event.stopPropagation(); openEditMatchModal(${game.id})" title="Edit match" aria-label="Edit match">${ICON_SVGS.settings}</button>` : ''}
                    ${!isOngoing ? `<button class="move-top-btn" onclick="event.stopPropagation(); moveMatchToTop(${game.id})" title="Play next" aria-label="Play next">${ICON_SVGS.arrowUpToLine}</button>` : ''}
                    <button class="delete-btn" onclick="event.stopPropagation(); removeFromQueue(${game.id})" title="Remove from queue" aria-label="Remove from queue">${ICON_SVGS.x}</button>
                </div>
            </div>
        `;
    }).join('');

    setupQueueTapToSelect();
}

/**
 * Set up the tap-to-select alternate path for match-queue reordering.
 * Sits alongside the native HTML5 drag-and-drop above (dragQueueItem /
 * allowQueueDrop / dropQueueItem) — not a replacement — for devices where
 * native drag events never fire (iOS/iPadOS Safari).
 *
 * The tap target is deliberately scoped to the `.drag-handle` icon, not the
 * whole `.queue-item` card: the card itself already has a click handler
 * (openQuickConfirm) that opens the result-confirm modal, so treating the
 * entire card as tappable-to-arm would fire both interactions on every tap.
 * The handle is the natural, unambiguous control here — it already reads as
 * "the grab point" for reordering (native drag also grabs from anywhere on
 * the card, but this is the icon that visually signals it). Tapping
 * elsewhere on a card keeps its existing behaviour untouched (see the
 * shared handleQueueItemClick() guard used by each card's onclick).
 *
 * Ongoing matches can't be reordered (mirrors `draggable="${!isOngoing}"`
 * on the native path). Their handles are excluded from the itemSelector
 * string via `:not(.ongoing)`, and isValidTarget re-checks the same
 * exclusion as a second layer, so a future change to the selector or DOM
 * structure can't silently break the guard.
 */
let _queueTapAbort = null;

function setupQueueTapToSelect() {
    if (_queueTapAbort) _queueTapAbort.abort();
    _queueTapAbort = new AbortController();
    const signal = _queueTapAbort.signal;

    const container = document.getElementById('matchQueue');
    const getQueueId = (handleEl) => {
        const item = handleEl.closest('.queue-item');
        return item ? parseInt(item.dataset.queueId, 10) : null;
    };

    // Ongoing matches are excluded from reordering primarily via the
    // ':not(.ongoing)' clause in itemSelector below, matching the native
    // drag path's `draggable="${!isOngoing}"`. isValidTarget re-checks the
    // same exclusion as a second layer of defense -- if the selector string
    // or DOM structure ever drifts, this still refuses to complete a
    // placement involving an ongoing match instead of silently allowing it.
    const isReorderable = (handleEl) => {
        const item = handleEl.closest('.queue-item');
        return !!item && !item.classList.contains('ongoing');
    };

    setupTapToSelect({
        container,
        itemSelector: '.queue-item:not(.ongoing) .drag-handle',
        getKey: getQueueId,
        isValidTarget: (targetEl, sourceEl) => isReorderable(targetEl) && isReorderable(sourceEl),
        onSelect: (sourceEl, targetEl) => {
            const draggedId = getQueueId(sourceEl);
            const targetId = getQueueId(targetEl);
            reorderQueueItems(draggedId, targetId);
        },
        selectedClass: 'tap-armed',
        signal,
    });
}

/**
 * Get current player name by looking up their ID in the team roster
 * This allows player name changes to reflect in the match queue
 * Falls back to stored name if player not found
 */
function getPlayerCurrentName(player) {
    if (!player) return 'Unknown';

    // If player has an ID, try to look up current name from team roster
    if (player.id && player.originalTeamId && gameState?.teams) {
        const team = gameState.teams.find(t => t.id === player.originalTeamId);
        if (team && team.players) {
            const currentPlayer = team.players.find(p =>
                p.id === player.id || (p.id && p.id === player.id)
            );
            if (currentPlayer && currentPlayer.name) {
                return currentPlayer.name;
            }
        }
    }

    // Fallback to stored name
    return player.name || 'Unknown';
}

function dragQueueItem(event, gameId) {
    draggedQueueId = gameId;
    // Find the queue-item element (event.target might be a child element)
    const queueItem = event.target.closest('.queue-item');
    if (queueItem) {
        queueItem.classList.add('dragging');
    }
    event.dataTransfer.effectAllowed = 'move';
}

function allowQueueDrop(event) {
    event.preventDefault();
    const item = event.currentTarget;
    if (parseInt(item.dataset.queueId) !== draggedQueueId) {
        item.classList.add('drag-over');
    }
}

function leaveQueueDrop(event) {
    event.currentTarget.classList.remove('drag-over');
}

function endQueueDrag(event) {
    // Find the queue-item element (event.target might be a child element)
    const queueItem = event.target.closest('.queue-item');
    if (queueItem) {
        queueItem.classList.remove('dragging');
    }
    draggedQueueId = null;

    // Clean up all drag-over classes
    document.querySelectorAll('.queue-item.drag-over').forEach(el => {
        el.classList.remove('drag-over');
    });
}

async function dropQueueItem(event, targetId) {
    event.preventDefault();
    event.currentTarget.classList.remove('drag-over');

    if (draggedQueueId === targetId) return;
    await reorderQueueItems(draggedQueueId, targetId);
}

/**
 * Move `draggedId`'s queue entry to sit at `targetId`'s position among the
 * pending (reorderable) games, preserving ongoing/completed games untouched.
 * Shared by both interaction paths on the match queue: native drag-and-drop
 * (dropQueueItem) and the tap-to-select alternate path
 * (setupQueueTapToSelect) — one reorder implementation, two ways to trigger
 * it.
 */
async function reorderQueueItems(draggedId, targetId) {
    if (draggedId === targetId || draggedId === null || targetId === null) return;

    const queue = gameState.gameQueue || [];
    const ongoingGames = queue.filter(g => g.status === 'ongoing');
    const pendingGames = queue.filter(g => g.status === 'pending' || g.status === undefined || g.status === 'queued');
    const completedGames = queue.filter(g => g.status === 'completed');

    const draggedIndex = pendingGames.findIndex(g => g.id === draggedId);
    const targetIndex = pendingGames.findIndex(g => g.id === targetId);

    if (draggedIndex === -1 || targetIndex === -1) return;

    // Reorder only pending games
    const [draggedGame] = pendingGames.splice(draggedIndex, 1);
    pendingGames.splice(targetIndex, 0, draggedGame);

    // Rebuild queue - preserve ongoing games!
    gameState.gameQueue = [...ongoingGames, ...pendingGames, ...completedGames];

    await saveGameState();
    showStatus('Queue reordered', 'success');
}

async function moveMatchToTop(gameId) {
    if (_asyncBusy) return;
    _asyncBusy = true;
    try {
        const queue = gameState.gameQueue || [];
        const ongoingGames = queue.filter(g => g.status === 'ongoing');
        const pendingGames = queue.filter(g => g.status === 'pending' || g.status === undefined || g.status === 'queued');
        const completedGames = queue.filter(g => g.status === 'completed');

        const idx = pendingGames.findIndex(g => g.id === gameId);
        if (idx <= 0) return; // Already first or not found

        const [match] = pendingGames.splice(idx, 1);
        pendingGames.unshift(match);

        // Bind the queue-jumped match to whichever slot the TD is currently
        // targeting, the same way slot-tagging-on-creation does (see
        // admin-improved-adapter.js's _tagNewQueueEntries / _computeCurrentSlot).
        // Otherwise an untagged (or wrongly-tagged) match can surface as
        // "Next up" on whichever slot's card happens to read from the shared
        // pending pool (_belongsToCurrentSlot / _pendingSlotMatches), not
        // necessarily the slot the TD meant it for.
        const targetSlot = window.getTargetMatchSlot?.();
        if (targetSlot && targetSlot.slot !== null && targetSlot.slot !== undefined) {
            match.roundNumber = targetSlot.roundNumber;
            // Challenges already carry their own challenge1-4 slot tag from
            // creation (see confirmChallengeSetup/getNextFreeChallengeSlot)
            // — preserve it rather than collapsing it back to the generic
            // 'challenge' pseudo-slot admin-improved-adapter.js's
            // getTargetMatchSlot() returns. Only a challenge with no slot
            // tag at all falls back, and it falls back to the same free-slot
            // lookup creation uses (not the flat legacy alias), so a
            // queue-jumped untagged challenge still lands on its own
            // independent slot instead of piling onto challenge1.
            if (match.isChallenge) {
                match.slot = match.slot || getNextFreeChallengeSlot() || 'challenge1';
            } else {
                match.slot = targetSlot.slot;
            }
        }

        gameState.gameQueue = [...ongoingGames, ...pendingGames, ...completedGames];
        await saveGameState();
        showStatus('Match moved to play next', 'success');
    } finally { _asyncBusy = false; }
}

async function removeFromQueue(gameId) {
    if (!confirm('Remove this match from the queue?')) return;

    const removed = (gameState.gameQueue || []).find(g => g.id === gameId);
    const removedSnapshot = removed ? JSON.parse(JSON.stringify(removed)) : null;
    gameState.gameQueue = (gameState.gameQueue || []).filter(g => g.id !== gameId);
    await saveGameState();
    window.logAction?.('match_removed', 'match', {
        matchId: gameId, matchNumber: removed?.matchNumber,
        game: removed?.game
    }, { removedEntry: removedSnapshot });
    showStatus('Match removed from queue', 'success');
}

/**
 * Deliberately dismiss a pending hex placement (team absent / declined).
 * The alternative — force-advancing past the gate — leaves the win queued
 * forever, where it re-gates a future round's placement phase.
 * pendingHexWins is the accessor over gameState.pendingHexWins.
 *
 * Same shape as adjustTeamPoints()'s transaction (bug #5a) -- a
 * whole-object saveGameState() here can race the real-time snapshot
 * listener's in-place Object.assign and silently drop the waive. The
 * transaction re-reads pendingHexWins fresh immediately before writing.
 * See docs/superpowers/specs/2026-08-10-atomic-array-writes-design.md.
 */
async function waivePendingHexWin(matchNumber, teamId) {
    if (!currentTournamentId) return;

    const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
    let updatedWins = null;
    let teamName = `Team ${teamId}`;
    let found = false;
    try {
        await window.firebaseDB.runTransaction(async (transaction) => {
            const doc = await transaction.get(tournamentRef);
            const wins = (doc.data() || {}).pendingHexWins || [];
            const win = wins.find(w => w.matchNumber === matchNumber);
            if (!win) return;
            const idx = (win.teamIds || []).findIndex(id => String(id) === String(teamId));
            if (idx === -1) return;
            teamName = (win.teamNames && win.teamNames[idx]) || teamName;
            win.teamIds.splice(idx, 1);
            if (win.teamNames) win.teamNames.splice(idx, 1);
            const filtered = wins.filter(w => w.teamIds.length > 0);
            transaction.update(tournamentRef, { pendingHexWins: filtered });
            updatedWins = filtered;
            found = true;
        });
    } catch (error) {
        console.error('Error waiving pending hex win:', error);
        showStatus('Error saving to Firebase', 'error');
        return;
    }

    if (!found) return;
    gameState.pendingHexWins = updatedWins;
    logEvent('hex_win_waived', {
        matchNumber, teamId, teamName,
        message: `Hex placement waived for ${teamName} (match #${matchNumber})`
    });
    window.logAction?.('hex_win_waived', 'board', {
        matchNumber, teamId, teamName
    });
    showStatus(`Hex placement waived for ${teamName}.`, 'info');
    if (typeof updatePendingHexNotification === 'function') updatePendingHexNotification();
    if (typeof updateDisplay === 'function') updateDisplay();
}
window.waivePendingHexWin = waivePendingHexWin;

// =============================================================================
// RESULT CONFIRMATION
// =============================================================================


/**
 * Render ongoing matches section
 * Supports multiple teams (2v2v2, etc.)
 */
function renderOngoingMatches() {
    const container = document.getElementById('ongoingMatchesList');
    if (!container) return;

    // Live matches on a Match/Challenge card are run from that card. This
    // list keeps live breaks, plus any live match that is on no card (only
    // possible after a forced phase change) so it can still be resolved.
    const ongoing = (gameState?.gameQueue || []).filter(g =>
        g.status === 'ongoing' && !(window.isOnFlowCard?.(g)));

    if (ongoing.length === 0) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = ongoing.map(game => {
        const isBreak = game.isBreak === true;

        // Break entries get simplified rendering with a Done button
        if (isBreak) {
            const breakDef = BREAK_TYPES[game.breakType] || { label: game.breakLabel || 'Break', emoji: ICON_SVGS.pause };
            return `
                <div class="ongoing-match break" onclick="openQuickConfirm(${game.id})">
                    <div class="ongoing-game-name"><span class="break-badge">BREAK</span> ${breakDef.emoji} ${breakDef.label}</div>
                    <div class="ongoing-actions">
                        <button class="btn team-win-btn" onclick="event.stopPropagation(); completeBreak(${game.id})">Done</button>
                    </div>
                </div>
            `;
        }

        const teams = game.teams || [];
        const gameName = getGameDisplayName(game.game || game.gameType);
        const matchNumDisplay = game.matchNumber ? `#${game.matchNumber} ` : '';
        const isChallenge = game.isChallenge === true;
        // Up to 4 challenges can be ongoing at once now — show which slot,
        // same as the queue list's C1-C4 tag badge (see renderQueue()).
        const challengeSlotNum = isChallenge
            ? (/^challenge([1-4])$/.exec(String(game.slot || ''))?.[1] || '1')
            : null;
        const challengeBadge = isChallenge
            ? `<span class="challenge-badge">CHALLENGE ${challengeSlotNum}</span> `
            : '';

        // Build team names display (supports both old players and new playerIds format)
        const teamNamesHtml = teams.map((team, idx) => {
            const label = SIDE_LABELS[idx] || (idx + 1);
            const players = getMatchTeamPlayers(team);
            let names = `Team ${label}`;
            if (players.length > 0) {
                names = players.map(p => p.name || 'Unknown').join(', ');
            } else if (team.name) {
                names = team.name;
            }
            return `<span class="ongoing-team">${names}</span>`;
        }).join('<span class="ongoing-vs">vs</span>');

        // Build quick win buttons for each team
        const winButtonsHtml = teams.map((_, idx) => {
            const label = SIDE_LABELS[idx] || (idx + 1);
            return `<button class="btn team-win-btn" onclick="event.stopPropagation(); quickConfirmResult(${game.id}, ${idx})">${label} Wins</button>`;
        }).join('');

        return `
            <div class="ongoing-match ${isChallenge ? 'challenge' : ''}" onclick="openQuickConfirm(${game.id})">
                <div class="ongoing-game-name">${challengeBadge}${matchNumDisplay}${gameName}</div>
                <div class="modal-hint ongoing-offflow-note">Live, but not on a Match card (a phase was forced past it). Record its result or move it back to the queue.</div>
                <div class="ongoing-teams">${teamNamesHtml}</div>
                <div class="ongoing-actions">${winButtonsHtml}</div>
            </div>
        `;
    }).join('');
}

/**
 * Start a match (move from queue to ongoing)
 */
async function startMatch(gameId) {
    if (_asyncBusy) return;
    _asyncBusy = true;
    try {
    const game = (gameState?.gameQueue || []).find(g => g.id === gameId);
    if (!game) {
        showStatus('Match not found', 'error');
        return;
    }

    game.status = 'ongoing';
    game.startedAt = new Date().toISOString();

    await saveGameState();

    // Log match start event
    const gameName = getGameDisplayName(game.game || game.gameType);
    const matchNum = game.matchNumber ? `#${game.matchNumber}` : '';
    logEvent('match_start', {
        gameName: gameName,
        matchNumber: game.matchNumber,
        playType: game.playType,
        isChallenge: game.isChallenge || false,
        message: `${matchNum} ${gameName} started`
    });
    window.logAction?.('match_started', 'match', {
        matchId: game.id, matchNumber: game.matchNumber,
        game: game.game, gameName, playType: game.playType,
        isChallenge: game.isChallenge || false
    }, { matchId: game.id, status: 'pending', startedAt: null });

    showStatus('Match started!', 'success');
    } finally { _asyncBusy = false; }
}

/**
 * Open quick confirm popup for a match
 * Supports any number of teams (2v2, 2v2v2, etc.)
 */
function openQuickConfirm(gameId) {
    const game = (gameState?.gameQueue || []).find(g => g.id === gameId);
    if (!game) return;

    selectedQueuedGame = game;

    // Break entries get a simplified confirm modal
    if (game.isBreak === true) {
        const breakDef = BREAK_TYPES[game.breakType] || { label: game.breakLabel || 'Break', emoji: ICON_SVGS.pause };
        const isOngoing = game.status === 'ongoing';
        const modal = document.getElementById('resultConfirmModal');
        const content = document.getElementById('resultConfirmContent');

        content.innerHTML = `
            <h4>${isOngoing ? 'Complete Break' : 'Start Break'}</h4>
            <div class="confirm-game-name"><span class="break-badge" style="margin-right: 8px;">BREAK</span>${breakDef.emoji} ${breakDef.label}</div>

            <div class="confirm-actions dialog-footer">
                ${isOngoing
                    ? `<button class="btn primary" onclick="completeBreak(${gameId})">Break Over</button>`
                    : `<button class="btn primary" onclick="startMatch(${gameId}); closeResultConfirm();">Start Break</button>`
                }
                <button class="btn secondary" onclick="closeResultConfirm()">Cancel</button>
            </div>
        `;

        modal.classList.add('active');
        return;
    }

    const gameName = getGameDisplayName(game.game || game.gameType);
    const isOngoing = game.status === 'ongoing';
    const isChallenge = game.isChallenge === true;
    const teams = game.teams || [];

    // Default team colors
    const defaultColors = [
        'var(--accent-danger)',
        'var(--accent-primary)',
        '#2e9158',
        '#f7ba32',
        '#9b59b6'
    ];

    // Build team cards (supports both old players and new playerIds format)
    const teamCardsHtml = teams.map((team, idx) => {
        const label = SIDE_LABELS[idx] || (idx + 1);
        const players = getMatchTeamPlayers(team);
        let teamNames = `Team ${label}`;
        let primaryColor = defaultColors[idx] || 'var(--text-secondary)';
        let borderStyle = '';
        let buttonStyle = '';

        if (players.length > 0) {
            teamNames = players.map(p => p.name || 'Unknown').join(', ');

            // Count players per original team for proportional coloring
            const teamColorCounts = {};
            players.forEach(p => {
                const teamId = p.teamId || p.originalTeamId;
                const color = p.teamColor || p.originalTeamColor || defaultColors[idx];
                if (teamId) {
                    if (!teamColorCounts[teamId]) {
                        teamColorCounts[teamId] = { color: color, count: 0 };
                    }
                    teamColorCounts[teamId].count++;
                }
            });

            const colorEntries = Object.values(teamColorCounts);

            if (colorEntries.length === 1) {
                // Single team - solid color
                primaryColor = colorEntries[0].color;
                borderStyle = `border-color: ${primaryColor}`;
                buttonStyle = `background: ${primaryColor}`;
            } else if (colorEntries.length > 1) {
                // Multiple teams - create gradient
                const totalPlayers = players.length;
                let gradientStops = [];
                let currentPercent = 0;

                colorEntries.forEach((entry, i) => {
                    const percent = (entry.count / totalPlayers) * 100;
                    gradientStops.push(`${entry.color} ${currentPercent}%`);
                    gradientStops.push(`${entry.color} ${currentPercent + percent}%`);
                    currentPercent += percent;
                });

                const gradient = `linear-gradient(135deg, ${gradientStops.join(', ')})`;
                borderStyle = `border-image: ${gradient} 1`;
                buttonStyle = `background: ${gradient}`;
                primaryColor = colorEntries[0].color; // Fallback for border-left
            }
        } else if (team.name) {
            teamNames = team.name;
            borderStyle = `border-color: ${primaryColor}`;
            buttonStyle = `background: ${primaryColor}`;
        } else {
            borderStyle = `border-color: ${primaryColor}`;
            buttonStyle = `background: ${primaryColor}`;
        }

        return `
            <div class="confirm-team" style="${borderStyle}">
                <div class="confirm-team-label">Team ${label}</div>
                <div class="confirm-team-players">${teamNames}</div>
                ${isOngoing ? `<button class="btn confirm-win-btn" style="${buttonStyle}"
                        onclick="quickConfirmResult(${gameId}, ${idx})">
                    Team ${label} Wins
                </button>` : ''}
            </div>
        `;
    }).join('<div class="confirm-vs">VS</div>');

    // Build popup content
    const modal = document.getElementById('resultConfirmModal');
    const content = document.getElementById('resultConfirmContent');

    const matchNumDisplay = game.matchNumber ? `Match #${game.matchNumber} - ` : '';
    const challengeBadgeHtml = isChallenge ? '<span class="challenge-badge" style="margin-right: 8px;">CHALLENGE</span>' : '';

    // A match that hasn't started can't be started or scored from here:
    // it starts from its slot card in the Live panel once its lobby is
    // ready (the slot flow's ready check and Discord pull), and only a live
    // match has a result to record.
    const curRound = gameState?.currentPhase?.roundNumber;
    const roundNote = (game.roundNumber !== undefined && game.roundNumber !== curRound) ? ` in Round ${game.roundNumber}` : '';
    const slotHint = (isChallenge ? 'its Challenge card' : (game.slot ? `the Match ${game.slot} card` : 'its slot card')) + roundNote;
    content.innerHTML = `
        <h4>${isOngoing ? 'Confirm Result' : 'Queued match'}</h4>
        <div class="confirm-game-name">${challengeBadgeHtml}${matchNumDisplay}${gameName} ${game.playType ? '(' + game.playType + ')' : ''}</div>

        <div class="confirm-matchup ${teams.length > 2 ? 'multi-team' : ''}">
            ${teamCardsHtml}
        </div>

        ${!isOngoing ? `<p class="modal-hint">Not started yet. It starts from ${slotHint} in the Live panel once its lobby is ready.</p>` : ''}

        <div class="confirm-actions dialog-footer">
            ${!isOngoing ? `<button class="btn secondary" onclick="closeResultConfirm(); openEditMatchModal(${gameId});">Edit&hellip;</button>` : ''}
            <button class="btn secondary" onclick="closeResultConfirm()">${isOngoing ? 'Cancel' : 'Close'}</button>
        </div>
    `;

    modal.classList.add('active');
}

/**
 * Close result confirm popup
 */
function closeResultConfirm() {
    document.getElementById('resultConfirmModal').classList.remove('active');
    selectedQueuedGame = null;
}

/**
 * Quick confirm result from popup
 * @param {number} gameId - The game queue ID
 * @param {number} winnerIndex - Index of the winning team (0, 1, 2, etc.)
 */
async function quickConfirmResult(gameId, winnerIndex) {
    if (_asyncBusy) return;
    _asyncBusy = true;
    try {
        const game = (gameState?.gameQueue || []).find(g => g.id === gameId);
        if (!game) {
            showStatus('Match not found', 'error');
            return;
        }

        // Use existing confirmResult logic but with specific game
        selectedQueuedGame = game;
        // Locked while the save is in flight: a second tap must not start
        // a second confirm, and a slow network must not look idle.
        const winBtns = [...document.querySelectorAll('#resultConfirmModal .confirm-win-btn')];
        winBtns.forEach(b => { b.disabled = true; });
        try {
            await confirmResult(winnerIndex);
        } finally {
            winBtns.forEach(b => { b.disabled = false; });
        }
        closeResultConfirm();
    } finally { _asyncBusy = false; }
}

/**
 * The save after a confirm did not land (offline, rejected, timed out):
 * undo every local mutation confirmResult() made, so the screen shows what
 * the server has. Also used by the stale-write path (stateVersion).
 */
function rollbackConfirmResult(ctx) {
    if (!ctx || !gameState) return;
    // A newer tournament state already reached this page through the
    // snapshot listener (another device saved first and its write landed
    // before this rollback ran). Restoring the pre-click copies now would
    // overwrite that server state with stale numbers, so keep what the
    // server sent and only tell the admin. Found by the emulator's
    // two-admin result race (round 08, 2026-12-05).
    if (ctx.stateVersion !== undefined && gameState.stateVersion !== ctx.stateVersion) {
        if (typeof updateDisplay === 'function') updateDisplay();
        showStatus('Not saved: another device changed the tournament first. This screen shows the latest state; check the match and confirm again if needed.', 'error');
        return;
    }
    (gameState.teams || []).forEach(t => {
        const prev = ctx.prevTeamStats[t.id];
        if (prev) Object.assign(t, prev);
    });
    if (Array.isArray(gameState.gameHistory)) gameState.gameHistory.length = ctx.prevHistoryLength;
    gameState.gamesPlayed = ctx.prevGamesPlayed;
    gameState.board = ctx.prevBoard;
    gameState.heartHexControl = ctx.prevHeartHexControl;
    const idx = (gameState.gameQueue || []).findIndex(g => g.id === ctx.matchId);
    if (idx !== -1 && ctx.prevQueueEntry) gameState.gameQueue[idx] = ctx.prevQueueEntry;
    if (typeof updateDisplay === 'function') updateDisplay();
    showStatus('Not saved. The result was rolled back on this screen; confirm it again when the connection is back.', 'error');
}
window.rollbackConfirmResult = rollbackConfirmResult;

/**
 * Confirm match result
 * @param {number} winnerIndex - Index of the winning team (0, 1, 2, etc.)
 */
async function confirmResult(winnerIndex) {
    if (!selectedQueuedGame) {
        showStatus('No match selected', 'warning');
        return;
    }
    if (selectedQueuedGame.status === 'completed') {
        showStatus('This match is already confirmed.', 'warning');
        return;
    }

    const teams = selectedQueuedGame.teams || [];
    if (winnerIndex < 0 || winnerIndex >= teams.length) {
        showStatus('Invalid winner selection', 'error');
        return;
    }

    // Known offline (server probe or browser event): refuse before touching
    // anything, so the screen never shows a result the server never got.
    if (window._isOffline) {
        showStatus('You are offline: the result was not saved. Wait for the connection and try again.', 'error');
        return;
    }

    // Snapshot team stats BEFORE any mutations (for undo — see UndoManager's
    // _undoMatchResult, which expects exactly this shape)
    const _prevTeamStats = {};
    gameState.teams.forEach(t => {
        _prevTeamStats[t.id] = {
            gamesWon: t.gamesWon || 0, gamesLost: t.gamesLost || 0,
            gamesPlayed: t.gamesPlayed || 0, splitCount: t.splitCount || 0,
            challengeSplitCount: t.challengeSplitCount || 0, points: t.points || 0
        };
    });
    const _prevGamesPlayed = gameState.gamesPlayed || 0;
    const _prevHistoryLength = gameState.gameHistory?.length || 0;
    // Everything below mutates gameState before the save; if the save
    // cannot land, rollbackConfirmResult() puts these back.
    const _rollbackCtx = {
        matchId: selectedQueuedGame.id,
        stateVersion: gameState.stateVersion,
        prevTeamStats: _prevTeamStats,
        prevGamesPlayed: _prevGamesPlayed,
        prevHistoryLength: _prevHistoryLength,
        prevBoard: { ...(gameState.board || {}) },
        prevHeartHexControl: { ...(gameState.heartHexControl || {}) },
        prevQueueEntry: (() => {
            const q = (gameState.gameQueue || []).find(g => g.id === selectedQueuedGame.id);
            return q ? { ...q } : null;
        })()
    };

    const winningTeam = teams[winnerIndex];
    const losingTeams = teams.filter((_, idx) => idx !== winnerIndex);

    // Resolve players from match teams - supports both old (players) and new (playerIds) format
    const winningPlayers = getMatchTeamPlayers(winningTeam);
    const losingPlayers = losingTeams.flatMap(t => getMatchTeamPlayers(t));

    // Get player IDs for normalized storage
    const winningPlayerIds = winningPlayers.map(p => p.id).filter(Boolean);
    const losingPlayerIds = losingPlayers.map(p => p.id).filter(Boolean);

    // Get unique team IDs
    const winningTeamIds = [...new Set(winningPlayers.map(p => p.teamId || p.originalTeamId).filter(Boolean))];
    const losingTeamIds = [...new Set(losingPlayers.map(p => p.teamId || p.originalTeamId).filter(Boolean))];

    // Count players per team on the winning side
    const winningTeamPlayerCounts = {};
    winningPlayers.forEach(player => {
        const teamId = player.teamId || player.originalTeamId;
        if (teamId) {
            winningTeamPlayerCounts[teamId] = (winningTeamPlayerCounts[teamId] || 0) + 1;
        }
    });

    // FULL-TEAM RULE: the rule is "the ENTIRE team was on the winning side."
    // `count >= 2` is a PROXY for that, exact only because rosters are capped
    // at MAX_PLAYERS_PER_TEAM = 2 (team-manager.js, admin.js). If that cap ever
    // rises this must become a comparison against the team's actual roster
    // size: at 3 players, 2-of-3 would collect full credit, which is precisely
    // the split-team case that is supposed to score nothing.
    // Mirrored in recalculateTeamStats() below, result-manager.js,
    // stats-manager.js and phase-manager.js. See docs/architecture/scoring.md.
    const teamsWithFullCredit = Object.entries(winningTeamPlayerCounts)
        .filter(([_, count]) => count >= 2)
        .map(([teamId]) => parseInt(teamId) || teamId);

    // Count players per team on the losing side
    const losingTeamPlayerCounts = {};
    losingPlayers.forEach(player => {
        const teamId = player.teamId || player.originalTeamId;
        if (teamId) {
            losingTeamPlayerCounts[teamId] = (losingTeamPlayerCounts[teamId] || 0) + 1;
        }
    });

    // Only credit losses to teams whose FULL team was on the losing side.
    // This mirrors the win logic - split teams (with players on both sides) get neither win nor loss
    // `count >= 2` is the same roster-size-2 proxy documented above.
    const teamsWithFullLoss = Object.entries(losingTeamPlayerCounts)
        .filter(([_, count]) => count >= 2)
        .map(([teamId]) => parseInt(teamId) || teamId);

    // Update team win/loss counts - only for non-challenge matches with full representation
    // Challenge matches don't affect team win/loss records
    const isChallenge = selectedQueuedGame.isChallenge === true;
    // Ledger entries for the win credit; logged after the save, before
    // match_result_confirmed, as mirrors of that entry (undoable: false).
    const ledgerEntries = [];
    if (!isChallenge) {
        teamsWithFullCredit.forEach(teamId => {
            const team = gameState.teams.find(t => String(t.id) === String(teamId));
            if (team) {
                team.gamesWon = (team.gamesWon || 0) + 1;
                team.gamesPlayed = (team.gamesPlayed || 0) + 1;
                // Award victory point immediately on match win. Mirrors
                // god.html's ResultManager.confirmResult() (result-manager.js)
                // — admin.html previously incremented only gamesWon, so the
                // same match win was worth a different amount depending on
                // which page confirmed it. `points` is now the single source
                // of truth for standings everywhere; display code must NOT
                // add gamesWon on top of it or the win counts twice.
                ledgerEntries.push(PointsLedger.change(team, {
                    delta: 1, source: 'match',
                    reason: `Match #${selectedQueuedGame.matchNumber || '?'} win`,
                    ref: { matchId: selectedQueuedGame.id, matchNumber: selectedQueuedGame.matchNumber }
                }));
            }
        });

        teamsWithFullLoss.forEach(teamId => {
            const team = gameState.teams.find(t => String(t.id) === String(teamId));
            if (team) {
                team.gamesLost = (team.gamesLost || 0) + 1;
                team.gamesPlayed = (team.gamesPlayed || 0) + 1;
            }
        });
    }

    // Get winning side label
    const winningSideLabel = `TEAM_${SIDE_LABELS[winnerIndex] || winnerIndex}`;

    // Calculate match duration if match had a start time
    const now = new Date();
    const startedAt = selectedQueuedGame.startedAt || selectedQueuedGame.ongoingAt;
    let matchDuration = null;
    if (startedAt) {
        const startTime = new Date(startedAt);
        const durationMs = now - startTime;
        matchDuration = {
            startedAt: startedAt,
            endedAt: now.toISOString(),
            durationMinutes: Math.round(durationMs / 60000)
        };
    }

    // Create team stats snapshot for historical tracking
    const teamStatsSnapshot = {};
    gameState.teams.forEach(team => {
        const hexCount = Object.values(gameState.board || {}).filter(t => t === team.id).length;
        teamStatsSnapshot[team.id] = {
            points: team.points || 0,
            gamesWon: team.gamesWon || 0,
            hexCount: hexCount
        };
    });

    // Create history entry
    const historyEntry = {
        id: (gameState.gameHistory?.length || 0) + 1,
        matchNumber: selectedQueuedGame.matchNumber,
        game: selectedQueuedGame.game,
        playType: selectedQueuedGame.playType,
        winningSide: winningSideLabel,
        winnerIndex: winnerIndex,
        winningTeamIds: winningTeamIds,
        losingTeamIds: losingTeamIds,
        // Normalized: store player IDs only (names resolved from registry at display time)
        winningPlayerIds: winningPlayerIds,
        losingPlayerIds: losingPlayerIds,
        queuedGameId: selectedQueuedGame.id,
        // Rotation tracking for fairness
        splitTeamId: selectedQueuedGame.splitTeamId,
        splitTeamName: selectedQueuedGame.splitTeamName,
        rotationIndex: selectedQueuedGame.rotationIndex,
        autoGenerated: selectedQueuedGame.autoGenerated,
        // Challenge flag and disputing teams - carried over from queue entry
        isChallenge: selectedQueuedGame.isChallenge || false,
        disputingTeamIds: selectedQueuedGame.disputingTeamIds || null,
        disputingSideA: selectedQueuedGame.disputingSideA || null,
        disputingSideB: selectedQueuedGame.disputingSideB || null,
        timestamp: now.toISOString(),

        // Enhanced statistics fields
        matchDuration: matchDuration,
        tournamentRound: gameState.currentRound || 1,
        // Phase-flow round/slot, carried over from the queue entry's own tag.
        // tournamentRound above reads the LEGACY currentRound counter, which
        // phase-managed tournaments never advance — so it cannot be used to
        // group matches by round. awardRoundPoints() multiplies heart income
        // by the number of matches carrying each roundNumber.
        roundNumber: selectedQueuedGame.roundNumber ?? gameState.currentPhase?.roundNumber ?? null,
        slot: selectedQueuedGame.slot ?? null,
        matchNumberInRound: ((gameState.gameHistory?.length || 0) % (gameState.teams?.length || 5)) + 1,
        teamStatsSnapshot: teamStatsSnapshot,
        // Heart control AT CONFIRM TIME. calculateHeartIncome() pays each
        // heart per match it was held through, judged by this snapshot — a
        // heart captured mid-round only earns for matches confirmed after
        // the capture. See docs/architecture/scoring.md.
        heartControlSnapshot: { ...(gameState.heartHexControl || {}) },
        challengeHexCoord: selectedQueuedGame.challengeHexCoord || null
    };

    // Bundled challenge (Round 12B): apply the bipartition outcome to
    // every dispute in the bundle from this ONE game result. Winner side
    // is determined by winnerIndex the same way as any other challenge —
    // bundle queue entries always have exactly 2 teams, TEAM_A at index 0
    // (bundleSideA) and TEAM_B at index 1 (bundleSideB), built by
    // confirmChallengeBundleSetup() above. Additive on gameHistory: a
    // normal (non-bundled) challenge's entry is completely unaffected,
    // since bundleDisputes is only ever set here when isBundle is true.
    if (selectedQueuedGame.isBundle && Array.isArray(selectedQueuedGame.bundleDisputes)) {
        // Reuses ChallengeBundle.resolveBundleFromQueueEntry() — the single,
        // unit-tested place that encodes "queue entry teams[0]/[1] map to
        // bundleSideA/bundleSideB positionally via winnerIndex" instead of
        // re-deriving that mapping inline here.
        const outcomes = window.ChallengeBundle.resolveBundleFromQueueEntry(selectedQueuedGame, winnerIndex);

        gameState.board = gameState.board || {};
        gameState.heartHexControl = gameState.heartHexControl || {};
        outcomes.forEach(o => {
            if (o.outcome === 'challenger_won') {
                // Transfer: place the challenger's tile, replacing the
                // defender's — same board write assignTeamToHex() makes
                // for a manual single-hex award. heartHexControl is only
                // ever set for heart-hex-eligible coords (side-heart /
                // mountain-heart), matching assignTeamToHex()'s own
                // hexType gate above (lines ~2072-2082) — a bundled
                // dispute's hex is always heart-eligible in practice
                // (that's the only kind of hex the UI lets an admin
                // dispute), but this guard keeps the invariant explicit
                // rather than assuming it.
                gameState.board[o.hexCoord] = o.newOwnerTeamId;

                const matches = o.hexCoord.match(/q(-?\d+)r(-?\d+)/);
                if (matches) {
                    const [, q, r] = matches;
                    const hexType = boardModule.getHexType(parseInt(q), parseInt(r));
                    if (hexType === 'side-heart' || hexType === 'mountain-heart') {
                        gameState.heartHexControl[o.hexCoord] = o.newOwnerTeamId;
                    }
                }
            }
            // 'defender_won' -> hex stays with the defender, no board
            // mutation needed (they already own it).
        });

        historyEntry.bundleDisputes = outcomes;
        historyEntry.isBundle = true;
    }

    gameState.gameHistory = gameState.gameHistory || [];
    gameState.gameHistory.push(historyEntry);

    // Mark queue entry as completed. adminConfirmed is stamped here too —
    // any player votes attached to this match are now settled and should
    // not surface as "pending" again.
    const queueEntry = gameState.gameQueue.find(g => g.id === selectedQueuedGame.id);
    if (queueEntry) {
        queueEntry.status = 'completed';
        queueEntry.completedAt = new Date().toISOString();
        queueEntry.winningSide = winningSideLabel;
        queueEntry.winnerIndex = winnerIndex;
        queueEntry.adminConfirmed = true;
        queueEntry.adminConfirmedAt = new Date().toISOString();

        // Send this match's players back to the waiting room. Not
        // awaited — a Discord failure must never block result saving.
        // Prefer the queue entry's own slot tag (which is now 'challenge1'
        // .. 'challenge4' for challenges, not just the old flat
        // 'challenge') — only fall back to the legacy literal when a
        // challenge somehow has no slot tag at all (pre-4-slot leftover).
        window.DiscordCommands?.request('return', {
            slot: queueEntry.slot ?? (queueEntry.isChallenge ? 'challenge' : undefined),
            matchId: queueEntry.id
        });
    }

    // Update games played
    gameState.gamesPlayed = (gameState.gamesPlayed || 0) + 1;

    // Increment split count for the team that was split in this match
    // (only for non-challenge matches, as challenges don't follow rotation)
    if (selectedQueuedGame.splitTeamId && !selectedQueuedGame.isChallenge) {
        const splitTeam = gameState.teams.find(t => String(t.id) === String(selectedQueuedGame.splitTeamId));
        if (splitTeam) {
            splitTeam.splitCount = (splitTeam.splitCount || 0) + 1;
        }
    }

    // For challenge matches, detect and increment challengeSplitCount for teams with players on both sides
    if (selectedQueuedGame.isChallenge) {
        // Find teams that have players on both winning and losing sides (split teams)
        const challengeSplitTeamIds = winningTeamIds.filter(teamId =>
            losingTeamIds.some(losingId => String(losingId) === String(teamId))
        );

        challengeSplitTeamIds.forEach(teamId => {
            const splitTeam = gameState.teams.find(t => String(t.id) === String(teamId));
            if (splitTeam) {
                splitTeam.challengeSplitCount = (splitTeam.challengeSplitCount || 0) + 1;
            }
        });
    }

    // Save match number before resetting
    const confirmedMatchNumber = queueEntry?.matchNumber;

    // Reset selection
    const logMatchNumber = queueEntry?.matchNumber;
    const logGameName = getGameDisplayName(queueEntry?.game || 'game');
    const logIsChallenge = queueEntry?.isChallenge || false;

    selectedQueuedGame = null;

    const saved = await saveGameState();
    if (!saved) {
        rollbackConfirmResult(_rollbackCtx);
        return;
    }

    // Ledger first, so match_result_confirmed (the undo handle) gets the
    // higher sequence number.
    await Promise.all(ledgerEntries.map(e => PointsLedger.log(e, window.logAction, { undoable: false })));

    // Log game win event
    // Get team names only for teams that got full credit (2+ players on winning side)
    const creditedTeamNames = teamsWithFullCredit.map(teamId => {
        const team = gameState.teams.find(t => String(t.id) === String(teamId));
        return team?.name || `Team ${teamId}`;
    });
    const displayTeamName = creditedTeamNames.length > 0
        ? creditedTeamNames.join(' & ')
        : `Team ${SIDE_LABELS[winnerIndex]} (mixed)`;
    const firstWinnerTeamId = winningPlayers[0]?.teamId || winningPlayers[0]?.originalTeamId;
    const teamColor = winningPlayers[0]?.teamColor || winningPlayers[0]?.originalTeamColor || getTeamColor(firstWinnerTeamId);

    // Build winningPlayers array for event log display
    const winningPlayersForLog = winningPlayers.map(p => ({
        id: p.id,
        name: p.name,
        originalTeamId: p.teamId || p.originalTeamId,
        originalTeamName: p.teamName || p.originalTeamName,
        originalTeamColor: p.teamColor || p.originalTeamColor
    }));

    // Build losingPlayers array for event log display (for view results)
    const losingPlayersForLog = losingPlayers.map(p => ({
        id: p.id,
        name: p.name,
        originalTeamId: p.teamId || p.originalTeamId,
        originalTeamName: p.teamName || p.originalTeamName,
        originalTeamColor: p.teamColor || p.originalTeamColor
    }));

    // Identify split team (team with only 1 player on winning side)
    const splitTeamIds = Object.entries(winningTeamPlayerCounts)
        .filter(([_, count]) => count === 1)
        .map(([teamId]) => parseInt(teamId) || teamId);

    const splitTeamNames = splitTeamIds.map(teamId => {
        const team = gameState.teams.find(t => String(t.id) === String(teamId));
        return team?.name || `Team ${teamId}`;
    });

    // Build all teams' player data for 3-team matches (stored as separate fields to avoid nested arrays)
    const matchTeams = queueEntry?.teams || [];
    const sideAPlayers = matchTeams[0] ? getMatchTeamPlayers(matchTeams[0]).map(p => ({
        id: p.id,
        name: p.name,
        originalTeamId: p.teamId || p.originalTeamId,
        originalTeamName: p.teamName || p.originalTeamName,
        originalTeamColor: p.teamColor || p.originalTeamColor
    })) : [];
    const sideBPlayers = matchTeams[1] ? getMatchTeamPlayers(matchTeams[1]).map(p => ({
        id: p.id,
        name: p.name,
        originalTeamId: p.teamId || p.originalTeamId,
        originalTeamName: p.teamName || p.originalTeamName,
        originalTeamColor: p.teamColor || p.originalTeamColor
    })) : [];
    const sideCPlayers = matchTeams[2] ? getMatchTeamPlayers(matchTeams[2]).map(p => ({
        id: p.id,
        name: p.name,
        originalTeamId: p.teamId || p.originalTeamId,
        originalTeamName: p.teamName || p.originalTeamName,
        originalTeamColor: p.teamColor || p.originalTeamColor
    })) : [];

    logEvent('game_win', {
        teamName: displayTeamName,
        teamId: teamsWithFullCredit[0] || winningTeamIds[0],
        teamColor: teamColor,
        gameName: logGameName,
        matchNumber: logMatchNumber,
        isChallenge: logIsChallenge,
        winningSide: SIDE_LABELS[winnerIndex],
        playType: queueEntry?.playType || '',
        // Include full player arrays for view results display
        winningPlayers: winningPlayersForLog,
        losingPlayers: losingPlayersForLog,
        winningPlayerIds: winningPlayerIds,
        losingPlayerIds: losingPlayerIds,
        teamsWithFullCredit: teamsWithFullCredit,
        // Split team info for "with the help of" message
        splitTeamIds: splitTeamIds,
        splitTeamNames: splitTeamNames,
        // All teams data for 3-team matches (separate fields to avoid nested arrays)
        teamsCount: matchTeams.length || 2,
        sideAPlayers: sideAPlayers,
        sideBPlayers: sideBPlayers,
        sideCPlayers: sideCPlayers.length > 0 ? sideCPlayers : undefined
    });

    window.logAction?.('match_result_confirmed', 'match', {
        matchId: queueEntry?.id, matchNumber: confirmedMatchNumber,
        game: logGameName, gameName: logGameName,
        winningSide: SIDE_LABELS[winnerIndex],
        winningTeamIds, losingTeamIds, teamsWithFullCredit, teamsWithFullLoss,
        teamId: teamsWithFullCredit[0] || winningTeamIds[0],
        teamName: displayTeamName,
        isChallenge: logIsChallenge,
        playType: queueEntry?.playType || '',
        historyEntryId: historyEntry.id
    }, {
        queueEntry: { id: queueEntry?.id, status: 'ongoing', winnerIndex: undefined },
        teamStats: _prevTeamStats,
        gamesPlayed: _prevGamesPlayed,
        gameHistoryLength: _prevHistoryLength
    });

    // Result toast (TOP3/A5): stays 8 s with Undo for THIS result and, for a
    // normal match, Place hex. Undo resolves the match_result_confirmed log
    // entry by historyEntryId (admin-improved-adapter.js undoResultByHistoryId)
    // so it never undoes some other later action by accident.
    const matchNumMsg = confirmedMatchNumber ? ` Match #${confirmedMatchNumber}` : '';
    const toastActions = [{
        label: 'Undo', className: 'danger',
        onAction: () => window.undoResultByHistoryId?.(historyEntry.id)
    }];
    if (!logIsChallenge) {
        toastActions.push({ label: 'Place hex', className: 'primary', onAction: () => focusPendingHexPlacement() });
    }
    if (typeof TeamNameColors !== 'undefined') {
        const winners = TeamNameColors.playersHtml(winningPlayers.filter(p => p && p.name), gameState.teams) || TeamNameColors.html(displayTeamName, gameState.teams);
        const credit = creditedTeamNames.length
            ? ` +1 to ${creditedTeamNames.map(n => TeamNameColors.html(n, gameState.teams)).join(' and ')}.`
            : ' Mixed side: no team point.';
        showActionsStatus(`Result confirmed${matchNumMsg ? ':' + matchNumMsg : ''}: ${winners} win.${credit}`, toastActions, 8000, { html: true });
    } else {
        showActionsStatus(`Result confirmed: ${displayTeamName} win${matchNumMsg}.`, toastActions);
    }

    // Track pending hex win - remind admin to place hex
    // Challenge matches don't grant hex placement
    if (!logIsChallenge) {
        const pendingHexTeamIds = teamsWithFullCredit.length > 0 ? teamsWithFullCredit : winningTeamIds;
        const pendingHexTeamNames = pendingHexTeamIds.map(teamId => {
            const team = gameState.teams.find(t => String(t.id) === String(teamId));
            return team?.name || `Team ${teamId}`;
        });

        const newPendingWin = {
            matchNumber: confirmedMatchNumber,
            teamNames: pendingHexTeamNames.length > 0 ? pendingHexTeamNames : [`Team ${SIDE_LABELS[winnerIndex]}`],
            teamIds: pendingHexTeamIds.length > 0 ? pendingHexTeamIds : winningTeamIds,
            isChallenge: false,
            timestamp: new Date().toISOString()
        };
        pendingHexWins.push(newPendingWin);

        // Show persistent reminder
        updatePendingHexNotification();

        // Persist immediately — pendingHexWins is the sole gate for advancing
        // past hex_placement_1/2 (phase-manager.js's _getPendingHexCount), so
        // it must survive a refresh rather than only live in memory until
        // some unrelated future save happens to catch it. The earlier
        // `await saveGameState()` above runs BEFORE this push, so this is a
        // deliberate second write, not a duplicate.
        //
        // arrayUnion, not saveGameState() -- a whole-object merge write here
        // raced against the real-time snapshot listener's in-place
        // Object.assign(gameState, ...) could silently clobber this push if
        // a concurrent snapshot landed mid-write (see
        // docs/superpowers/specs/2026-08-10-atomic-array-writes-design.md).
        // arrayUnion needs no local read, so there's nothing to race.
        const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
        await tournamentRef.update({
            pendingHexWins: firebase.firestore.FieldValue.arrayUnion(newPendingWin)
        });
    }
}

// =============================================================================
// STATS RECALCULATION
// =============================================================================

/**
 * Recalculate team win/loss stats from match history
 * Use this to fix stats after the split team bug fix
 * Call from console: recalculateTeamStats()
 */
async function recalculateTeamStats() {
    if (!gameState?.teams || !gameState?.gameHistory) {
        console.error('No game state loaded');
        return;
    }

    console.log('Recalculating team stats from match history...');
    console.log(`Processing ${gameState.gameHistory.length} matches for ${gameState.teams.length} teams`);

    // Reset all team stats
    gameState.teams.forEach(team => {
        team.gamesWon = 0;
        team.gamesLost = 0;
        team.gamesPlayed = 0;
    });

    let processedMatches = 0;
    let skippedSplitWins = 0;
    let skippedSplitLosses = 0;

    // Process each match in history (skip challenge matches — they don't affect team records)
    gameState.gameHistory.forEach(match => {
        if (match.isChallenge) return;

        // Get player IDs from the match
        const winningPlayerIds = match.winningPlayerIds || [];
        const losingPlayerIds = match.losingPlayerIds || [];

        // If no player IDs, try legacy format
        if (winningPlayerIds.length === 0 && match.winningPlayers) {
            match.winningPlayers.forEach(p => {
                if (p.id) winningPlayerIds.push(p.id);
            });
        }
        if (losingPlayerIds.length === 0 && match.losingPlayers) {
            match.losingPlayers.forEach(p => {
                if (p.id) losingPlayerIds.push(p.id);
            });
        }

        // Count players per team on each side
        const winningTeamCounts = {};
        const losingTeamCounts = {};

        winningPlayerIds.forEach(playerId => {
            const player = gameState.players?.[playerId];
            const teamId = player?.teamId;
            if (teamId) {
                winningTeamCounts[teamId] = (winningTeamCounts[teamId] || 0) + 1;
            }
        });

        losingPlayerIds.forEach(playerId => {
            const player = gameState.players?.[playerId];
            const teamId = player?.teamId;
            if (teamId) {
                losingTeamCounts[teamId] = (losingTeamCounts[teamId] || 0) + 1;
            }
        });

        // Award wins to teams whose FULL team was on the winning side.
        // `count >= 2` is the roster-size-2 proxy — see the FULL-TEAM RULE
        // note in confirmResult() above.
        Object.entries(winningTeamCounts).forEach(([teamId, count]) => {
            const team = gameState.teams.find(t => String(t.id) === String(teamId));
            if (team) {
                if (count >= 2) {
                    team.gamesWon++;
                    team.gamesPlayed++;
                } else {
                    skippedSplitWins++;
                }
            }
        });

        // Award losses to teams whose FULL team was on the losing side.
        // Same roster-size-2 proxy as above.
        Object.entries(losingTeamCounts).forEach(([teamId, count]) => {
            const team = gameState.teams.find(t => String(t.id) === String(teamId));
            if (team) {
                if (count >= 2) {
                    team.gamesLost++;
                    team.gamesPlayed++;
                } else {
                    skippedSplitLosses++;
                }
            }
        });

        processedMatches++;
    });

    // Calculate totals for verification
    const totalWins = gameState.teams.reduce((sum, t) => sum + (t.gamesWon || 0), 0);
    const totalLosses = gameState.teams.reduce((sum, t) => sum + (t.gamesLost || 0), 0);

    console.log('=== Recalculation Complete ===');
    console.log(`Processed: ${processedMatches} matches`);
    console.log(`Split wins skipped: ${skippedSplitWins}`);
    console.log(`Split losses skipped: ${skippedSplitLosses}`);
    console.log(`Total wins: ${totalWins}, Total losses: ${totalLosses}`);
    console.log(`Balance check: ${totalWins === totalLosses ? '✓ BALANCED' : '✗ IMBALANCED by ' + Math.abs(totalWins - totalLosses)}`);

    // Show updated standings
    console.log('\n=== Updated Team Standings ===');
    gameState.teams
        .sort((a, b) => (b.points || 0) - (a.points || 0))
        .forEach((team, i) => {
            const winRate = team.gamesPlayed > 0 ? ((team.gamesWon / team.gamesPlayed) * 100).toFixed(0) : 0;
            console.log(`${i + 1}. ${team.name}: ${team.gamesWon}-${team.gamesLost} (${winRate}%)`);
        });

    // Save the corrected state
    await saveGameState();
    console.log('\n✓ Stats saved to database');

    // Refresh UI
    renderTeamPanel();
    showStatus('Team stats recalculated from match history', 'success');

    return {
        processedMatches,
        skippedSplitWins,
        skippedSplitLosses,
        totalWins,
        totalLosses,
        balanced: totalWins === totalLosses
    };
}

// Make it available globally for console access
window.recalculateTeamStats = recalculateTeamStats;

// =============================================================================
// ROUND & POINTS SYSTEM
// =============================================================================

/**
 * Award heart income to teams for the round that just ended.
 *
 * Flat per round: Mountain Heart +2, each Side Heart +1, for the hearts a
 * team still holds at payout time. A round in which no match was played pays
 * nothing. The calculation itself lives in calculateHeartIncome() in
 * shared/scripts/board-module.js — this function only accumulates the result
 * onto team.points. See docs/architecture/scoring.md.
 *
 * Returns object with points awarded per team NAME, for display.
 */
function awardRoundPoints() {
    if (!gameState?.teams || !boardModule) {
        console.warn('[scoring] awardRoundPoints: no gameState.teams or boardModule — no income paid');
        return {};
    }

    // Payout fires on leaving scoring_hex, which sits at the TOP of the new
    // round — the round it pays for is the one that just ended.
    const resolvingRound = (gameState.currentPhase?.roundNumber || 0) - 1;
    const { matchesPlayed, byTeam } =
        calculateHeartIncome(gameState, boardModule, resolvingRound);

    const pointsAwarded = {};

    gameState.teams.forEach(team => {
        const roundPoints = byTeam[team.id]?.points || 0;

        // ADD points to existing total (not replace). One ledger entry per
        // paid team; the caller's bulk points_awarded entry stays the undo
        // handle, so these are mirrors (undoable: false).
        if (roundPoints > 0) {
            const entry = PointsLedger.change(team, {
                delta: roundPoints, source: 'income',
                reason: `Round ${resolvingRound} heart income`,
                ref: { round: resolvingRound }
            });
            PointsLedger.log(entry, window.logAction, { undoable: false });
            pointsAwarded[team.name || `Team ${team.id}`] = roundPoints;
        }
    });

    // Expose the round's match count so callers can say "no matches played"
    // in the payout message — a silently unpaid round must be visible.
    awardRoundPoints.lastMatchesPlayed = matchesPlayed;
    awardRoundPoints.lastResolvingRound = resolvingRound;

    return pointsAwarded;
}

// calculateAllPoints() was DELETED 2026-08-04. It rebuilt team.points from
// heart-hex control alone, which silently erased every match-win point once
// `points` started carrying +1 per win (see confirmResult()). It had no
// callers and no button on any page. If a points-rebuild tool is ever needed
// again it must replay BOTH sources: match wins from gameState.gameHistory
// and heart income per completed round. See docs/architecture/scoring.md.

/**
 * Open the Next Round confirmation modal
 */
function advanceRound() {
    if (!gameState?.teams) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    // Phase-managed tournaments must never touch the legacy round system:
    // it awards points under a round key the phase flow's double-award
    // guard doesn't check, and bumps currentRound out from under the
    // adapter's round sync. The hidden button is not a guard — this is.
    if (gameState?.currentPhase) {
        showStatus('Phase flow is active — use the Flow Panel to advance.', 'warning');
        return;
    }

    // Preview points that will be awarded
    const previewContainer = document.getElementById('nextRoundPreview');
    let previewHtml = '<h5>Points to be awarded:</h5>';

    let hasAnyPoints = false;

    // Legacy preview — reachable only for tournaments with no currentPhase
    // (the guard above returns for phase-managed ones). Still reads the one
    // shared calculation so it can't drift from the payout.
    const { byTeam: previewByTeam } = calculateHeartIncome(
        gameState, boardModule, (gameState.currentRound || 1) - 1);

    gameState.teams.forEach(team => {
        const roundPoints = previewByTeam[team.id]?.points || 0;

        if (roundPoints > 0) hasAnyPoints = true;

        const teamColor = team.color || getTeamColor(team.id);
        const pointsClass = roundPoints > 0 ? '' : 'no-points';

        previewHtml += `
            <div class="points-preview-item">
                <div class="points-preview-team">
                    <span class="points-preview-dot" style="background: ${teamColor}"></span>
                    <span class="points-preview-name">${team.name || 'Team ' + team.id}</span>
                </div>
                <span class="points-preview-points ${pointsClass}">+${roundPoints}</span>
            </div>
        `;
    });

    if (!hasAnyPoints) {
        previewHtml += '<p style="color: var(--text-tertiary); font-size: 0.8rem; margin-top: 8px;">No heart hexes are controlled by any team.</p>';
    }

    previewContainer.innerHTML = previewHtml;

    // Show modal
    document.getElementById('nextRoundModal').classList.add('active');
}

/**
 * Close the Next Round confirmation modal
 */
function closeNextRoundModal() {
    document.getElementById('nextRoundModal').classList.remove('active');
}

/**
 * Confirm and advance to next round, awarding points
 */
async function confirmAdvanceRound(triggerBtn) {
    // Same guard as advanceRound(): the legacy round system must be inert
    // while the phase flow owns advancement (double-award + round desync).
    if (gameState?.currentPhase) {
        showStatus('Phase flow is active — use the Flow Panel to advance.', 'warning');
        closeNextRoundModal();
        return;
    }
    closeNextRoundModal();

    // Snapshot team points before payout so this legacy advance is
    // undo/audit-trail eligible the same way the phase-flow's
    // 'points_awarded' entries are (see phase-manager.js).
    const _prevRound = gameState.currentRound || 0;
    // Object map keyed by team id (NOT an array) -- matches the shape
    // _undoPointsChange() (undo-manager.js) and every other points_awarded
    // producer (stats-manager.js's confirmAdvanceRound) actually consume:
    // Object.entries(prev.teamPoints) expects {teamId: points}, not
    // [{id, points}, ...] -- an array here would corrupt team.points on
    // undo (or silently no-op) the moment 'round_advance' is ever added to
    // undo-manager.js's UNDOABLE_TYPES.
    const _prevTeamPoints = {};
    (gameState.teams || []).forEach(t => { _prevTeamPoints[t.id] = t.points || 0; });

    // Award points BEFORE advancing round
    const pointsAwarded = awardRoundPoints();

    // Build message showing points awarded
    let pointsMessage = '';
    const awardedTeams = Object.entries(pointsAwarded);
    if (awardedTeams.length > 0) {
        pointsMessage = awardedTeams
            .map(([team, pts]) => `${team}: +${pts}`)
            .join(', ');
    } else {
        pointsMessage = 'No points awarded (no heart hexes controlled)';
    }

    // Advance round
    gameState.currentRound = (gameState.currentRound || 0) + 1;

    // Record points history for this round
    gameState.pointsHistory = gameState.pointsHistory || [];
    gameState.pointsHistory.push({
        round: gameState.currentRound - 1, // Points are for the round that just ended
        pointsAwarded: pointsAwarded,
        timestamp: new Date().toISOString()
    });

    await saveGameState(triggerBtn);

    // Log round advance event
    logEvent('round_advance', {
        round: gameState.currentRound,
        pointsAwarded: pointsAwarded,
        message: `Round ${gameState.currentRound} started`
    });
    window.logAction?.('round_advance', 'points', {
        round: gameState.currentRound, previousRound: _prevRound, pointsAwarded
    }, { currentRound: _prevRound, teamPoints: _prevTeamPoints });

    showStatus(`Round ${gameState.currentRound} started! Points: ${pointsMessage}`, 'success');
}

// =============================================================================
// FIREBASE OPERATIONS
// =============================================================================

const SAVE_TIMEOUT_MS = 10000;

async function saveGameState(triggerBtn, opts = {}) {
    if (!gameState || !currentTournamentId) {
        showStatus('No game state to save', 'warning');
        return false;
    }

    // Guard against offline saves
    if (window._isOffline) {
        showToast('Cannot save while offline. Nothing was saved.', 'warning');
        return false;
    }

    const stopLoading = (typeof btnLoading === 'function' && triggerBtn) ? btnLoading(triggerBtn) : null;

    try {
        const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);

        // Create a clean copy without internal/migrated fields
        const saveData = { ...gameState };
        delete saveData.tournamentId;
        delete saveData.onboarding; // Onboarding lives in subcollection now

        // Clean undefined values recursively (Firebase rejects them)
        const cleanData = removeUndefined(saveData);

        // The SDK queues a write for as long as the server is unreachable
        // and never rejects; without a deadline a confirm would hang with
        // its buttons locked. After SAVE_TIMEOUT_MS the caller rolls back;
        // if the queued write lands later, the snapshot listener brings the
        // screen back in line with the server.
        let deadline = null;
        try {
            // Whole-document save, versioned: refused (StaleStateError) when
            // another page saved since this page's last snapshot, so a stale
            // copy never overwrites a newer phase or payout. See
            // docs/architecture/state-version.md.
            await Promise.race([
                VersionedSave.save(window.firebaseDB, tournamentRef, cleanData, gameState.stateVersion)
                    .then(v => { gameState.stateVersion = v; }),
                new Promise((_, reject) => { deadline = setTimeout(() => reject(Object.assign(new Error('save timed out'), { code: 'deadline-exceeded' })), SAVE_TIMEOUT_MS); })
            ]);
        } finally {
            clearTimeout(deadline);
        }

        updateConnectionStatus('connected');
        return true;

    } catch (error) {
        if (typeof VersionedSave !== 'undefined' && VersionedSave.isStale(error)) {
            console.warn('[save] not saved, stale state:', error.message);
            if (opts && opts.auto) {
                // Automatic step (slot lobby -> playing after the bot's move) that
                // another open admin/god page already saved: the snapshot shows
                // exactly the state this page wanted, so no toast, no 'NOT saved'.
                console.info('[save] automatic step already saved by another page');
                return false;
            }
            if (typeof showToast === 'function') showToast('Another admin changed the tournament a moment ago. Your last change was NOT saved; this page now shows the latest state.', 'warning', 8000);
            showStatus('Not saved: changed on another device', 'error');
            return false;
        }
        console.error('Error saving game state:', error);
        updateConnectionStatus('disconnected');
        showStatus('Error saving to Firebase', 'error');
        return false;
    } finally {
        if (stopLoading) stopLoading();
    }
}

/**
 * Recursively remove undefined values from an object
 * Firebase Firestore rejects documents with undefined values
 */
function removeUndefined(obj) {
    if (obj === null || obj === undefined) return null;
    if (typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) {
        return obj.map(item => removeUndefined(item)).filter(item => item !== undefined);
    }

    const cleaned = {};
    for (const [key, value] of Object.entries(obj)) {
        if (value !== undefined) {
            cleaned[key] = removeUndefined(value);
        }
    }
    return cleaned;
}

// =============================================================================
// EVENT LOGGING
// =============================================================================

/**
 * Log an event to Firebase for real-time display in view
 * Events are stored in tournaments/{tournamentId}/eventLog subcollection
 * @param {string} type - Event type: game_win, tile_capture, spell_used, round_advance, match_start, etc.
 * @param {object} data - Event-specific data (teamId, teamName, etc.)
 */
async function logEvent(type, data = {}) {
    if (!currentTournamentId) {
        console.warn('[EventLog] No tournament ID, skipping event log');
        return;
    }

    try {
        const eventRef = window.firebaseDB
            .collection('tournaments')
            .doc(currentTournamentId)
            .collection('eventLog')
            .doc();

        // Build event data, filtering out undefined values (Firebase rejects them)
        const eventData = {
            type: type,
            timestamp: firebase.firestore.FieldValue.serverTimestamp()
        };

        // Only add defined values from data
        Object.entries(data).forEach(([key, value]) => {
            if (value !== undefined) {
                eventData[key] = value;
            }
        });

        await eventRef.set(eventData);
        console.log('[EventLog] Logged event:', type, eventData);

    } catch (error) {
        console.error('[EventLog] Error logging event:', error);
        // Don't show error to user - event logging is non-critical
    }
}

/**
 * Delete the most recent tile_capture event for a specific hex coordinate
 * Used when admin clears a hex (likely correcting a mistake)
 */
async function deleteLastTileCaptureEvent(hexCoord) {
    if (!currentTournamentId || !hexCoord) return;

    try {
        // Query without orderBy to avoid needing composite index
        const eventLogRef = window.firebaseDB
            .collection('tournaments')
            .doc(currentTournamentId)
            .collection('eventLog')
            .where('type', '==', 'tile_capture')
            .where('hexCoord', '==', hexCoord);

        const snapshot = await eventLogRef.get();

        if (!snapshot.empty) {
            // Find the most recent one client-side
            let mostRecent = null;
            let mostRecentTime = 0;

            snapshot.docs.forEach(doc => {
                const data = doc.data();
                const timestamp = data.timestamp?.toMillis?.() || 0;
                if (timestamp > mostRecentTime) {
                    mostRecentTime = timestamp;
                    mostRecent = doc;
                }
            });

            if (mostRecent) {
                await mostRecent.ref.delete();
                console.log('[EventLog] Deleted tile_capture event for', hexCoord);
            }
        }

    } catch (error) {
        console.error('[EventLog] Error deleting tile_capture event:', error);
        // Non-critical - don't show error to user
    }
}

// =============================================================================
// PENDING HEX NOTIFICATION
// =============================================================================

/**
 * Update the pending hex notification banner
 * Shows when teams have won matches but haven't placed their hex yet
 */
function updatePendingHexNotification() {
    let banner = document.getElementById('pendingHexBanner');

    if (pendingHexWins.length === 0) {
        if (banner) banner.remove();
        updateCurrentTaskCard();
        return;
    }

    // Create banner if it doesn't exist
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'pendingHexBanner';
        banner.className = 'pending-hex-banner';

        // Lives in the Current task card (left column)
        document.getElementById('currentTaskBody')?.appendChild(banner);
    }

    // Build banner content with team colors
    const pendingList = pendingHexWins.map(win => {
        const matchNum = win.matchNumber ? `Match #${win.matchNumber}` : 'Match';

        // Build colored team names
        const coloredTeams = win.teamIds.map((teamId, idx) => {
            const teamName = win.teamNames[idx] || `Team ${teamId}`;
            const team = gameState?.teams?.find(t => String(t.id) === String(teamId));
            const color = team?.color || getTeamColor(teamId) || 'var(--accent-primary)';
            return `<span class="pending-hex-team" style="color: ${color}; border-left-color: ${color}">${teamName}</span>`;
        }).join('');

        return `<span class="pending-hex-item">${matchNum}: ${coloredTeams}</span>`;
    }).join('');

    banner.innerHTML = `
        <span class="pending-hex-icon">${ICON_SVGS.triangleAlert}</span>
        <span class="pending-hex-text">Pending hex placement:</span>
        ${pendingList}
    `;
    updateCurrentTaskCard();
}

/**
 * The Current task card shows only when it has something in it: the
 * pending-hex banner, or active spell effects during spell windows.
 */
function updateCurrentTaskCard() {
    const card = document.getElementById('currentTaskCard');
    if (!card) return;
    const hasBanner = !!document.getElementById('pendingHexBanner');
    const effects = document.getElementById('currentTaskEffects');
    const inSpellWindow = /^spell_window_/.test(gameState?.currentPhase?.name || '');
    const effectsList = document.getElementById('activeEffectsAdmin');
    // spell-engine.js renders a lone <p>No active effects</p> when empty
    const hasEffects = inSpellWindow && !!effectsList &&
        effectsList.textContent.trim() !== '' && !/^No active effects$/.test(effectsList.textContent.trim());
    if (effects) effects.hidden = !hasEffects;
    card.hidden = !(hasBanner || hasEffects);
}

/**
 * "Place hex" from the result toast: bring the board on screen (phones:
 * switch the shell to board mode first, admin-layout.js) and pulse the
 * pending-hex banner so the admin sees which team is owed a placement.
 * The hex itself is still chosen by clicking the board.
 */
function focusPendingHexPlacement() {
    const layout = window.AdminLayout;
    if (layout && typeof layout.getMode === 'function' && typeof layout.toggle === 'function' &&
        window.innerWidth < 901 && layout.getMode() !== 'board') {
        layout.toggle();
    }
    document.getElementById('hexBoard')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const banner = document.getElementById('pendingHexBanner');
    if (banner) {
        banner.classList.add('pulse');
        setTimeout(() => banner.classList.remove('pulse'), 2000);
    }
}
window.focusPendingHexPlacement = focusPendingHexPlacement;

/**
 * Explicitly consume a team's pending hex-win credit — called ONLY when
 * the admin confirms a hex assignment IS that team's earned placement
 * (admin-improved-adapter.js's "This Is Their Earned Placement — Assign"),
 * not automatically from every assignTeamToHex() call. See that function's
 * comment for why the two were deliberately decoupled.
 * Only removes ONE notification per call (the oldest one for this team).
 */
async function clearPendingHexWin(teamId) {
    if (!currentTournamentId) return;

    // Same shape as adjustTeamPoints()'s transaction (bug #5a) -- a
    // whole-object saveGameState() here can race the real-time snapshot
    // listener's in-place Object.assign and silently drop the clear. The
    // transaction re-reads pendingHexWins fresh immediately before writing,
    // and computes the splice/filter against THAT value, not the
    // possibly-stale local array. See
    // docs/superpowers/specs/2026-08-10-atomic-array-writes-design.md.
    const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
    let updatedWins = null;
    let changed = false;
    try {
        await window.firebaseDB.runTransaction(async (transaction) => {
            const doc = await transaction.get(tournamentRef);
            const wins = (doc.data() || {}).pendingHexWins || [];
            changed = false;

            // Find the FIRST (oldest) pending hex win that includes this team
            // Only remove from one entry per hex placed
            for (let i = 0; i < wins.length; i++) {
                const win = wins[i];
                const idx = win.teamIds.findIndex(id => String(id) === String(teamId));
                if (idx !== -1) {
                    win.teamIds.splice(idx, 1);
                    // Also remove the corresponding team name
                    if (win.teamNames && win.teamNames[idx] !== undefined) {
                        win.teamNames.splice(idx, 1);
                    }
                    changed = true;
                    break; // Only remove from the first matching entry
                }
            }

            // Remove entries where all teams have placed their hexes
            const beforeCount = wins.length;
            const filtered = wins.filter(win => win.teamIds.length > 0);
            changed = changed || filtered.length !== beforeCount;

            transaction.update(tournamentRef, { pendingHexWins: filtered });
            updatedWins = filtered;
        });
    } catch (error) {
        console.error('Error clearing pending hex win:', error);
        showStatus('Error saving to Firebase', 'error');
        return;
    }

    if (updatedWins !== null) {
        gameState.pendingHexWins = updatedWins;
        if (changed) updatePendingHexNotification();
    }
}

// =============================================================================
// UI UTILITIES
// =============================================================================

// One hide timer for the status line, shared by showStatus and
// showActionStatus, so an older message's timer can't hide a newer one.
let _statusHideTimer = null;

/**
 * Status line. Team names inside the message are shown in their team colour
 * (shared/scripts/team-name-colors.js, owner's rule 2026-12-05). Pass
 * { html: true } when the message is already safe HTML built from escaped parts.
 */
function _statusHtml(message, opts) {
    if (opts && opts.html) return message;
    if (typeof TeamNameColors !== 'undefined') return TeamNameColors.html(message, gameState?.teams);
    return typeof escapeHtml === 'function' ? escapeHtml(message) : String(message);
}
function showStatus(message, type = 'info', opts) {
    const statusEl = document.getElementById('statusMessage');
    if (!statusEl) return;
    statusEl.innerHTML = _statusHtml(message, opts);
    statusEl.className = `status-message ${type} visible`;

    clearTimeout(_statusHideTimer);
    _statusHideTimer = setTimeout(() => {
        statusEl.classList.remove('visible');
    }, 3000);
}

/**
 * Like showStatus, plus one or more action buttons. Stays `ms` (8 s by
 * default) so the admin has time to read and react; the first tap on any
 * button hides the line and disables that button, so a double tap cannot
 * fire the action twice.
 *
 * @param {string} message
 * @param {Array<{label: string, onAction: Function, className?: string}>} actions
 *   className is appended to the button ('danger' for Undo, 'primary' for
 *   the recommended next step); the default look is 'secondary'.
 * @param {number} [ms=8000]
 */
function showActionsStatus(message, actions, ms = 8000, opts) {
    const statusEl = document.getElementById('statusMessage');
    if (!statusEl) return;
    statusEl.innerHTML = _statusHtml(message, opts) + ' ';
    (actions || []).forEach(action => {
        const btn = document.createElement('button');
        btn.className = `btn-small ${action.className || 'secondary'} status-action`;
        btn.textContent = action.label;
        btn.onclick = async () => {
            btn.disabled = true;
            statusEl.classList.remove('visible');
            await action.onAction?.();
        };
        statusEl.appendChild(btn);
    });
    statusEl.className = 'status-message success visible has-actions';
    clearTimeout(_statusHideTimer);
    _statusHideTimer = setTimeout(() => statusEl.classList.remove('visible'), ms);
}

/**
 * One-button form of showActionsStatus (the queue-next toast in
 * match-dialog.js uses it). Stays 8 s.
 */
function showActionStatus(message, actionLabel, onAction) {
    showActionsStatus(message, [{ label: actionLabel, onAction }]);
}

/**
 * Remove queue entries without the per-entry confirm() (used by Undo after
 * ⚡ Queue next). Only entries that are still pending are removed; a match
 * that has already started is left alone.
 */
async function removeQueueEntriesSilently(ids) {
    const idSet = new Set(ids);
    const removable = (gameState.gameQueue || []).filter(g =>
        idSet.has(g.id) && (g.status === 'pending' || g.status === undefined || g.status === 'queued'));
    if (removable.length === 0) {
        showStatus('Nothing to undo: the match has already started or is gone', 'warning');
        return;
    }
    const removeIds = new Set(removable.map(g => g.id));
    gameState.gameQueue = (gameState.gameQueue || []).filter(g => !removeIds.has(g.id));
    await saveGameState();
    removable.forEach(r => window.logAction?.('match_removed', 'match', {
        matchId: r.id, matchNumber: r.matchNumber, game: r.game
    }, { removedEntry: JSON.parse(JSON.stringify(r)) }));
    showStatus(removable.length === 1 ? 'Queued match removed' : `${removable.length} queued matches removed`, 'success');
}

function logout() {
    firebase.auth().signOut().then(() => {
        window.location.href = (window.BOARDGAME_BASE || '.') + '/login.html';
    }).catch(error => {
        console.error('Logout error:', error);
        showStatus('Error logging out', 'error');
    });
}

// =============================================================================
// VIEW WINDOW
// =============================================================================

/**
 * Open view.html in a new window with the current tournament
 */
function openViewWindow() {
    if (!currentTournamentId) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    const viewUrl = `view.html?tournamentId=${encodeURIComponent(currentTournamentId)}`;
    window.open(viewUrl, '_blank', 'width=1920,height=1080');
}

/**
 * Open statistics.html in a new window with the current tournament
 */
function openStatsWindow() {
    if (!currentTournamentId) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    const statsUrl = `statistics.html?tournamentId=${encodeURIComponent(currentTournamentId)}`;
    window.open(statsUrl, '_blank');
}

/**
 * Open onboarding.html admin view in a new window
 */
function openOnboardingWindow() {
    if (!currentTournamentId) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    const onboardingUrl = `onboarding.html?tournamentId=${encodeURIComponent(currentTournamentId)}&view=true`;
    window.open(onboardingUrl, '_blank');
}

/**
 * Open the dev Match Scheduler tool in a new tab, passing the current
 * tournament so it can pre-populate the game order from selectedGames.
 */
function openMatchSchedulerWindow() {
    let url = '../dev/dev-matchscheduler.html';
    if (currentTournamentId) {
        url += `?tournamentId=${encodeURIComponent(currentTournamentId)}`;
    }
    window.open(url, '_blank');
}

/**
 * Open view-onboarding.html in a new window (TV display for setup night)
 */
function openOnboardingViewWindow() {
    if (!currentTournamentId) {
        showStatus('Load a tournament first', 'warning');
        return;
    }

    const url = `view-onboarding-layout.html?tournamentId=${encodeURIComponent(currentTournamentId)}`;
    window.open(url, '_blank');
}

// =============================================================================
// KEYBOARD SHORTCUTS
// =============================================================================

document.addEventListener('keydown', (e) => {
    // Escape to close modals
    if (e.key === 'Escape') {
        closeTeamPicker();
        closeResultConfirm();
        closePlayerManager();
        closeSeatingOrder();
        closeNextRoundModal();
        window.closeMatchDialog?.();
        closeTeamDetails();
        closeSpellHistory();
    }
});

// Close modals on outside click (null-safe for pages that omit optional modals)
const modalDismissMap = {
    'teamPickerModal': closeTeamPicker,
    'resultConfirmModal': closeResultConfirm,
    'playerManagerModal': closePlayerManager,
    'seatingOrderModal': closeSeatingOrder,
    'nextRoundModal': closeNextRoundModal,
    'matchDialog': () => window.closeMatchDialog?.(),
    'clearQueueModal': closeClearQueueModal,
    'teamDetailsModal': closeTeamDetails,
    'spellHistoryModal': closeSpellHistory
};

Object.entries(modalDismissMap).forEach(([id, closeFn]) => {
    const el = document.getElementById(id);
    if (el) {
        el.addEventListener('click', (e) => {
            if (e.target.id === id) closeFn();
        });
    }
});

// =============================================================================
// TEST-ONLY EXPORTS
// =============================================================================
// admin.js has no module export surface (it's a plain <script>, and its
// gameState/currentTournamentId/boardModule state is private to this file's
// scope) -- these exist purely so dev/tests/*.test.js can reach the
// pendingHexWins/selectedGames/rooms atomic-write functions covered by
// docs/superpowers/specs/2026-08-10-atomic-array-writes-design.md. Never
// called from real app code; harmless if they were (they only touch this
// file's own already-private state).
if (typeof window !== 'undefined') {
    window.clearPendingHexWin = clearPendingHexWin;
    window.toggleRoomHex = toggleRoomHex;
    window.addCatalogGameToTournament = addCatalogGameToTournament;
    window.removeGameFromTournament = removeGameFromTournament;
    window.showStatus = showStatus;
    window.showActionsStatus = showActionsStatus;
    window.showActionStatus = showActionStatus;
    window.__getAdminGameState = () => gameState;
    window.saveGameState = saveGameState;
    window.__setAdminTestState = function (overrides) {
        if ('gameState' in overrides) gameState = overrides.gameState;
        if ('currentTournamentId' in overrides) currentTournamentId = overrides.currentTournamentId;
        if ('boardModule' in overrides) boardModule = overrides.boardModule;
    };
}
