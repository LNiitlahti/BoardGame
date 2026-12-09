/**
 * TEAM CONTROLS SCRIPT
 * Handles all functionality for the team.html page
 * - Team member authentication and verification
 * - Real-time tournament/match data loading
 * - Team name editing
 * - Spell cards display
 * - Board state rendering
 * - Match result voting (90% consensus system)
 */

let currentUser = null;
let currentTournamentId = null;
let currentTeamId = null;
let gameData = null;
let teamData = null;
let boardRenderer = null;
let unsubscribeGameListener = null;
let unsubscribeDiscordConfigListener = null;
let unsubscribeDiscordChannelCacheListener = null;
let discordChannelConfig = null; // tournaments/{id}/discordConfig/state (slotChannels: {"1":[idA,idB],"2":[idA,idB]})
let discordChannelCache = [];    // tournaments/{id}/discordConfig/channelCache .channels: [{channelId, name}]
let selectedVote = null;
let _prevRenderSignature = null;
let _prevBoardSignature = null;
let _hexImagesBuilt = false;
let _selectedChallengeHex = null; // { coord, ownerId, teamName, typeLabel } chosen in the challenge modal
let _autoSkipInFlight = false; // guards renderSpellPhaseOverlay()'s auto-pass from firing endSpellTurn() more than once per pre-skip turn

/**
 * Initialize team controls when Firebase is ready
 */
document.addEventListener('firebase-ready', function() {
    console.log('[Team Controls] Firebase ready, initializing...');

    const auth = firebase.auth();

    attachHoldToReveal(document.getElementById('spellCardsList'));
    attachHoldToReveal(document.getElementById('spellHandCards'));

    auth.onAuthStateChanged(async (user) => {
        // firebase-loader signs in anonymously when there is no session, so a
        // logged-out person arrives here as an anonymous user, not as null.
        if (!user || user.isAnonymous) {
            console.log('[Team Controls] Not authenticated, redirecting to login');
            // Come back to this exact team page after logging in.
            const here = window.location.pathname.split('/').slice(-2).join('/') + window.location.search;
            window.location.href = '../login.html?next=' + encodeURIComponent(here);
            return;
        }

        console.log('[Team Controls] User authenticated:', user.uid);
        currentUser = user;

        // Get tournamentId and teamId from URL params
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('gameId')) {
            console.warn('[team-controls] Ignoring legacy query param "gameId" — use "tournamentId" instead.');
        }
        currentTournamentId = urlParams.get('tournamentId');
        currentTeamId = parseInt(urlParams.get('teamId'));

        console.log('[Team Controls] Tournament ID:', currentTournamentId, 'Team ID:', currentTeamId);

        if (!currentTournamentId || isNaN(currentTeamId)) {
            console.warn('[Team Controls] Missing tournamentId or teamId in URL');

            // Try to get from user document
            try {
                const db = firebase.firestore();
                const userDoc = await db.collection('users').doc(user.uid).get();

                if (userDoc.exists) {
                    const userData = userDoc.data();
                    currentTournamentId = userData.assignedTournamentId || userData.assignedGameId;
                    currentTeamId = userData.assignedTeamId;

                    if (currentTournamentId && currentTeamId) {
                        // Redirect with proper params
                        window.location.href = `team.html?tournamentId=${currentTournamentId}&teamId=${currentTeamId}`;
                        return;
                    }
                }
            } catch (error) {
                console.error('[Team Controls] Error fetching user data:', error);
            }

            // No team assignment — redirect to home where they can pick a tournament
            sessionStorage.setItem('homeNotice', 'You are not assigned to a team yet. Pick a tournament below or contact an administrator.');
            window.location.href = 'home.html';
            return;
        }

        // Load tournament and verify team membership
        await loadTournamentData();
    });
});

/**
 * Load tournament data and verify user is a team member
 */
async function loadTournamentData() {
    try {
        const db = firebase.firestore();
        const tournamentRef = db.collection('tournaments').doc(currentTournamentId);

        console.log('[Team Controls] Loading tournament:', currentTournamentId);

        // Set up real-time listener
        unsubscribeGameListener = tournamentRef.onSnapshot((doc) => {
            _connectivity?.noteSnapshot();
            if (!doc.exists) {
                console.error('[Team Controls] Tournament not found');
                sessionStorage.setItem('homeNotice', 'That tournament no longer exists. Pick one below or ask the admin.');
                window.location.href = 'home.html';
                return;
            }

            gameData = doc.data();
            console.log('[Team Controls] Tournament data loaded:', gameData);

            // Cache tournament context for the shared navbar and cross-page
            // navigation — same pattern admin.js/god-app.js/home.html use.
            // Without this, arriving here directly via a tournamentId URL
            // param (e.g. a shared team.html link) works fine for the page
            // itself, but the navbar — which only ever reads storage, never
            // the URL — keeps showing "No tournament".
            sessionStorage.setItem('currentTournamentId', currentTournamentId);
            localStorage.setItem('currentTournamentId', currentTournamentId);
            sessionStorage.setItem('currentTournamentName', gameData.name || currentTournamentId);
            localStorage.setItem('currentTournamentName', gameData.name || currentTournamentId);
            if (typeof window.initNavbar === 'function') window.initNavbar();

            // Find team (use string comparison to handle type mismatches)
            teamData = gameData.teams?.find(t => String(t.id) === String(currentTeamId));

            if (!teamData) {
                console.error('[Team Controls] Team not found in tournament');
                sessionStorage.setItem('homeNotice', 'That team is not in this tournament any more. Ask the admin which team you are on.');
                window.location.href = 'home.html';
                return;
            }

            // Verify user is on this team
            const isTeamMember = teamData.players?.some(p => p.uid === currentUser.uid);

            if (!isTeamMember) {
                console.error('[Team Controls] User is not a member of this team');
                sessionStorage.setItem('homeNotice', 'You are not on that team. Your own team is under "Go to my team".');
                window.location.href = 'home.html';
                return;
            }

            console.log('[Team Controls] Team membership verified');

            // Tournament + team chat — mount once; later snapshots just update gameData
            if (window.ChatModule && !window._chatModule) {
                window._chatModule = new ChatModule({
                    tournamentId: currentTournamentId,
                    teamId: String(currentTeamId),
                    resolveSenderName: (u) => _nickForUid(u.uid, u.displayName)
                });
                window._chatModule.mount();
            }

            // Dispatch teamLoaded event for theme application
            window.dispatchEvent(new CustomEvent('teamLoaded', {
                detail: { teamId: currentTeamId }
            }));

            // Render all sections (skip if nothing display-relevant changed)
            const newSignature = window.RenderSignature.computeFieldSignature(
                gameData, window.RenderSignature.EXCLUDED_KEYS
            );
            if (newSignature !== _prevRenderSignature) {
                _prevRenderSignature = newSignature;
                renderScoreStrip();
                renderPhaseBanner();
                renderTeammates();
                renderSpellCards();
                renderDrinkCounter();
                renderActiveConditions();
                renderBoard();
                renderCurrentMatch();
                renderUpcomingMatches();
                renderRecentEvents();
                checkForVoting();
                renderPhaseOverlays();
                renderChallengePanel();
                renderChallengeNotices();
                renderAttention();
            }
        }, (error) => {
            console.error('[Team Controls] Error loading tournament:', error);
            showStatus('Error loading tournament data: ' + error.message, 'error');
        });

        _startConnectivityProbe(tournamentRef);

        // Real Discord channel mapping (slot+side -> channel id -> name),
        // configured on god.html's Discord Setup tab. Separate docs from
        // the main tournament doc, so they need their own listeners; a
        // change here only affects the Discord badge, so just re-render
        // the pieces that show it rather than the whole page.
        const discordConfigRef = tournamentRef.collection('discordConfig');
        unsubscribeDiscordConfigListener = discordConfigRef.doc('state').onSnapshot((doc) => {
            discordChannelConfig = doc.exists ? doc.data() : null;
            if (gameData) { renderTeammates(); renderPhaseOverlays(); }
        }, (error) => {
            console.error('[Team Controls] Error loading discordConfig/state:', error);
        });
        unsubscribeDiscordChannelCacheListener = discordConfigRef.doc('channelCache').onSnapshot((doc) => {
            discordChannelCache = doc.exists ? (doc.data().channels || []) : [];
            if (gameData) { renderTeammates(); renderPhaseOverlays(); }
        }, (error) => {
            console.error('[Team Controls] Error loading discordConfig/channelCache:', error);
        });

    } catch (error) {
        console.error('[Team Controls] Error in loadTournamentData:', error);
        showStatus('Error loading tournament: ' + error.message, 'error');
    }
}

/**
 * Resolve the real Discord channel name for one side of a match, from the
 * tournament's Discord config (god.html's Discord Setup tab) -- NOT from
 * the legacy match.discordChannels counter, which is an arbitrary 1-5
 * value assigned at match-creation time with no relationship to any real
 * Discord channel (see assignDiscordAndLobby() in admin.js).
 * @param {Object} match - queue entry; needs .slot (1 or 2)
 * @param {string} mySideId - 'TEAM_A' or 'TEAM_B'
 * @returns {string|null} the configured channel's display name, or null
 */
function _resolveDiscordChannelName(match, mySideId) {
    const slotChannels = discordChannelConfig?.slotChannels;
    if (!slotChannels || match.slot === undefined || match.slot === null) return null;

    const pair = slotChannels[String(match.slot)];
    if (!pair) return null;

    const channelId = pair[mySideId === 'TEAM_B' ? 1 : 0];
    if (!channelId) return null;

    const channel = discordChannelCache.find(c => String(c.channelId) === String(channelId));
    return channel?.name || null;
}

/**
 * Resolve player display name from registry (linked name) with fallback to legacy name
 */
function _resolvePlayerName(player) {
    if (player.id && window.PlayerUtils && gameData?.players) {
        const info = window.PlayerUtils.getPlayerDisplayInfo(gameData, player.id);
        if (info.name && info.name !== 'Unknown') return info.name;
    }
    return player.name || 'Player';
}

/**
 * Get per-player win counts from game history
 */
function _getPlayerWinCounts() {
    const wins = {};
    (gameData?.gameHistory || []).forEach(match => {
        (match.winningPlayerIds || []).forEach(id => {
            wins[id] = (wins[id] || 0) + 1;
        });
    });
    return wins;
}

/**
 * Render score strip showing all teams (matches view.html style)
 */
function renderScoreStrip() {
    const container = document.getElementById('scoreStrip');
    if (!container) return;

    const teams = gameData.teams || [];
    const playerWins = _getPlayerWinCounts();
    // Rank by total points: phones show the strip as a standings list
    // (CSS `order: var(--rank)`); desktop keeps the original team order.
    const rankOf = new Map([...teams]
        .sort((a, b) => (b.points || 0) - (a.points || 0))
        .map((t, i) => [String(t.id), i + 1]));

    container.innerHTML = teams.map(team => {
        const color = getHexColor(team.color);
        const players = team.players || [];
        // `points` is the whole score (wins + heart income). Derive the
        // split — each win is +1 — instead of summing two sources, which
        // counted every win twice.
        const totalPts = team.points || 0;
        const victoryPts = Math.min(team.gamesWon || 0, totalPts);
        const hexPts = Math.max(0, totalPts - victoryPts);
        const isYou = String(team.id) === String(currentTeamId);

        const playersHtml = players.map((p, i) => {
            const name = _resolvePlayerName(p);
            const w = p.id ? (playerWins[p.id] || 0) : 0;
            const sep = i < players.length - 1 ? '<span class="sc-psep">&middot;</span>' : '';
            // Match wins carry the same trophy as the TV standings; never a star glyph (owner's rule).
            const trophy = typeof iconSvg === 'function' ? iconSvg('trophy', '#c8b37e')
                : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/></svg>';
            return `<div class="sc-player"><span class="sc-pname">${name}</span><span class="sc-pstar"><span class="star" title="Match wins">${trophy}</span><span class="pcount">${w}</span></span></div>${sep}`;
        }).join('');

        return `
            <div class="sc ${isYou ? 'is-you' : ''}" style="--c: ${color}; --rank: ${rankOf.get(String(team.id))};">
                <span class="sc-rank">${rankOf.get(String(team.id))}</span>
                <div class="sc-tname-area"><span class="sc-tname">${team.name || 'Team ' + team.id}</span></div>
                <div class="sc-players-area">${playersHtml}</div>
                <div class="sc-score-area">
                    <span class="sc-score-num w">${victoryPts}</span>
                    <span class="sc-score-num pts">${hexPts}</span>
                    <span class="sc-score-num total">${totalPts}</span>
                </div>
            </div>
        `;
    }).join('');
}

// ==================== PHASE BANNER (game flow state) ====================

/**
 * Player-facing guide for every tournament phase: what is happening and
 * what the player should do. `action: true` = the player must act now.
 */
const PHASE_GUIDE = {
    pre_game_setup:   { icon: ICON_SVGS.settings,   name: 'Setup',                    desc: 'The admin is preparing the round. Sit tight.' },
    scoring_vp:       { icon: ICON_SVGS.trophy,     name: 'Scoring — Victory Points', desc: 'Victory points are being tallied. Watch the board!' },
    scoring_hex:      { icon: ICON_SVGS.hexagon,    name: 'Scoring — Hex Points', desc: 'Hex control points are being tallied. Watch the board!' },
    hex_placement_1:  { icon: ICON_SVGS.map,        name: 'Hex Placement — Game 1', desc: 'Match 1 winners place their hex tiles on the board.' },
    spell_window_1:   { icon: ICON_SVGS.sparkles,   name: 'Spell Window',             desc: 'Teams may cast spells.' },
    hex_placement_2:  { icon: ICON_SVGS.map,        name: 'Hex Placement — Game 2', desc: 'Match 2 winners place their hex tiles on the board.' },
    challenges:       { icon: ICON_SVGS.swords,     name: 'Challenges',               desc: 'Teams may issue challenges over contested hexes.' },
    spell_window_2:   { icon: ICON_SVGS.sparkles,   name: 'Spell Window',             desc: 'Teams may cast spells.' },
    challenge_game:   { icon: ICON_SVGS.gamepad2,   name: 'Challenge Game',           desc: 'A challenge game is being played.' },
    spell_window_3:   { icon: ICON_SVGS.sparkles,   name: 'Spell Window',             desc: 'Teams may cast spells.' },
    board_resolved:   { icon: ICON_SVGS.shield,     name: 'Board Resolved',           desc: 'The board is settled. Matches are up next.' },
    spell_window_4:   { icon: ICON_SVGS.sparkles,   name: 'Spell Window',             desc: 'Teams may cast spells.' },
    matches_in_progress: { icon: ICON_SVGS.gamepad2, name: 'Matches',  desc: 'Match 1 and Match 2 are running — see below for your assignment.' },
    round_advance:    { icon: ICON_SVGS.skipForward, name: 'Round Advancing',          desc: 'Moving on to the next round...' },
    break:            { icon: ICON_SVGS.pause,      name: 'Break',                    desc: 'Take a breather — the tournament resumes shortly.' },
    tournament_end:   { icon: ICON_SVGS.trophy,     name: 'Tournament Complete',      desc: 'Thanks for playing! Final results are on the board.' }
};


// Which rulebook chapter explains the current phase (TOP5: help in place).
const PHASE_RULE_ANCHOR = {
    pre_game_setup: 'round', scoring_vp: 'scoring', scoring_hex: 'scoring',
    hex_placement_1: 'tile-placement', hex_placement_2: 'tile-placement',
    spell_window_1: 'spells', spell_window_2: 'spells', spell_window_3: 'spells', spell_window_4: 'spells',
    challenges: 'challenge', challenge_game: 'challenge', board_resolved: 'board',
    matches_in_progress: 'matches', round_advance: 'round', break: 'round', tournament_end: 'scoring'
};

/**
 * Render the game-flow banner: which phase the tournament is in and what
 * the player should be doing right now.
 */
function renderPhaseBanner() {
    const el = document.getElementById('phaseBanner');
    if (!el) return;

    const phaseName = gameData?.currentPhase?.name;
    if (!phaseName) {
        el.style.display = 'none';
        return;
    }

    const guide = PHASE_GUIDE[phaseName] ||
        { icon: ICON_SVGS.info, name: phaseName.replace(/_/g, ' '), desc: '' };
    let desc = guide.desc;
    let action = guide.action === true;

    // Spell windows: describe whose turn it is
    if (phaseName.startsWith('spell_window')) {
        if (!gameData.spellsActive) {
            desc = 'Spell phase — resolved by the tournament admin.';
        } else {
            const sp = gameData.spellPhase;
            const currentTurnTeam = sp?.isActive ? sp.turnOrder?.[sp.currentTeamIndex] : null;
            const isCompleted = (sp?.teamsCompleted || []).includes(currentTeamId);
            if (isCompleted) {
                desc = 'Your spell turn is done. Waiting for the other teams...';
            } else if (currentTurnTeam === currentTeamId) {
                desc = 'It is YOUR turn — cast a spell or pass!';
                action = true;
            } else if (currentTurnTeam != null) {
                const team = gameData.teams?.find(t => t.id === currentTurnTeam);
                desc = `${team?.name || 'Team ' + currentTurnTeam} is choosing a spell...`;
            }
        }
    }

    // Match 1 / Match 2 progress independently now — describe whichever
    // slot our own team's match actually belongs to, not a single global
    // "the" match phase.
    if (phaseName === 'matches_in_progress') {
        const mySlot = _getMyActiveSlot();
        const sub = mySlot ? (gameData.currentPhase?.slots?.[mySlot] || 'setup') : null;

        if (sub === 'lobby') {
            const r = (gameData.lobbyReady || {})[currentUser?.uid] || {};
            // Discord readiness is written automatically when the bot moves
            // the player into voice — the only manual confirm is the game
            // lobby, and only when the tournament's lobby check is on.
            const needLobby = _lobbyConfirmRequired();
            const confirmed = !needLobby || r.gameLobby === true || r.ready === true;
            if (confirmed) {
                desc = needLobby
                    ? 'You are confirmed. Waiting for the remaining players...'
                    : `Match ${mySlot} — join the game lobby; Discord moves you automatically and the match starts when everyone is in.`;
                action = false;
            } else {
                desc = `Match ${mySlot} — you'll be moved into Discord automatically. Confirm once you're in the game lobby.`;
                action = true;
            }
        } else if (sub === 'playing') {
            const queue = gameData.gameQueue || [];
            const ourLive = queue.find(m => m.status === 'ongoing' && !m.isBreak && _matchInvolvesUs(m));
            if (ourLive) {
                const gameName = getGameDisplayName(ourLive.gameId || ourLive.gameType || ourLive.game);
                desc = `Your match is live — play ${gameName}! Vote on the result when it ends.`;
                action = true;
            } else {
                desc = 'Matches are live. Not playing? Watch and cheer!';
            }
        } else if (sub === 'setup') {
            desc = `Match ${mySlot} — review your assignment for this round.`;
            action = true;
        } else if (sub === 'done' || !mySlot) {
            desc = 'Waiting on the other match to finish this round.';
        }
    }

    // Challenges never got the setup->lobby->playing->done sub-phase slots
    // matches_in_progress has -- challenge_game is a flat phase whose ready
    // check lives in gameData.currentPhase.challengeLobbyState, the same
    // field openChallengeLobby()/isChallengeLobbyActive() (phase-manager.js)
    // read and write. Mirror the matches_in_progress 'lobby'/'playing'
    // branches above so a challenge participant gets the same "join
    // Discord + confirm the game lobby" guidance instead of the old static
    // "A challenge game is being played." string.
    if (phaseName === 'challenge_game') {
        const myChallenge = _getMyActiveChallenge();

        if (myChallenge) {
            const lobbyActive = gameData.currentPhase?.challengeLobbyState === 'lobby';
            if (lobbyActive) {
                const r = (gameData.lobbyReady || {})[currentUser?.uid] || {};
                const needLobby = _lobbyConfirmRequired();
                const confirmed = !needLobby || r.gameLobby === true || r.ready === true;
                if (confirmed) {
                    desc = needLobby
                        ? 'You are confirmed for the challenge game. Waiting for the remaining players...'
                        : 'Join the challenge game lobby; Discord moves you automatically and the game starts when everyone is in.';
                    action = false;
                } else {
                    desc = "You're in the challenge game — you'll be moved into Discord automatically. Confirm once you're in the game lobby.";
                    action = true;
                }
            } else if (myChallenge.status === 'ongoing') {
                const gameName = getGameDisplayName(myChallenge.gameId || myChallenge.gameType || myChallenge.game);
                desc = `Your challenge game is live — play ${gameName}! Vote on the result when it ends.`;
                action = true;
            } else {
                desc = 'A challenge game involving your team is queued up — the lobby will open shortly.';
                action = true;
            }
        } else {
            desc = 'A challenge game is being played. Not playing? Watch and cheer!';
        }
    }

    const round = gameData?.currentPhase?.roundNumber || gameData?.currentRound;

    el.className = 'phase-banner' + (action ? ' action-needed' : '');
    el.innerHTML = `
        <span class="phase-banner-icon">${guide.icon}</span>
        ${round ? `<span class="phase-banner-round">Round ${round}</span>` : ''}
        <span class="phase-banner-name">${guide.name}</span>
        <span class="phase-banner-desc">${desc}</span>
        ${action ? '<span class="phase-banner-action">Action needed</span>' : ''}
        <a class="phase-banner-help" href="../rulebook.html#${PHASE_RULE_ANCHOR[phaseName] || 'overview'}" target="_blank" rel="noopener" title="How this phase works (rulebook)" aria-label="How this phase works (rulebook)">?</a>
    `;
    el.style.display = 'flex';
}

/**
 * Render teammates list
 */
function renderTeammates() {
    const container = document.getElementById('teammatesList');

    if (!teamData.players || teamData.players.length === 0) {
        container.innerHTML = '<p style="text-align: center; opacity: 0.5;">No teammates assigned</p>';
        return;
    }

    const myLobbySlot = gameData?.currentPhase?.name === 'matches_in_progress' ? _getMyActiveSlot() : null;
    const isLobbyPhase = !!myLobbySlot && gameData?.currentPhase?.slots?.[myLobbySlot] === 'lobby';
    const lobbyReady = gameData?.lobbyReady || {};
    const needLobby = _lobbyConfirmRequired();

    // Find match assignment info for this team (discord channel, side label, lobby creator)
    const matchInfo = _getTeamMatchInfo();

    container.innerHTML = teamData.players.map(player => {
        const isYou = player.uid === currentUser.uid;
        const playerName = _escapeHtmlSafe(_resolvePlayerName(player));

        // Lobby ready status for this player
        let readyHTML = '';
        if (player.uid) {
            const r = lobbyReady[player.uid] || {};
            const gl = r.gameLobby === true || r.ready === true;
            const dc = r.discord === true || r.ready === true;
            const canClick = isLobbyPhase;

            if (isLobbyPhase && !needLobby) {
                // Lobby check off: nothing to press, only the bot's Discord move shows
                readyHTML = `
                    <div class="teammate-ready-indicators">
                        <span class="teammate-ready-icon ${dc ? 'on' : ''}" title="Discord — moved automatically by the bot">&#x1F3A7;${dc ? '&#x2713;' : ''}</span>
                    </div>`;
            } else if (isLobbyPhase) {
                // Clickable for yourself AND teammates — team members can
                // confirm Discord/lobby status on each other's behalf
                const uidArg = isYou ? '' : `, '${player.uid}'`;
                const confirmTitle = isYou ? '' : `title="Confirm on behalf of ${playerName.replace(/"/g, '&quot;')}"`;
                readyHTML = `
                    <div class="teammate-ready-buttons">
                        <span class="teammate-ready-icon ${dc ? 'on' : ''}" title="Discord — moved automatically by the bot">&#x1F3A7;${dc ? '&#x2713;' : ''}</span>
                        <button class="teammate-ready-btn ${gl ? 'is-ready' : ''}" ${gl ? 'disabled' : ''} ${confirmTitle}
                                onclick="event.stopPropagation(); setReadyStatus('gameLobby'${uidArg})">
                            &#x1F3AE; ${gl ? '&#x2713;' : 'Lobby'}
                        </button>
                    </div>`;
            } else {
                // Outside the lobby phase, show status indicators only
                readyHTML = `
                    <div class="teammate-ready-indicators">
                        <span class="teammate-ready-icon ${dc ? 'on' : ''}">&#x1F3A7;</span>
                        ${needLobby ? `<span class="teammate-ready-icon ${gl ? 'on' : ''}">&#x1F3AE;</span>` : ''}
                    </div>`;
            }
        }

        return `
            <div class="teammate-item ${isYou ? 'you' : ''}">
                ${isYou ? '<span class="you-label">YOU</span>' : ''}
                <div class="teammate-info-row">
                    <div class="teammate-name">${playerName}</div>
                    ${readyHTML}
                </div>
            </div>
        `;
    }).join('');

    // Show match assignment details (Discord channel + side) below the player list
    if (matchInfo.hasMatch) {
        let assignmentHTML = '<div class="teammate-assignment-info">';
        if (matchInfo.discordChannel) {
            assignmentHTML += `<div class="assignment-badge discord-badge">&#x1F3A7; Discord Channel <strong>${_escapeHtmlSafe(matchInfo.discordChannel)}</strong></div>`;
        }
        if (matchInfo.sideLabel) {
            assignmentHTML += `<div class="assignment-badge side-badge">&#x1F3AE; Game Lobby <strong>${matchInfo.sideLabel}</strong></div>`;
        }
        assignmentHTML += '</div>';
        container.insertAdjacentHTML('beforeend', assignmentHTML);
    }
}

/**
 * Find the current team's match assignment info (Discord channel, side label).
 */
function _getTeamMatchInfo() {
    const result = { hasMatch: false, discordChannel: null, sideLabel: null };
    const queue = gameData?.gameQueue || [];

    for (const match of queue) {
        if (match.isBreak || match.status === 'completed') continue;
        const sides = match.teams || match.sides || [];

        // Uses getMatchSidePlayers() (same dual-shape resolution as
        // renderReadinessStatus/renderMatchCard) instead of reading
        // side.players[] directly -- real queue entries are teams[].playerIds,
        // which side.players[] never matches.
        const resolved = sides.map(side => ({ side, players: getMatchSidePlayers(side) }));
        const onMyTeam = p =>
            (p.teamId !== undefined && p.teamId !== null && String(p.teamId) === String(currentTeamId)) ||
            teamData.players?.some(tp => (p.uid && tp.uid === p.uid) || (p.id !== undefined && String(tp.id) === String(p.id)) || tp.name === p.name);
        // A split team sits on BOTH sides of a 5v5: the logged-in player's own
        // side decides the label and the Discord channel, not whichever
        // teammate the side list happens to name first.
        const mine = resolved.find(({ players }) => players.some(_isCurrentUserPlayer)) ||
            resolved.find(({ players }) => players.some(onMyTeam));
        const mySide = mine?.side;

        if (!mySide) continue;

        result.hasMatch = true;
        const mySideId = mySide.id || 'TEAM_A';

        // Discord channel, resolved from the tournament's real config
        result.discordChannel = _resolveDiscordChannelName(match, mySideId);

        // Side label: TEAM_A → "Side A", TEAM_B → "Side B"
        const sideIndex = sides.indexOf(mySide);
        const sideLetter = mySideId.replace('TEAM_', '');
        result.sideLabel = sideLetter.length === 1
            ? `Side ${sideLetter}`
            : `Side ${String.fromCharCode(65 + sideIndex)}`;

        break; // Use first active match
    }

    return result;
}

/**
 * One-shot flag: a hold-and-release cycle on a .card-flip element fires a
 * native `click` immediately after mouseup/touchend (press-without-drag is
 * normal DOM behavior). That click would otherwise trigger the card's
 * normal click action (open detail modal / cast spell) the instant a peek
 * ends. Click handlers that sit behind a card-flip must call
 * _consumeCardClickSuppression() first and bail out if it returns true.
 */
let _suppressNextCardClick = false;

function _consumeCardClickSuppression() {
    if (_suppressNextCardClick) {
        _suppressNextCardClick = false;
        return true;
    }
    return false;
}

/**
 * Event-delegated hold-to-reveal: mousedown/touchstart flips a .card-flip
 * to its real-art face, mouseup/touchend/touchcancel/pointer-leaves-card
 * flips it back. Delegated on a stable ancestor container since
 * renderSpellCards()/_renderSpellPhaseHand() replace the container's
 * innerHTML on every Firestore snapshot, which would otherwise drop
 * per-card listeners on every render.
 *
 * mouseleave doesn't bubble (its event path is target-only), so it can't
 * be caught via delegation on an ancestor. 'mouseout' does bubble; checking
 * relatedTarget for "still inside this card" gives the same "pointer left
 * the card" signal through a delegatable event.
 */
function attachHoldToReveal(container) {
    if (!container) return;

    const reveal = (e) => {
        const card = e.target.closest('.card-flip');
        if (card) card.classList.add('revealed');
    };
    const unreveal = (e) => {
        const card = e.target.closest('.card-flip');
        if (!card) return;
        if (card.classList.contains('revealed')) _suppressNextCardClick = true;
        card.classList.remove('revealed');
    };

    container.addEventListener('mousedown', reveal);
    container.addEventListener('touchstart', reveal, { passive: true });
    container.addEventListener('mouseup', unreveal);
    container.addEventListener('touchend', unreveal);
    container.addEventListener('touchcancel', unreveal);
    container.addEventListener('mouseout', (e) => {
        const card = e.target.closest('.card-flip');
        if (card && !card.contains(e.relatedTarget)) unreveal(e);
    });
}

/**
 * Resolve a spell card's illustrated artwork URL, or null if this spell
 * has none (the legacy pre-illustration draft cards, e.g.). Same
 * BOARDGAME_BASE-relative pattern as resolveGameImage().
 */
function resolveSpellImage(def) {
    if (!def?.image) return null;
    if (def.image.startsWith('http')) return def.image;
    return (window.BOARDGAME_BASE || '..') + '/' + def.image;
}

/** Card-back image shown by default on every spell card until held. */
function _spellCardBackUrl() {
    return (window.BOARDGAME_BASE || '..') + '/shared/images/spell-cards/card-back.png';
}

/**
 * Render spell cards sidebar (uses new spellPiles data model)
 */
function renderSpellCards() {
    const section = document.getElementById('spellCardsSection');
    const container = document.getElementById('spellCardsList');
    const countDisplay = document.getElementById('spellCardsCount');
    if (!container || !countDisplay) return;

    if (!gameData?.spellsActive) {
        if (section) section.style.display = 'none';
        return;
    }
    if (section) section.style.display = '';

    // New data model: spellPiles per team
    const pile = gameData?.spellPiles?.[String(currentTeamId)];
    const hand = pile?.hand || [];

    // Fallback to legacy spellCards
    const cards = hand.length > 0 ? hand : (teamData?.spellCards || []);

    countDisplay.textContent = cards.length;

    if (cards.length === 0) {
        container.innerHTML = '<p class="empty-state-inline">No spell cards available</p>';
        return;
    }

    const defs = gameData?.spellDefinitions || {};
    const cardBack = _spellCardBackUrl();
    container.innerHTML = cards.map((spellId, idx) => {
        const def = defs[spellId] || {};
        const name = _escapeHtmlSafe(def.nameEn || def.name || spellId);
        const desc = _escapeHtmlSafe(def.descriptionEn || def.description || '');
        const img = resolveSpellImage(def);
        const thumb = img ? `<img class="spell-card-thumb" src="${img}" alt="" loading="lazy">` : '';
        return `
            <div class="spell-card card-flip" onclick="viewSpellDetail('${spellId}')">
                <div class="card-flip-inner">
                    <div class="card-flip-face card-flip-back">
                        <img src="${cardBack}" alt="" loading="lazy">
                    </div>
                    <div class="card-flip-face card-flip-front">
                        ${thumb}
                        <div class="spell-card-name">${name}</div>
                        <div class="spell-card-desc">${desc.substring(0, 80)}${desc.length > 80 ? '...' : ''}</div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

/** View spell detail in a modal */
function viewSpellDetail(spellId) {
    if (_consumeCardClickSuppression()) return;

    const defs = gameData?.spellDefinitions || {};
    const def = defs[spellId];
    if (!def) return;

    const name = _escapeHtmlSafe(def.name || spellId);
    const nameEn = _escapeHtmlSafe(def.nameEn || '');
    const desc = _escapeHtmlSafe(def.descriptionEn || def.description || '');
    const img = resolveSpellImage(def);
    const artHtml = img
        ? `<div class="card-flip" id="spellDetailFlip" style="margin-bottom: 14px;">
             <div class="card-flip-inner">
               <div class="card-flip-face card-flip-back">
                 <img src="${_spellCardBackUrl()}" alt="" style="width: 100%; border-radius: 8px; display: block;">
               </div>
               <div class="card-flip-face card-flip-front">
                 <img src="${img}" alt="" style="width: 100%; border-radius: 8px; display: block;" loading="lazy">
               </div>
             </div>
           </div>`
        : '';

    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10000;';
    modal.innerHTML = `
        <div style="background: var(--bg-panel, rgba(20, 22, 30, 0.95)); padding: 25px; border-radius: 12px; max-width: 450px; width: 90%; color: white; border: 2px solid rgba(168,85,247,0.4);">
            ${artHtml}
            <h3 style="color: #a855f7; margin-top: 0;">${name}</h3>
            ${nameEn ? `<p style="color: #9aa1ad; font-size: 0.85rem; margin-top: -10px;">${nameEn}</p>` : ''}
            <p style="font-size: 0.8rem; color: #64748b; text-transform: uppercase;">${def.type || ''} &bull; ${def.rarity || ''} &bull; ${def.timing || ''}</p>
            <p style="line-height: 1.6; color: #cbd5e1;">${desc}</p>
            <button class="btn secondary" onclick="this.closest('div[style]').remove()" style="width: 100%; margin-top: 15px;">Close</button>
        </div>
    `;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });

    if (img) {
        const flipEl = modal.querySelector('#spellDetailFlip');
        const reveal = () => flipEl.classList.add('revealed');
        const unreveal = () => flipEl.classList.remove('revealed');
        flipEl.addEventListener('mousedown', reveal);
        flipEl.addEventListener('touchstart', reveal, { passive: true });
        flipEl.addEventListener('mouseup', unreveal);
        flipEl.addEventListener('touchend', unreveal);
        flipEl.addEventListener('touchcancel', unreveal);
        flipEl.addEventListener('mouseleave', unreveal);
    }
}

/** Render the spell phase overlay (shown/hidden based on current phase) */
function renderSpellPhaseOverlay() {
    const overlay = document.getElementById('spellPhaseOverlay');
    if (!overlay) return;

    const phaseName = gameData?.currentPhase?.name;
    if (!phaseName || !phaseName.startsWith('spell_window')) {
        overlay.style.display = 'none';
        return;
    }

    overlay.style.display = 'flex';
    // Hidden by default; only the "waiting for another team's turn" branch
    // below re-shows it. Reset here (rather than in every branch) since
    // this function fully re-renders the overlay on every call.
    const preSkipEl = document.getElementById('spellPreSkipContainer');
    if (preSkipEl) preSkipEl.style.display = 'none';

    if (!gameData.spellsActive) {
        document.getElementById('spellPhaseTurnStatus').textContent = 'Spell phase — resolved by the tournament admin.';
        document.getElementById('spellHandCards').innerHTML = '';
        document.getElementById('spellPhaseActions').style.display = 'none';
        document.getElementById('spellTurnCompletedMsg').style.display = 'none';
        return;
    }

    const sp = gameData.spellPhase;
    if (!sp || !sp.isActive) {
        // Spell phase but no active turn order — waiting for initialization
        document.getElementById('spellPhaseTurnStatus').textContent = 'Spell phase starting...';
        document.getElementById('spellHandCards').innerHTML = '';
        document.getElementById('spellPhaseActions').style.display = 'none';
        document.getElementById('spellTurnCompletedMsg').style.display = 'none';
        return;
    }

    const currentTurnTeam = sp.turnOrder?.[sp.currentTeamIndex];
    const isOurTurn = currentTurnTeam === currentTeamId;
    const isCompleted = (sp.teamsCompleted || []).includes(currentTeamId);
    const statusEl = document.getElementById('spellPhaseTurnStatus');
    const actionsEl = document.getElementById('spellPhaseActions');
    const completedEl = document.getElementById('spellTurnCompletedMsg');

    if (isCompleted) {
        statusEl.textContent = 'Your turn is complete.';
        statusEl.style.color = ''; // reached directly from the "your turn" branch, which sets purple
        actionsEl.style.display = 'none';
        completedEl.style.display = '';
        _renderSpellPhaseHand(false);
    } else if (isOurTurn) {
        // A team that pre-committed to skipping (checkbox ticked before its
        // turn arrived) auto-passes the instant its turn starts, with no
        // extra confirmation -- checking the box earlier already was the
        // confirmation. _autoSkipInFlight guards against firing endSpellTurn()
        // again on every snapshot while the write round-trips (isOurTurn
        // stays true until teamsCompleted reflects the pass).
        if (sp.preSkip?.[String(currentTeamId)] === true && !_autoSkipInFlight) {
            _autoSkipInFlight = true;
            endSpellTurn().finally(() => { _autoSkipInFlight = false; });
            statusEl.textContent = 'Skipping your spell turn (pre-committed)...';
            statusEl.style.color = '#a855f7';
            actionsEl.style.display = 'none';
            completedEl.style.display = 'none';
            _renderSpellPhaseHand(false);
            return;
        }
        statusEl.textContent = 'It is YOUR TURN! Select a spell to cast or pass.';
        statusEl.style.color = '#a855f7';
        actionsEl.style.display = '';
        completedEl.style.display = 'none';
        _renderSpellPhaseHand(true);
    } else {
        const team = gameData.teams?.find(t => t.id === currentTurnTeam);
        statusEl.textContent = `Waiting... ${team?.name || 'Team ' + currentTurnTeam} is choosing...`;
        statusEl.style.color = '';
        actionsEl.style.display = 'none';
        completedEl.style.display = 'none';
        _renderSpellPhaseHand(false);
        _renderPreSkipCheckbox(sp);
    }
}

/** Render spell hand as large cards in the spell phase overlay */
function _renderSpellPhaseHand(interactive) {
    const container = document.getElementById('spellHandCards');
    if (!container) return;

    const pile = gameData?.spellPiles?.[String(currentTeamId)];
    const hand = pile?.hand || [];
    const defs = gameData?.spellDefinitions || {};

    if (hand.length === 0) {
        container.innerHTML = '<p style="opacity: 0.5; text-align: center; padding: 20px;">No spell cards in hand</p>';
        return;
    }

    const cardBack = _spellCardBackUrl();
    container.innerHTML = hand.map((spellId) => {
        const def = defs[spellId] || {};
        const name = _escapeHtmlSafe(def.name || spellId);
        const nameEn = _escapeHtmlSafe(def.nameEn || '');
        const desc = _escapeHtmlSafe(def.descriptionEn || def.description || '');
        const clickAttr = interactive ? `onclick="selectSpellToCast('${spellId}')"` : '';
        const img = resolveSpellImage(def);
        const backFace = `
            <div class="card-flip-face card-flip-back">
                <img src="${cardBack}" alt="" loading="lazy">
            </div>`;

        // Illustrated cards already have the name/description printed on
        // the art itself (same card the table uses physically) — show just
        // the image, matching the physical card 1:1. Cards with no art yet
        // (the legacy pre-illustration drafts) fall back to the text layout.
        if (img) {
            return `
                <div class="spell-phase-card spell-phase-card-art card-flip ${interactive ? 'interactive' : 'disabled'}" ${clickAttr}>
                    <div class="card-flip-inner">
                        ${backFace}
                        <div class="card-flip-face card-flip-front">
                            <img class="spell-phase-card-image" src="${img}" alt="${name}" loading="lazy">
                        </div>
                    </div>
                </div>
            `;
        }
        return `
            <div class="spell-phase-card card-flip ${interactive ? 'interactive' : 'disabled'}" ${clickAttr}>
                <div class="card-flip-inner">
                    ${backFace}
                    <div class="card-flip-face card-flip-front">
                        <div class="spell-phase-card-name">${name}</div>
                        ${nameEn ? `<div class="spell-phase-card-type">${nameEn}</div>` : ''}
                        <div class="spell-phase-card-type">${def.type || ''} &bull; ${def.rarity || ''}</div>
                        <div class="spell-phase-card-desc">${desc}</div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

/** Select and cast a spell during the spell phase */
async function selectSpellToCast(spellId) {
    if (_consumeCardClickSuppression()) return;

    const defs = gameData?.spellDefinitions || {};
    const def = defs[spellId];
    if (!def) { showStatus('Spell not found', 'error'); return; }

    // Confirmation
    const confirmed = await showSpellConfirmation(def);
    if (!confirmed) return;

    // Target selection if needed
    let targetData = {};
    if (requiresTarget(def)) {
        targetData = await getSpellTarget(def);
        if (!targetData) return; // User cancelled
    }

    await castSpellViaFirestore(spellId, targetData);
}

/** Cast a spell by writing directly to Firestore (same pattern as lobbyReady) */
async function castSpellViaFirestore(spellId, targetData) {
    const pile = gameData?.spellPiles?.[String(currentTeamId)];
    if (!pile) { showStatus('No spell pile found', 'error'); return; }

    const handIndex = pile.hand.indexOf(spellId);
    if (handIndex === -1) { showStatus('Card not in hand', 'error'); return; }

    const defs = gameData?.spellDefinitions || {};
    const def = defs[spellId] || {};

    // Build updated hand and used pile
    const newHand = [...pile.hand];
    newHand.splice(handIndex, 1);
    const newUsed = [...(pile.usedPile || []), spellId];

    // Build spell history entry
    const historyEntry = {
        timestamp: new Date().toISOString(),
        spellId,
        spellName: def.name || spellId,
        teamId: currentTeamId,
        teamName: teamData?.name || 'Team ' + currentTeamId,
        targetData: targetData,
        roundNumber: gameData?.currentPhase?.roundNumber || 0,
        result: { success: true }
    };

    // Build active effect if applicable
    const effectEntry = _buildActiveEffect(spellId, def, targetData);

    try {
        const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
        const update = {
            [`spellPiles.${currentTeamId}.hand`]: newHand,
            [`spellPiles.${currentTeamId}.usedPile`]: newUsed,
            [`spellPhase.teamsCompleted`]: firebase.firestore.FieldValue.arrayUnion(currentTeamId),
            spellHistory: firebase.firestore.FieldValue.arrayUnion(historyEntry)
        };

        if (effectEntry) {
            update.activeEffects = firebase.firestore.FieldValue.arrayUnion(effectEntry);
        }

        await tournamentRef.update(update);
        showStatus(`Cast ${def.name || spellId}!`, 'success');
    } catch (error) {
        console.error('[Team Controls] Error casting spell:', error);
        showStatus('Error casting spell: ' + error.message, 'error');
    }
}

/** End spell turn without casting (pass) */
async function endSpellTurn() {
    try {
        const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
        await tournamentRef.update({
            [`spellPhase.teamsCompleted`]: firebase.firestore.FieldValue.arrayUnion(currentTeamId)
        });
        showStatus('Turn passed.', 'info');
    } catch (error) {
        console.error('[Team Controls] Error ending spell turn:', error);
        showStatus('Error: ' + error.message, 'error');
    }
}

/**
 * Write this team's pre-commit "skip spells this window" choice. Scoped to
 * the current spell window only — SpellEngine.beginSpellPhase() resets
 * spellPhase.preSkip to {} every time a new spell window opens. Freely
 * reversible up until the moment the team's turn is actually processed.
 */
async function _setSpellPreSkip(checked) {
    try {
        const tournamentRef = window.firebaseDB.collection('tournaments').doc(currentTournamentId);
        await tournamentRef.update({
            [`spellPhase.preSkip.${currentTeamId}`]: checked
        });
    } catch (error) {
        console.error('[Team Controls] Error setting spell pre-skip:', error);
        showStatus('Error: ' + error.message, 'error');
        if (gameData?.spellPhase) _renderPreSkipCheckbox(gameData.spellPhase);
    }
}

/** Render the pre-skip checkbox, shown only in the "not your turn yet" branch of renderSpellPhaseOverlay(). */
function _renderPreSkipCheckbox(sp) {
    const el = document.getElementById('spellPreSkipContainer');
    if (!el) return;
    const checked = sp.preSkip?.[String(currentTeamId)] === true;
    el.style.display = '';
    el.innerHTML = `
        <label class="spell-preskip-label">
            <input type="checkbox" ${checked ? 'checked' : ''} onchange="_setSpellPreSkip(this.checked)">
            We will skip spells this time
        </label>
    `;
}

/** Build an active effect entry for Type B spells */
function _buildActiveEffect(spellId, def, targetData) {
    const effectType = def.effect?.type;
    if (!effectType) return null;

    // Only create visible effects for condition/buff types
    const conditionTypes = ['ban', 'silence', 'shield', 'multiplier', 'streak_bonus',
        'permanent_buff', 'modifier', 'counter', 'reminder'];
    if (!conditionTypes.includes(effectType)) return null;

    const currentRound = gameData?.currentPhase?.roundNumber || 0;
    const casterName = teamData?.name || 'Team ' + currentTeamId;
    let displayText = `${casterName} cast ${def.nameEn || def.name}`;
    let icon = ICON_SVGS.wandSparkles;

    if (effectType === 'ban' && targetData?.bannedElement) {
        const tTeam = gameData?.teams?.find(t => String(t.id) === String(targetData.targetTeamId));
        displayText = `${tTeam?.name || 'Team'} cannot use "${targetData.bannedElement}" next match`;
        icon = ICON_SVGS.ban;
    } else if (effectType === 'silence' && targetData?.targetPlayerName) {
        displayText = `${targetData.targetPlayerName} cannot speak or use mic next match`;
        icon = ICON_SVGS.volumeX;
    } else if (effectType === 'shield') {
        displayText = `${casterName}'s tiles are protected until next round`;
        icon = ICON_SVGS.shield;
    } else if (effectType === 'multiplier') {
        displayText = `${casterName}: 2x points & tiles if top 2 finish`;
        icon = ICON_SVGS.sparkles;
    } else if (effectType === 'permanent_buff') {
        displayText = `${casterName}: each heart capture = +1 bonus point`;
        icon = ICON_SVGS.gem;
    } else if (effectType === 'modifier') {
        displayText = `${casterName}: next room hex draw = double cards`;
        icon = ICON_SVGS.dices;
    } else if (effectType === 'counter') {
        // Generic — see the matching note in spell-engine.js's
        // _buildDisplayText: this shape covers both Rift of Deep Knowledge
        // and Taitava vastaisku / sarja3-k4, which mean different things.
        displayText = `${casterName}: ${def.nameEn || def.name} ready`;
        icon = ICON_SVGS.shield;
    }

    const expiresAfterRound = (effectType === 'permanent_buff' || effectType === 'counter' || effectType === 'streak_bonus')
        ? null : currentRound + 1;

    return {
        id: `eff_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        spellId: spellId,
        spellName: def.name || spellId,
        spellNameEn: def.nameEn || '',
        category: ['ban', 'silence', 'reminder'].includes(effectType) ? 'condition' : 'buff',
        castByTeamId: currentTeamId,
        castInRound: currentRound,
        target: targetData || {},
        displayText: displayText,
        icon: icon,
        expiresAfterRound: expiresAfterRound,
        isExpired: false,
        // Counter cards can carry multiple uses (Taitava vastaisku starts at
        // 1, boosted by sarja3-k6's outcome 3) — set here so the client-cast
        // path matches executeSpellEffect's _handleCounter() shape even
        // though this card family isn't Process-gated.
        ...(effectType === 'counter' ? { usesRemaining: def.effect?.uses || 1 } : {})
    };
}

/** Render active conditions for this team */
function renderActiveConditions() {
    const section = document.getElementById('activeConditionsSection');
    const list = document.getElementById('activeConditionsList');
    if (!section || !list) return;

    const effects = (gameData?.activeEffects || []).filter(e => !e.isExpired);
    const relevant = effects.filter(eff =>
        eff.castByTeamId === currentTeamId ||
        String(eff.target?.teamId) === String(currentTeamId)
    );

    if (relevant.length === 0) {
        section.style.display = 'none';
        return;
    }

    section.style.display = '';
    list.innerHTML = relevant.map(eff => {
        const isOnUs = String(eff.target?.teamId) === String(currentTeamId) && eff.castByTeamId !== currentTeamId;
        const borderColor = isOnUs ? '#ef4444' : '#a855f7';
        const text = _escapeHtmlSafe(eff.displayText || '');
        const name = _escapeHtmlSafe(eff.spellName || '');
        return `
            <div style="padding: 8px; margin: 4px 0; border-left: 3px solid ${borderColor};
                        background: rgba(168,85,247,0.05); border-radius: 4px; font-size: 0.85rem;">
                <span>${eff.icon || ICON_SVGS.wandSparkles}</span>
                <strong>${name}</strong>: ${text}
                ${eff.expiresAfterRound != null ? `<span style="color: #9aa1ad;"> (until R${eff.expiresAfterRound})</span>` : ''}
            </div>
        `;
    }).join('');
}

/** Check if spell requires target selection */
function requiresTarget(spell) {
    const targetTypes = ['opponent-card', 'opponent-team', 'opponent-player', 'board', 'adjacent-enemies', 'match'];
    return targetTypes.includes(spell.targetType);
}

/** Show spell confirmation dialog */
function showSpellConfirmation(spell) {
    return new Promise((resolve) => {
        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10000;';
        const name = _escapeHtmlSafe(spell.name || '');
        const desc = _escapeHtmlSafe(spell.descriptionEn || spell.description || '');
        modal.innerHTML = `
            <div style="background: var(--bg-panel, rgba(20, 22, 30, 0.95)); padding: 25px; border-radius: 12px; max-width: 450px; width: 90%; color: white; border: 2px solid rgba(168,85,247,0.4);">
                <h3 style="color: #a855f7; margin-top: 0;">Cast Spell</h3>
                <h4 style="color: white;">${name}</h4>
                <p style="color: #9aa1ad; font-size: 0.85rem;">${spell.type || ''} &bull; ${spell.rarity || ''}</p>
                <p style="line-height: 1.6; color: #cbd5e1;">${desc}</p>
                <div style="display: flex; gap: 10px; margin-top: 20px;">
                    <button id="confirmSpellBtn" class="btn primary" style="flex: 1;">Cast Spell</button>
                    <button id="cancelSpellBtn" class="btn secondary" style="flex: 1;">Cancel</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector('#confirmSpellBtn').onclick = () => { modal.remove(); resolve(true); };
        modal.querySelector('#cancelSpellBtn').onclick = () => { modal.remove(); resolve(false); };
        modal.addEventListener('click', (e) => { if (e.target === modal) { modal.remove(); resolve(false); } });
    });
}

/** Get spell target selection (team or player picker) */
async function getSpellTarget(spell) {
    const targetType = spell.targetType;

    if (targetType === 'opponent-team' || targetType === 'opponent-card') {
        return _pickTargetTeam(spell);
    }
    if (targetType === 'opponent-player') {
        return _pickTargetPlayer(spell);
    }
    if (targetType === 'match') {
        return _pickTargetMatch(spell);
    }
    // Other types: return empty (board, self, adjacent handled automatically)
    return {};
}

/**
 * Show modal to pick a confirmed match this team was involved in (Rematch).
 * Only the actual revert is admin-side (executed via SpellEngine on
 * god.html, wired to UndoManager) — this just records WHICH match the
 * casting team wants reverted, most-recent first.
 */
function _pickTargetMatch(spell) {
    return new Promise((resolve) => {
        const history = gameData?.gameHistory || [];
        const relevant = history.filter(h =>
            (h.winningTeamIds || []).some(id => String(id) === String(currentTeamId)) ||
            (h.losingTeamIds || []).some(id => String(id) === String(currentTeamId))
        ).slice(-10).reverse();

        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10001;';

        if (relevant.length === 0) {
            modal.innerHTML = `
                <div style="background: var(--bg-panel, rgba(20, 22, 30, 0.95)); padding: 25px; border-radius: 12px; max-width: 450px; width: 90%; color: white; border: 2px solid rgba(168,85,247,0.4);">
                    <h3 style="color: #a855f7; margin-top: 0;">Select Match to Rematch</h3>
                    <p style="color: #9aa1ad;">No completed matches found for your team.</p>
                    <button class="btn secondary" id="noMatchCancelBtn" style="width: 100%; margin-top: 10px;">Close</button>
                </div>
            `;
            document.body.appendChild(modal);
            modal.querySelector('#noMatchCancelBtn').onclick = () => { modal.remove(); resolve(null); };
            modal.addEventListener('click', (e) => { if (e.target === modal) { modal.remove(); resolve(null); } });
            return;
        }

        modal.innerHTML = `
            <div style="background: var(--bg-panel, rgba(20, 22, 30, 0.95)); padding: 25px; border-radius: 12px; max-width: 450px; width: 90%; color: white; border: 2px solid rgba(168,85,247,0.4);">
                <h3 style="color: #a855f7; margin-top: 0;">Select Match to Rematch</h3>
                <div id="targetMatchList" style="display: flex; flex-direction: column; gap: 8px; margin: 15px 0; max-height: 300px; overflow-y: auto;">
                    ${relevant.map(h => {
                        const won = (h.winningTeamIds || []).some(id => String(id) === String(currentTeamId));
                        return `
                        <button class="btn secondary target-match-btn" data-game-id="${_escapeHtmlSafe(String(h.queuedGameId ?? ''))}" data-match-number="${h.matchNumber ?? ''}"
                                style="text-align: left; border-left: 4px solid ${won ? '#22c55e' : '#ef4444'};">
                            Match ${h.matchNumber ?? '?'} &mdash; ${_escapeHtmlSafe(h.game || 'game')} (${won ? 'won' : 'lost'})
                        </button>
                    `; }).join('')}
                </div>
                <button class="btn secondary" id="targetMatchCancelBtn" style="width: 100%; margin-top: 10px;">Cancel</button>
            </div>
        `;
        document.body.appendChild(modal);

        modal.querySelectorAll('.target-match-btn').forEach(btn => {
            btn.onclick = () => {
                modal.remove();
                resolve({
                    gameId: btn.dataset.gameId,
                    matchNumber: btn.dataset.matchNumber ? parseInt(btn.dataset.matchNumber) : null
                });
            };
        });

        modal.querySelector('#targetMatchCancelBtn').onclick = () => { modal.remove(); resolve(null); };
        modal.addEventListener('click', (e) => { if (e.target === modal) { modal.remove(); resolve(null); } });
    });
}

/** Show modal to pick a target team */
function _pickTargetTeam(spell) {
    return new Promise((resolve) => {
        const teams = (gameData?.teams || []).filter(t => t.id !== currentTeamId);
        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10001;';

        const needsBan = spell.effect?.type === 'ban';
        modal.innerHTML = `
            <div style="background: var(--bg-panel, rgba(20, 22, 30, 0.95)); padding: 25px; border-radius: 12px; max-width: 450px; width: 90%; color: white; border: 2px solid rgba(168,85,247,0.4);">
                <h3 style="color: #a855f7; margin-top: 0;">Select Target Team</h3>
                <div id="targetTeamList" style="display: flex; flex-direction: column; gap: 8px; margin: 15px 0;">
                    ${teams.map(t => `
                        <button class="btn secondary target-team-btn" data-team-id="${t.id}"
                                style="text-align: left; border-left: 4px solid ${t.color || '#666'};">
                            ${_escapeHtmlSafe(t.name)}
                        </button>
                    `).join('')}
                </div>
                ${needsBan ? `
                    <div id="banInputSection" style="display: none; margin-top: 10px;">
                        <label style="color: #9aa1ad; font-size: 0.85rem;">What is banned?</label>
                        <input type="text" id="bannedElementInput" placeholder="e.g. AWP, Operator, Sage..."
                               style="width: 100%; padding: 10px; margin-top: 5px; background: rgba(11,13,16,0.6); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; color: white;">
                        <button class="btn primary" id="confirmBanBtn" style="width: 100%; margin-top: 10px;">Confirm Ban</button>
                    </div>
                ` : ''}
                <button class="btn secondary" onclick="this.closest('div[style]').parentElement.remove()" style="width: 100%; margin-top: 10px;">Cancel</button>
            </div>
        `;
        document.body.appendChild(modal);

        let selectedTeamId = null;
        modal.querySelectorAll('.target-team-btn').forEach(btn => {
            btn.onclick = () => {
                selectedTeamId = parseInt(btn.dataset.teamId);
                if (needsBan) {
                    document.getElementById('banInputSection').style.display = '';
                    modal.querySelectorAll('.target-team-btn').forEach(b => b.style.opacity = '0.5');
                    btn.style.opacity = '1';
                } else {
                    modal.remove();
                    resolve({ targetTeamId: selectedTeamId });
                }
            };
        });

        if (needsBan) {
            modal.querySelector('#confirmBanBtn')?.addEventListener('click', () => {
                const banned = document.getElementById('bannedElementInput')?.value?.trim();
                if (!banned) { showStatus('Enter what is banned', 'error'); return; }
                modal.remove();
                resolve({ targetTeamId: selectedTeamId, bannedElement: banned });
            });
        }

        modal.addEventListener('click', (e) => { if (e.target === modal) { modal.remove(); resolve(null); } });
    });
}

/** Show modal to pick a target player */
function _pickTargetPlayer(spell) {
    return new Promise((resolve) => {
        const teams = (gameData?.teams || []).filter(t => t.id !== currentTeamId);
        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10001;';

        let playersHtml = '';
        teams.forEach(t => {
            const players = t.players || [];
            players.forEach(p => {
                playersHtml += `
                    <button class="btn secondary target-player-btn" data-team-id="${t.id}" data-player-name="${_escapeHtmlSafe(p.name || p.displayName || '')}" data-player-uid="${p.uid || ''}"
                            style="text-align: left; border-left: 4px solid ${t.color || '#666'};">
                        ${_escapeHtmlSafe(p.name || p.displayName || 'Player')} <span style="color:#9aa1ad;">(${_escapeHtmlSafe(t.name)})</span>
                    </button>
                `;
            });
        });

        modal.innerHTML = `
            <div style="background: var(--bg-panel, rgba(20, 22, 30, 0.95)); padding: 25px; border-radius: 12px; max-width: 450px; width: 90%; color: white; border: 2px solid rgba(168,85,247,0.4);">
                <h3 style="color: #a855f7; margin-top: 0;">Select Target Player</h3>
                <div style="display: flex; flex-direction: column; gap: 8px; margin: 15px 0; max-height: 300px; overflow-y: auto;">
                    ${playersHtml}
                </div>
                <button class="btn secondary" onclick="this.closest('div[style]').parentElement.remove()" style="width: 100%; margin-top: 10px;">Cancel</button>
            </div>
        `;
        document.body.appendChild(modal);

        modal.querySelectorAll('.target-player-btn').forEach(btn => {
            btn.onclick = () => {
                modal.remove();
                resolve({
                    targetTeamId: parseInt(btn.dataset.teamId),
                    targetPlayerName: btn.dataset.playerName,
                    targetPlayerId: btn.dataset.playerUid
                });
            };
        });

        modal.addEventListener('click', (e) => { if (e.target === modal) { modal.remove(); resolve(null); } });
    });
}

/** Safe HTML escape helper */
/** A team name in its team colour, escaped (owner's rule 2026-12-05). */
function _teamNameHtml(name) {
    return window.TeamNameColors ? TeamNameColors.html(name, gameData?.teams) : _escapeHtmlSafe(name);
}

function _escapeHtmlSafe(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

/**
 * Render game board with all effects enabled by default
 */
let boardModule = null;

function renderBoard() {
    const hexBoardContainer = document.getElementById('hexBoard');

    if (!boardRenderer) {
        boardModule = new BoardModule();
        boardRenderer = new BoardRenderer(hexBoardContainer, boardModule, {
            responsive: true,
            showHeartImages: true
        });
        // Enable all effects by default (no toggle panel)
        document.body.classList.add('effect-hex-images', 'effect-heart-glow', 'effect-pulse-hearts', 'effect-rooms');
        // Phones: pinch-zoom the board, tap a hex for its details
        if (window.BoardZoom) window.BoardZoom.attach(boardRenderer, { onHexTap: showHexInfo });
    }

    // Switch to the tournament's board (Legacy / Version 2) before drawing.
    // Done before the stylesheet is first built so it is built for this board.
    if (window.BoardLayouts.sync(boardModule, boardRenderer, gameData)) _prevBoardSignature = null;

    // applyHexImages() builds a static, board-state-independent stylesheet
    // (same coordinate rules every time for a given board) — build it once, not per render. BoardLayouts.sync() rewrites it if the board version changes.
    if (!_hexImagesBuilt) {
        applyHexImages(true);
        _hexImagesBuilt = true;
    }

    const boardSignature = window.RenderSignature.computeBoardSignature(gameData?.board, gameData?.rooms);
    if (boardSignature === _prevBoardSignature) return;
    _prevBoardSignature = boardSignature;

    boardRenderer.render(gameData);
    applyTeamColorsToBoard();
}

const HEX_TYPE_LABELS = {
    'mountain-heart': 'Mountain heart',
    'side-heart': 'Heart',
    'starting-location': 'Starting hex',
    'room': 'Room',
    'normal': 'Hex',
};

/** Tap-a-hex details (phones, via BoardZoom). Reads gameData only. */
function showHexInfo(hexEl) {
    if (!window.BoardZoom || !boardModule) return;
    const coord = hexEl.dataset.coord || '';
    const m = /^q(-?\d+)r(-?\d+)$/.exec(coord);
    if (!m) return;
    const q = Number(m[1]), r = Number(m[2]);
    const type = boardModule.getHexType(q, r);
    const isRoom = type === 'room' || (gameData?.rooms || []).includes(coord);
    const income = (window.HEART_INCOME || {})[type] || 0;
    const ownerId = gameData?.board?.[coord];
    const owner = ownerId != null ? gameData?.teams?.find(t => String(t.id) === String(ownerId)) : null;
    const mine = owner && String(owner.id) === String(currentTeamId);

    const label = HEX_TYPE_LABELS[type] || 'Hex';
    const ownerHtml = owner
        ? `<span class="hex-info-swatch" style="background:${_escapeHtmlSafe(owner.color || '#8a8fa0')}"></span>` +
          `${_escapeHtmlSafe(owner.name || 'Team ' + owner.id)}${mine ? ' <span class="hex-info-you">YOU</span>' : ''}`
        : '<span class="hex-info-muted">Unclaimed</span>';
    const notes = [];
    if (income) notes.push(`Pays its holder ${income} VP for every scoring match they hold it through.`);
    if (isRoom && type !== 'room') notes.push('Room');

    window.BoardZoom.showSheet(`
        <div class="hex-info">
            <div class="hex-info-title">${_escapeHtmlSafe(label)} <span class="hex-info-coord">${_escapeHtmlSafe(coord)}</span></div>
            <div class="hex-info-row"><span class="hex-info-key">Held by</span><span class="hex-info-val">${ownerHtml}</span></div>
            ${notes.map(n => `<p class="hex-info-note">${_escapeHtmlSafe(n)}</p>`).join('')}
        </div>`);
}

/**
 * Apply team-N CSS classes to hexes for color overlays
 */
function applyTeamColorsToBoard() {
    document.querySelectorAll('.board-hex').forEach(hex => {
        hex.classList.remove('team-1', 'team-2', 'team-3', 'team-4', 'team-5', 'team-6');
        const coord = hex.dataset.coord;
        if (gameData?.board && gameData.board[coord]) {
            hex.classList.add(`team-${gameData.board[coord]}`);
        }
    });
}

/**
 * Apply hex terrain images dynamically via CSS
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
 * Render current match information
 */
function renderCurrentMatch() {
    const container = document.getElementById('currentMatchDisplay');
    // Scope to matches involving the viewing player's own team -- otherwise
    // this panel shows whichever match happens to be "current" tournament-
    // wide, regardless of who is playing it (same class of bug fixed for
    // "Your Next Match" via renderMatchCardsWithDiscord()/_matchInvolvesUs()).
    const matchesSource = (gameData.gameQueue || gameData.selectedGames || []).filter(_matchInvolvesUs);

    if (matchesSource.length === 0) {
        container.innerHTML = '<div class="empty-state">No matches scheduled</div>';
        return;
    }

    // Find current match
    let currentMatch = null;
    if (gameData.currentTurn) {
        currentMatch = matchesSource.find(
            g => g.game === gameData.currentTurn.game || g.gameNumber === gameData.currentTurn.game
        );
    }
    if (!currentMatch) {
        currentMatch = matchesSource.find(m =>
            m.status === 'pending' || m.status === 'waiting' || m.status === 'upcoming' || m.status === 'scheduled' || !m.status
        );
    }

    if (!currentMatch) {
        container.innerHTML = '<div class="empty-state">Waiting for next game...</div>';
        return;
    }

    const isActiveMatch = gameData.currentTurn && (currentMatch.game === gameData.currentTurn.game || currentMatch.gameNumber === gameData.currentTurn.game);
    const gameName = getGameDisplayName(currentMatch.gameId || currentMatch.gameType || currentMatch.game);

    container.innerHTML = renderMatchCard(currentMatch, gameName, isActiveMatch ? 'live' : 'next');

    window.currentDisplayedMatchId = currentMatch.game || currentMatch.gameNumber;
}

/**
 * Render a match card in view.html style
 */
function renderMatchCard(match, gameName, type) {
    const sidesData = match.teams || match.sides || [];
    const statusLabel = type === 'live' ? 'LIVE' : type === 'next' ? 'NEXT' : '';
    const cardClass = type === 'live' ? 'mc-live' : type === 'next' ? 'mc-next' : 'mc-queued';

    let sidesHTML = '';
    if (sidesData.length >= 2) {
        const sideCards = sidesData.map((side) => {
            const players = getMatchSidePlayers(side);
            const isOurSide = players.some(p =>
                teamData.players?.some(tp => tp.id === p.id || tp.uid === p.uid || tp.name === p.name)
            );
            const sideColor = players.length > 0 ? players[0].color : '#8a8fa0';
            const playersHTML = players.map(p =>
                `<span class="mc-player" style="color: ${p.color};">${p.name}</span>`
            ).join('');

            return `<div class="mc-side ${isOurSide ? 'mc-you' : ''}" style="--sc: ${sideColor};">
                ${playersHTML}
            </div>`;
        });

        sidesHTML = sideCards.join('<div class="mc-vs">VS</div>');
    }

    return `
        <div class="mc ${cardClass}">
            <div class="mc-top">
                <span class="mc-game">${gameName}</span>
                ${statusLabel ? `<span class="mc-badge mc-badge-${type}">${statusLabel}</span>` : ''}
            </div>
            <div class="mc-matchup">${sidesHTML}</div>
        </div>
    `;
}

/**
 * Resolve match side to player objects with name and color.
 * Handles both formats:
 *   - New: { id, playerIds: [...] }
 *   - Legacy: { players: [{ name, uid, ... }] }
 */
/**
 * Firebase uid for a player registry id: the registry entry first, then the
 * team rosters. Queue sides written by admin.js carry the legacy
 * `players: [{ id, name, originalTeamId }]` shape with NO uid, and lobbyReady
 * plus every "is this me" check are keyed by uid.
 */
function _uidForPlayerId(playerId) {
    if (playerId === undefined || playerId === null) return null;
    const fromRegistry = gameData?.players?.[playerId]?.uid;
    if (fromRegistry) return fromRegistry;
    for (const team of (gameData?.teams || [])) {
        const hit = (team.players || []).find(p => String(p.id) === String(playerId));
        if (hit?.uid) return hit.uid;
    }
    return null;
}

/** Is this resolved side player the logged-in user (by uid, or by the roster id linked to that uid)? */
function _isCurrentUserPlayer(p) {
    const myUid = currentUser?.uid;
    if (!myUid) return false;
    if (p.uid && p.uid === myUid) return true;
    const mine = teamData?.players?.find(tp => tp.uid === myUid);
    return !!mine && mine.id !== undefined && String(mine.id) === String(p.id);
}

function getMatchSidePlayers(side) {
    if (!side) return [];

    // New format: playerIds array — resolve via PlayerUtils or gameData
    if (side.playerIds && Array.isArray(side.playerIds)) {
        return side.playerIds.map(playerId => {
            const name = resolveCurrentPlayerName(playerId, null, 'Player');
            // Determine team from registry or slot notation
            let teamId = null;
            if (gameData.players?.[playerId]?.teamId) {
                teamId = gameData.players[playerId].teamId;
            } else if (window.PlayerUtils) {
                const info = window.PlayerUtils.getPlayerDisplayInfo(gameData, playerId);
                teamId = info.teamId;
            } else {
                // Optimizer slot notation fallback
                const slotMatch = typeof playerId === 'string' && playerId.match(/^(\d+)[a-z]$/);
                if (slotMatch) teamId = parseInt(slotMatch[1]);
            }
            const teamColor = teamId ? getTeamColorById(teamId) : '#8a8fa0';
            // playerId here is the PLAYER REGISTRY key (e.g. "p_zcqiaf93"),
            // never the linked Firebase Auth uid -- lobbyReady and
            // currentUser.uid comparisons need the real uid, resolved from
            // the registry entry (null until the slot is linked).
            const uid = _uidForPlayerId(playerId);
            return { id: playerId, uid, name, color: teamColor, teamId };
        });
    }

    // Legacy format: players array with embedded data
    if (side.players && Array.isArray(side.players)) {
        return side.players.map(p => {
            const playerId = p.id || p.uid;
            const teamId = p.originalTeamId;

            // Resolve current name from live data (embedded name may be stale after player linking)
            let name = resolveCurrentPlayerName(playerId, teamId, p.name);

            const color = p.originalTeamColor ? getHexColor(p.originalTeamColor) :
                          teamId ? getTeamColorById(teamId) : '#8a8fa0';
            return { id: playerId, uid: p.uid || _uidForPlayerId(playerId), name, color, teamId };
        });
    }

    return [];
}

/**
 * Get team color by team ID from gameData
 */
function getTeamColorById(teamId) {
    if (!teamId || !gameData?.teams) return '#8a8fa0';
    const team = gameData.teams.find(t => String(t.id) === String(teamId));
    return team?.color ? getHexColor(team.color) : '#8a8fa0';
}

/**
 * Resolve current player name from live data.
 * Queue entries embed player names at creation time, but those become stale
 * when players are linked/replaced. This resolves the current name by checking:
 * 1. PlayerUtils registry (p_xxx IDs)
 * 2. gameData.players registry directly
 * 3. Team players array by ID match
 * 4. Optimizer slot notation (e.g. "1a" = team 1, player index 0)
 */
function resolveCurrentPlayerName(playerId, teamId, fallbackName) {
    const name = fallbackName || 'Player';
    if (!playerId) return name;

    // 1. Try PlayerUtils (handles p_xxx registry IDs)
    if (window.PlayerUtils) {
        const info = window.PlayerUtils.getPlayerDisplayInfo(gameData, playerId);
        if (info.name && info.name !== 'Unknown') return info.name;
    }

    // 2. Direct registry lookup
    if (gameData.players && gameData.players[playerId]?.name) {
        return gameData.players[playerId].name;
    }

    // 3. Search team players by ID — resolve from registry
    for (const team of (gameData.teams || [])) {
        const player = (team.players || []).find(p => p.id === playerId);
        if (player) return _resolvePlayerName(player);
    }

    // 4. Optimizer slot notation (e.g. "1a" → team 1, index 0; "2b" → team 2, index 1)
    const slotMatch = typeof playerId === 'string' && playerId.match(/^(\d+)([a-z])$/);
    if (slotMatch) {
        const slotTeamId = parseInt(slotMatch[1]);
        const slotIdx = slotMatch[2].charCodeAt(0) - 97; // 'a'=0, 'b'=1
        const team = (gameData.teams || []).find(t => String(t.id) === String(slotTeamId));
        if (team?.players?.[slotIdx]) {
            // Resolve from registry first (linked name), fall back to legacy array name
            const p = team.players[slotIdx];
            return _resolvePlayerName(p);
        }
    }

    // 5. If teamId provided, try finding by array position in that team
    if (teamId) {
        const team = (gameData.teams || []).find(t => String(t.id) === String(teamId));
        if (team?.players) {
            // Find the player by matching name (last resort for pre-migration data)
            const tp = team.players.find(p => p.name === name);
            if (tp?.name) return tp.name;
        }
    }

    return name;
}

/**
 * Get display name for a game
 */
function getGameDisplayName(gameId) {
    if (!gameId) return 'Match';
    if (gameData.gameDefinitions && gameData.gameDefinitions[gameId]) {
        return gameData.gameDefinitions[gameId].name || gameId;
    }
    if (typeof GAMES_CONFIG !== 'undefined' && GAMES_CONFIG.games) {
        // GAMES_CONFIG.games is an object keyed by id (see games-config.js),
        // not an array — .find() doesn't exist on it and threw a TypeError
        // unconditionally (gameData.gameDefinitions is never written
        // anywhere, so this fallback always ran). Look it up directly, same
        // as GAMES_CONFIG.getGame()/getGameName() do.
        const game = GAMES_CONFIG.games[gameId];
        if (game) return game.name;
    }
    return gameId;
}

/**
 * Render upcoming matches
 */
function renderUpcomingMatches() {
    const container = document.getElementById('upcomingMatchesList');
    const matchesData = gameData.gameQueue || gameData.selectedGames || gameData.upcomingMatches || gameData.matches || [];

    if (matchesData.length === 0) {
        container.innerHTML = '<p class="empty-state-inline">No upcoming matches scheduled</p>';
        return;
    }

    // Filter: not completed, not current, and involving the viewing
    // player's own team (same scoping as "Your Next Match"/renderCurrentMatch
    // -- otherwise this list shows every team's upcoming matches).
    const displayMatches = matchesData.filter(match => {
        if (!_matchInvolvesUs(match)) return false;
        if (match.status === 'completed') return false;
        const matchId = match.game || match.gameNumber;
        if (window.currentDisplayedMatchId && matchId === window.currentDisplayedMatchId) return false;
        if (gameData.currentTurn && (match.game === gameData.currentTurn.game || match.gameNumber === gameData.currentTurn.game)) return false;
        return true;
    });

    if (displayMatches.length === 0) {
        container.innerHTML = '<p class="empty-state-inline">No upcoming matches scheduled</p>';
        return;
    }

    container.innerHTML = displayMatches.slice(0, 5).map(match => {
        const gameName = getGameDisplayName(match.gameId || match.gameType || match.game);
        return renderMatchCard(match, gameName, 'queued');
    }).join('');
}

/**
 * Get hex color from team color property
 * Converts legacy color names to hex codes matching brand-theme.css
 */
function getHexColor(color) {
    // If already a hex code, return it
    if (color && color.startsWith('#')) {
        return color;
    }

    // Map legacy color names to brand theme hex codes
    const colorMap = {
        'red': '#de392c',      // Team 1 - Red
        'blue': '#2278a3',     // Team 2 - Blue
        'green': '#2e9158',    // Team 3 - Green
        'orange': '#f7ba32',   // Team 4 - Orange
        'yellow': '#f7ba32',   // Alias for orange
        'amber': '#f7ba32',    // Alias for orange
        'purple': '#a855f7',   // Team 5 - Purple
        'pink': '#ec4899',     // Legacy support
        'teal': '#14b8a6',     // Legacy support
        'cyan': '#06b6d4',     // Legacy support
        'lime': '#84cc16',     // Legacy support
        'indigo': '#6366f1'    // Legacy support
    };

    return colorMap[color?.toLowerCase()] || '#2278a3'; // Default to team blue
}

/**
 * Format an ISO timestamp as a short relative time ("5m ago").
 */
function _formatTimeAgo(iso) {
    if (!iso) return '';
    const then = new Date(iso).getTime();
    if (isNaN(then)) return '';
    const mins = Math.floor((Date.now() - then) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Resolve a history player ID to a display name + team color chip.
 */
function _historyPlayerChip(playerId) {
    const name = resolveCurrentPlayerName(playerId, null, 'Player');
    let teamId = gameData.players?.[playerId]?.teamId;
    if (!teamId && window.PlayerUtils) {
        teamId = window.PlayerUtils.getPlayerDisplayInfo(gameData, playerId).teamId;
    }
    const color = teamId ? getTeamColorById(teamId) : null;
    return { name: _escapeHtmlSafe(name), color };
}

/**
 * Check if a gameHistory entry involves this player or their team. History
 * entries store player registry IDs directly on winningPlayerIds/
 * losingPlayerIds (see result-manager.js), not the teams/sides shape
 * _matchInvolvesUs() expects, so this is a separate (but analogous) check.
 * Legacy entries with only winner/loser name strings are matched by name.
 */
function _historyInvolvesUs(event) {
    const ids = [...(event.winningPlayerIds || []), ...(event.losingPlayerIds || [])];
    if (ids.length) {
        return ids.some(id =>
            (currentUser?.uid && id === currentUser.uid) ||
            (teamData?.players?.some(tp => tp.uid === id || tp.id === id))
        );
    }
    const names = [
        ...(Array.isArray(event.winner) ? event.winner : [event.winner]),
        ...(Array.isArray(event.loser) ? event.loser : [event.loser])
    ].filter(Boolean);
    if (names.length) {
        return names.some(name => teamData?.players?.some(tp => tp.name === name));
    }
    // No player info to match against (e.g. generic text events) -- don't
    // hide these, just leave them unscoped.
    return true;
}

/**
 * Render recent events: match results with winners/losers, round,
 * duration and relative time. Scoped to the viewing player's own team so
 * "Recent Events" reads as "your team's recent matches", not a
 * tournament-wide firehose (generic non-match events pass through unscoped).
 */
function renderRecentEvents() {
    const container = document.getElementById('recentEventsList');
    const events = (gameData.gameHistory?.length ? gameData.gameHistory : (gameData.events || []))
        .filter(_historyInvolvesUs);

    if (events.length === 0) {
        container.innerHTML = '<p class="empty-state-inline">No recent events</p>';
        return;
    }

    const recentEvents = events.slice(-10).reverse();

    container.innerHTML = recentEvents.map(event => {
        // Game history entries → result card style
        if (event.winningPlayerIds || event.gameNumber || event.game) {
            const gameName = getGameDisplayName(event.gameId || event.gameType || event.game);

            // Modern entries store player IDs; legacy entries store names
            let winnersHTML, losersHTML;
            if (event.winningPlayerIds?.length || event.losingPlayerIds?.length) {
                winnersHTML = (event.winningPlayerIds || []).map(id => {
                    const chip = _historyPlayerChip(id);
                    return `<span class="rc-player rc-win" ${chip.color ? `style="color: ${chip.color};"` : ''}>${chip.name}</span>`;
                }).join('');
                losersHTML = (event.losingPlayerIds || []).map(id => {
                    const chip = _historyPlayerChip(id);
                    return `<span class="rc-player rc-loss">${chip.name}</span>`;
                }).join('');
            } else {
                const winners = Array.isArray(event.winner) ? event.winner : [event.winner];
                const losers = Array.isArray(event.loser) ? event.loser : [event.loser];
                winnersHTML = winners.filter(Boolean).map(w =>
                    `<span class="rc-player rc-win">${_escapeHtmlSafe(w)}</span>`).join('');
                losersHTML = losers.filter(Boolean).map(l =>
                    `<span class="rc-player rc-loss">${_escapeHtmlSafe(l)}</span>`).join('');
            }

            // Meta line: round, challenge flag, duration, time ago
            const metaParts = [];
            if (event.tournamentRound) metaParts.push(`R${event.tournamentRound}`);
            if (event.isChallenge) metaParts.push('<span class="rc-challenge">CHALLENGE</span>');
            if (event.matchDuration?.durationMinutes) metaParts.push(`${event.matchDuration.durationMinutes} min`);
            const timeAgo = _formatTimeAgo(event.timestamp);
            if (timeAgo) metaParts.push(timeAgo);

            return `
                <div class="rc">
                    <div class="rc-top">
                        <span class="rc-game">${gameName}</span>
                        <span class="rc-meta">${metaParts.join(' &middot; ')}</span>
                    </div>
                    <div class="rc-matchup">
                        <div class="rc-side">${winnersHTML || '<span class="rc-player rc-win">?</span>'}<span class="rc-badge">WIN</span></div>
                        <div class="rc-vs">vs</div>
                        <div class="rc-side rc-loser">${losersHTML || '<span class="rc-player rc-loss">?</span>'}</div>
                    </div>
                </div>
            `;
        }

        // Generic events
        const message = event.text || event.message || event.description || '';
        return `<div class="rc rc-event"><div class="rc-msg">${_escapeHtmlSafe(message)}</div></div>`;
    }).join('');
}

/**
 * Resolve a player's game nick from their auth uid by searching the team
 * rosters. Falls back to the given value (e.g. a name stored on an old
 * vote), never to an email address.
 */
function _nickForUid(uid, fallback) {
    for (const team of (gameData?.teams || [])) {
        const p = (team.players || []).find(tp => tp.uid === uid);
        if (p) return _resolvePlayerName(p);
    }
    return (fallback && !fallback.includes('@')) ? fallback : 'Player';
}

/**
 * Check if a match involves this player or their team.
 * Handles both the full format (teams with playerIds) and legacy sides.
 */
function _matchInvolvesUs(match) {
    const sides = match.teams || match.sides || [];
    return sides.some(side => {
        const players = side.players || side.playerIds || [];
        return players.some(p => {
            const playerId = typeof p === 'string' ? p : (p.id || p.uid);
            const playerName = typeof p === 'string' ? '' : (p.name || '');
            return (currentUser?.uid && playerId === currentUser.uid) ||
                   (teamData?.players?.some(tp => tp.uid === playerId || tp.id === playerId || tp.name === playerName));
        });
    });
}

/**
 * Is a queue entry tagged for the round currently in progress? Untagged
 * matches (roundNumber undefined — legacy/ambiguous) count as belonging,
 * same permissive-by-default policy used throughout the admin-side slot
 * tagging (see phase-manager.js's getSlotRequirements doc comment).
 *
 * Without this, "my active/next match" queries only filtered on
 * isBreak/isChallenge/status/_matchInvolvesUs — with a full multi-round
 * schedule mass-imported ahead of time, EVERY future round's match for
 * this team passed all of those, so the "Your Next Match" panel rendered
 * a card for every remaining match in the tournament instead of just this
 * round's (found during live smoke testing, 2026-08-03).
 */
function _belongsToCurrentRound(match) {
    const currentRound = gameData?.currentPhase?.roundNumber;
    return match.roundNumber === undefined || currentRound === undefined ||
        match.roundNumber === currentRound;
}

// Match ids we've already warned about for missing .slot tags — dedupes the
// console.warn below so it doesn't spam the console on every re-render.
const _warnedUntaggedActiveSlotMatchIds = new Set();

/**
 * Which match slot (1 or 2) our team's active match belongs to this round,
 * or null if we have no active match right now. Match 1 and Match 2 run
 * independently, so this — not the tournament-wide phase — decides what
 * the player should see (lobby check, live match, etc).
 *
 * Returns undefined (falsy, same as "no active match") when the match has
 * no .slot tag, instead of defaulting to slot 1. Defaulting to 1 used to
 * mean a player whose match was genuinely untagged legacy data always got
 * shown slot 1's ready-check/live-match UI even though which match they
 * were actually in was unknown. All current callers already treat a falsy
 * return as "unknown/no slot" (mySlot ? ... : null), so leaving it
 * unresolved here is safe and avoids showing the wrong slot's panel.
 */
function _getMyActiveSlot() {
    const queue = gameData?.gameQueue || [];
    const mine = queue.filter(m => !m.isBreak && !m.isChallenge && m.status !== 'completed' &&
        _belongsToCurrentRound(m) && _matchInvolvesUs(m));
    if (mine.length === 0) return null;
    const ongoing = mine.find(m => m.status === 'ongoing');
    const match = ongoing || mine[0];
    if (match.slot === undefined && !_warnedUntaggedActiveSlotMatchIds.has(match.id)) {
        _warnedUntaggedActiveSlotMatchIds.add(match.id);
        console.warn(`[Team Controls] Match ${match.id} has no .slot tag — cannot determine which match slot's UI to show. Run e2e-cleanup-stale-queue.js to retag or purge stale queue entries.`);
    }
    return match.slot;
}

/**
 * The viewing team's active queued/ongoing challenge match, if any --
 * mirrors _getMyActiveSlot()'s scoping (not completed, involves our team)
 * but for isChallenge matches, which _getMyActiveSlot() deliberately
 * excludes (challenges don't use the Match 1/Match 2 slot sub-phases).
 * Used by renderPhaseOverlays() to surface the same Discord/lobby "Your
 * Next Match" panel for a self-service challenge that normal matches
 * already get, instead of leaving it to show up only in the generic
 * "Upcoming Matches" list with no lobby-join details.
 */
function _getMyActiveChallenge() {
    const queue = gameData?.gameQueue || [];
    // _belongsToCurrentRound() guard is required, not optional -- see
    // _getMyActiveSlot()'s docstring for the 2026-08-03 live-event bug this
    // exact omission caused there (a never-completed entry kept matching
    // "my active match" forever, across rounds). Without it here, a
    // stuck/abandoned challenge from a prior round would pop this panel
    // indefinitely in every later phase where the player has no active
    // normal-slot match.
    return queue.find(m => m.isChallenge === true && m.status !== 'completed' &&
        _belongsToCurrentRound(m) && _matchInvolvesUs(m)) || null;
}

/**
 * Check if voting is available for any of this player's ongoing matches.
 */
function checkForVoting() {
    const section = document.getElementById('votingSection');
    if (!section) return;

    // Use gameQueue (full version) or selectedGames (legacy) as match source
    const matchSource = gameData.gameQueue || gameData.selectedGames || [];

    // First live (ongoing) match involving this player. Voting only makes
    // sense before the admin records a result — once the match is completed
    // or admin-confirmed there is nothing left to vote on.
    const match = matchSource.find(m =>
        m.status === 'ongoing' && !m.adminConfirmed && !m.isBreak && _matchInvolvesUs(m)
    );

    if (!match) {
        section.style.display = 'none';
        return;
    }

    const votes = match.votes || [];
    const userVoted = votes.some(v => v.uid === currentUser?.uid);

    if (userVoted && !_changingVote) {
        // Already voted: show progress and a way to change the vote (votes are
        // open until the admin confirms the result).
        section.style.display = 'block';
        section.classList.add('active');
        _currentVotingMatch = match;
        const myVote = votes.find(v => v.uid === currentUser?.uid);
        document.getElementById('votingMatchInfo').innerHTML =
            '<div style="color: #9aa1ad;">Your vote is in: <strong>' + formatVoteResult(myVote.result) + '</strong>. Waiting for the other players... ' +
            '<button type="button" class="btn-small btn-secondary" onclick="changeVote()" style="margin-left:8px;">Change vote</button></div>';
        document.getElementById('voteOptions').innerHTML = '';
        document.getElementById('submitVoteBtn').style.display = 'none';
        showVotingProgress(match);
    } else {
        document.getElementById('submitVoteBtn').style.display = '';
        showVotingSection(match);
    }
}

/** Match currently displayed in the voting section (used by submitVote) */
let _currentVotingMatch = null;
// True while a player who already voted has the options open again.
let _changingVote = false;
window.changeVote = function() {
    _changingVote = true;
    checkForVoting();
};

/**
 * Show voting section for a match.
 * One side must always win — there is no draw option.
 */
function showVotingSection(match) {
    const section = document.getElementById('votingSection');
    const infoDiv = document.getElementById('votingMatchInfo');
    const optionsDiv = document.getElementById('voteOptions');

    section.style.display = 'block';
    section.classList.add('active');
    _currentVotingMatch = match;

    const gameName = getGameDisplayName(match.gameId || match.gameType || match.game);
    infoDiv.innerHTML = `
        <div style="font-size: 1.1rem; font-weight: bold; color: var(--accent-primary);">
            ${gameName}
        </div>
        <div style="margin-top: 8px;">Match over? Report who won:</div>
    `;

    // One vote option per side (full format uses teams, legacy uses sides)
    const sides = match.teams || match.sides || [];
    optionsDiv.innerHTML = sides.map((side, index) => {
        const players = getMatchSidePlayers(side);
        const names = players.map(p => p.name).join(', ') || 'Unknown players';
        const sideLabel = side.name || `Side ${String.fromCharCode(65 + index)}`;

        return `
            <div class="vote-option" onclick="selectVote('side_${index}_won', ${index})">
                <input type="radio" name="vote" value="side_${index}_won" id="vote_${index}">
                <label for="vote_${index}" style="cursor: pointer;">
                    <div style="font-weight: bold;">${sideLabel} Won</div>
                    <div style="font-size: 0.85rem; opacity: 0.7; margin-top: 4px;">${names}</div>
                </label>
            </div>
        `;
    }).join('');

    // Show existing votes if any
    if (match.votes && match.votes.length > 0) {
        showVotingProgress(match);
    } else {
        document.getElementById('voteProgress').style.display = 'none';
    }
}

/**
 * Select a vote option
 */
function selectVote(voteValue, sideIndex) {
    selectedVote = voteValue;

    // Update UI
    document.querySelectorAll('.vote-option').forEach(el => {
        el.classList.remove('selected');
    });

    event.currentTarget.classList.add('selected');

    // Check the radio button
    const radio = event.currentTarget.querySelector('input[type="radio"]');
    if (radio) radio.checked = true;
}

/**
 * Submit vote.
 * Runs in a transaction and rewrites the whole queue array: Firestore cannot
 * address array elements with dot-notation paths, and concurrent votes from
 * other players must not be lost.
 */
async function submitVote() {
    if (_refuseWhileOffline()) return;
    if (!selectedVote) {
        showStatus('Please select a vote option', 'error');
        return;
    }

    const votingMatch = _currentVotingMatch;
    if (!votingMatch) {
        showStatus('Match not found', 'error');
        return;
    }

    try {
        const db = firebase.firestore();
        const tournamentRef = db.collection('tournaments').doc(currentTournamentId);

        const vote = {
            uid: currentUser.uid,
            playerName: _nickForUid(currentUser.uid, currentUser.displayName),
            result: selectedVote,
            votedAt: new Date().toISOString()
        };

        const consensusReached = await db.runTransaction(async (tx) => {
            const snap = await tx.get(tournamentRef);
            if (!snap.exists) throw new Error('Tournament not found');
            const data = snap.data();

            const queueField = data.gameQueue ? 'gameQueue' : 'selectedGames';
            const queue = (data[queueField] || []).map(m => ({ ...m }));

            // Re-locate the displayed match in fresh data by stable identifiers
            const matchIndex = queue.findIndex(m =>
                (votingMatch.id != null && m.id === votingMatch.id) ||
                (votingMatch.id == null && votingMatch.matchNumber != null && m.matchNumber === votingMatch.matchNumber) ||
                (votingMatch.id == null && votingMatch.matchNumber == null &&
                    (m.game === votingMatch.game && m.gameNumber === votingMatch.gameNumber))
            );
            if (matchIndex === -1) throw new Error('Match not found');

            const match = queue[matchIndex];
            if (match.adminConfirmed || match.status !== 'ongoing') {
                return { alreadyConfirmed: true };
            }

            const votes = [...(match.votes || [])];
            const mine = votes.findIndex(v => v.uid === currentUser.uid);
            let changed = false;
            if (mine >= 0) {
                if (votes[mine].result === vote.result) return { alreadyVoted: true };
                votes[mine] = vote;   // a vote can be changed until the admin confirms
                changed = true;
            } else {
                votes.push(vote);
            }
            match.votes = votes;

            // Consensus check (90% of match players agreeing on one result)
            const totalPlayers = getTotalPlayersInMatch(match);
            const voteCounts = {};
            votes.forEach(v => { voteCounts[v.result] = (voteCounts[v.result] || 0) + 1; });
            const maxVotes = Math.max(...Object.values(voteCounts));
            const agreedResult = Object.keys(voteCounts).find(r => voteCounts[r] === maxVotes);
            const percentage = totalPlayers > 0 ? (maxVotes / totalPlayers) * 100 : 0;

            let consensus = false;
            if (percentage >= 90) {
                match.voteConsensus = {
                    result: agreedResult,
                    percentage: percentage,
                    passedThreshold: true,
                    submittedToAdmin: true,
                    submittedAt: new Date().toISOString()
                };
                consensus = true;
            }

            tx.update(tournamentRef, { [queueField]: queue });
            return { consensus, changed };
        });

        selectedVote = null;
        _changingVote = false;

        if (consensusReached.alreadyConfirmed) {
            showStatus('The admin already confirmed this result — thanks anyway!', 'info');
        } else if (consensusReached.alreadyVoted) {
            showStatus('That is already your vote.', 'info');
        } else if (consensusReached.changed) {
            showStatus('Vote changed.', 'success');
        } else if (consensusReached.consensus) {
            showStatus('🎉 Vote consensus reached! Result submitted to admin for approval.', 'success');
        } else {
            showStatus('Vote submitted successfully!', 'success');
        }

    } catch (error) {
        console.error('[Team Controls] Error submitting vote:', error);
        showStatus('Error submitting vote: ' + error.message, 'error');
    }
}

/**
 * Show voting progress
 */
function showVotingProgress(match) {
    const progressDiv = document.getElementById('voteProgress');
    const listDiv = document.getElementById('voteProgressList');

    progressDiv.style.display = 'block';

    const votes = match.votes || [];
    const totalPlayers = getTotalPlayersInMatch(match);
    const voteCounts = {};

    votes.forEach(vote => {
        voteCounts[vote.result] = (voteCounts[vote.result] || 0) + 1;
    });

    const maxVotes = Math.max(...Object.values(voteCounts));
    const agreementPercentage = totalPlayers > 0 ? (maxVotes / totalPlayers * 100).toFixed(0) : 0;

    listDiv.innerHTML = `
        <div style="margin-bottom: 15px; padding: 10px; background: var(--cream-alpha-05); border-radius: var(--radius-md);">
            <div style="font-weight: bold; color: var(--accent-primary);">
                ${votes.length} of ${totalPlayers} players have voted
            </div>
            ${agreementPercentage >= 90 ?
                '<div style="color: #4ade80; margin-top: 5px;">' + ICON_SVGS.circleCheck + ' Enough players agree. The admin confirms the result.</div>' :
                '<div style="opacity: 0.7; margin-top: 5px;">' + Math.ceil(totalPlayers * 0.9) + ' of ' + totalPlayers + ' must agree for the result to go to the admin automatically. The admin can confirm earlier.</div>'
            }
        </div>
        ${votes.map(vote => `
            <div class="vote-item">
                <span>${_escapeHtmlSafe(_nickForUid(vote.uid, vote.playerName))}</span>
                <span style="color: var(--accent-primary);">${formatVoteResult(vote.result)}</span>
            </div>
        `).join('')}
    `;
}

/**
 * Get total players in a match (full format uses teams, legacy uses sides)
 */
function getTotalPlayersInMatch(match) {
    const sides = match.teams || match.sides || [];
    return sides.reduce((count, side) =>
        count + (side.players?.length || side.playerIds?.length || 0), 0);
}

/**
 * Format vote result for display
 */
function formatVoteResult(result) {
    if (result === 'draw') return 'Draw/Tie';
    if (result.startsWith('side_')) {
        const sideIndex = parseInt(result.split('_')[1]);
        return `Side ${String.fromCharCode(65 + sideIndex)} Won`;
    }
    return result;
}

/**
 * Save team name
 */
async function saveTeamName() {
    const newName = document.getElementById('newTeamNameInput').value.trim();

    if (!newName) {
        showStatus('Please enter a team name', 'error');
        return;
    }

    if (newName === teamData.name) {
        closeEditTeamNameModal();
        return;
    }

    try {
        const db = firebase.firestore();
        const tournamentRef = db.collection('tournaments').doc(currentTournamentId);

        const team = gameData.teams.find(t => String(t.id) === String(currentTeamId));
        if (!team) {
            showStatus('Team not found', 'error');
            return;
        }

        const oldName = team.name;

        // Name history
        if (!team.nameHistory) team.nameHistory = [];
        team.nameHistory.push({
            oldName,
            newName,
            changedAt: new Date().toISOString(),
            changedBy: firebase.auth().currentUser?.uid || 'unknown'
        });

        team.name = newName;

        await tournamentRef.update({
            teams: gameData.teams,
            lastModified: new Date().toISOString()
        });

        showStatus('Team name updated successfully!', 'success');
        closeEditTeamNameModal();

        // Also update user documents with the new team name. Best-effort:
        // players may only write their own user doc, so a rules rejection
        // here must not surface as a rename failure.
        if (teamData.players) {
            try {
                const batch = db.batch();
                let hasBatchOps = false;
                teamData.players.forEach(player => {
                    if (player.uid) {
                        batch.update(db.collection('users').doc(player.uid), {
                            assignedTeamName: newName
                        });
                        hasBatchOps = true;
                    }
                });
                if (hasBatchOps) await batch.commit();
            } catch (batchError) {
                console.warn('[Team Controls] Could not sync assignedTeamName to user docs:', batchError.message);
            }
        }

    } catch (error) {
        console.error('[Team Controls] Error updating team name:', error);
        showStatus('Error updating team name: ' + error.message, 'error');
    }
}

/**
 * Show status message
 */
// ==================== PHASE OVERLAYS (Week 6) ====================

/**
 * Show/hide phase-specific overlays based on current tournament phase.
 */
function renderPhaseOverlays() {
    const currentPhase = gameData.currentPhase?.name;
    const matchSection = document.getElementById('matchPanelSection');
    const spellOverlay = document.getElementById('spellPhaseOverlay');

    // Hide all by default
    if (matchSection) matchSection.style.display = 'none';
    if (spellOverlay) spellOverlay.style.display = 'none';

    const myOverlaySlot = currentPhase === 'matches_in_progress' ? _getMyActiveSlot() : null;
    const mySlotSub = myOverlaySlot ? gameData?.currentPhase?.slots?.[myOverlaySlot] : null;
    // A queued/ongoing challenge never has a Match 1/Match 2 slot sub-phase
    // (see _getMyActiveSlot()'s isChallenge exclusion), so it's checked
    // separately here -- same panel, same Discord/lobby card treatment,
    // just driven by challengeLobbyState instead of currentPhase.slots.
    const myChallenge = mySlotSub ? null : _getMyActiveChallenge();

    if (mySlotSub === 'setup' || mySlotSub === 'lobby') {
        renderMatchPanel(mySlotSub === 'lobby');
        if (matchSection) matchSection.style.display = '';
    } else if (myChallenge) {
        const challengeLobbyOpen = currentPhase === 'challenge_game' &&
            gameData.currentPhase?.challengeLobbyState === 'lobby';
        renderMatchPanel(challengeLobbyOpen);
        if (matchSection) matchSection.style.display = '';
    } else if (currentPhase && currentPhase.startsWith('spell_window')) {
        renderSpellPhaseOverlay();
    }
}

/**
 * Render the single "Your Next Match" panel. The match-assignment cards
 * (game, opponent, Discord channel, lobby creator) are always shown as soon
 * as a match is assigned; the ready-check info (lobby-creator banner,
 * per-team readiness) is revealed in place -- same panel, no overlay swap
 * -- once the TD opens the lobby for this match (isLobbyPhase === true).
 * The actual Discord/Game Lobby toggle buttons live in the Teammates
 * sidebar (renderTeammates()), not here.
 */
function renderMatchPanel(isLobbyPhase) {
    const cardsContainer = document.getElementById('matchAssignmentCards');
    if (cardsContainer) {
        renderMatchCardsWithDiscord(cardsContainer);
    }

    const subtitle = document.getElementById('matchPanelSubtitle');
    const waitingFooter = document.getElementById('matchPanelWaitingFooter');
    const readyControls = document.getElementById('lobbyReadyControls');
    const matchSection = document.getElementById('matchPanelSection');

    if (subtitle) {
        subtitle.textContent = isLobbyPhase
            ? (_lobbyConfirmRequired()
                ? 'Join your game lobby and Discord channel, then confirm ready'
                : 'Join your game lobby and Discord channel; the match starts when everyone is in Discord')
            : 'Review your upcoming match for this round';
    }
    if (waitingFooter) waitingFooter.style.display = isLobbyPhase ? 'none' : '';
    if (readyControls) readyControls.style.display = isLobbyPhase ? '' : 'none';

    // Visually highlight the panel itself (matching the top phase-banner's
    // "action-needed" treatment) whenever the lobby is open and this player
    // hasn't confirmed the game lobby yet -- pure presentation, doesn't touch
    // renderReadinessStatus()'s own readiness rendering below.
    if (matchSection) {
        const r = (gameData.lobbyReady || {})[currentUser?.uid] || {};
        const confirmed = !_lobbyConfirmRequired() || r.gameLobby === true || r.ready === true;
        matchSection.classList.toggle('action-needed', isLobbyPhase && !confirmed);
    }

    if (!isLobbyPhase) return;

    // The self/teammate Discord+Lobby toggle buttons live in the Teammates
    // sidebar (renderTeammates()), not here -- this panel only shows what
    // Teammates doesn't: the lobby-creator call-to-action and the
    // both-teams aggregate readiness.
    renderReadinessStatus();
}

/**
 * Render match cards enriched with Discord channel info. Now also the
 * persistent match-info area shown as soon as a match is assigned (see
 * renderMatchPanel) -- not just the lobby-phase view.
 *
 * Uses the same "which side is mine" resolution as `_matchInvolvesUs()`
 * (checking both the real `teams[].playerIds` shape and the legacy/synthetic
 * `sides[].players[]` shape via `getMatchSidePlayers()`) -- the previous
 * version here only checked `side.players[]`, which never matched a real
 * match (real queue entries are always `teams[].playerIds`), so this card
 * never actually rendered outside of synthetic test data. Found while
 * merging the pre-game/lobby overlays for Task 13.
 */
function renderMatchCardsWithDiscord(container) {
    const queue = gameData.gameQueue || [];

    const teamMatches = queue.filter(match =>
        !match.isBreak && match.status !== 'completed' &&
        _belongsToCurrentRound(match) && _matchInvolvesUs(match)
    );

    if (teamMatches.length === 0) {
        container.innerHTML = '<div class="empty-state">No matches assigned this round. Relax!</div>';
        return;
    }

    container.innerHTML = teamMatches.map(match => {
        const gameId = match.gameType || match.game || '';
        const gameName = resolveGameName(gameId);
        const gameImage = resolveGameImage(gameId);
        const matchNumber = match.matchNumber;
        const gameLabel = matchNumber ? `#${matchNumber} ${gameName}` : gameName;
        const matchTeams = match.teams || match.sides || [];

        // Resolve each side's players uniformly (handles both real and
        // legacy/synthetic side shapes), then find which side is ours.
        const resolvedSides = matchTeams.map(side => ({ side, players: getMatchSidePlayers(side) }));
        // Broad "is this player on my TEAM" check, for finding which side is
        // ours -- deliberately matches any teammate, not just the logged-in
        // player.
        const isOnMyTeam = p => teamData.players?.some(tp => tp.uid === p.id || tp.id === p.id || tp.name === p.name);
        // Narrow "is this specifically the logged-in player" check, for the
        // "YOU" tag -- must NOT reuse isOnMyTeam here, or every teammate on
        // the roster gets tagged "YOU" too.
        const isCurrentUser = p => _isCurrentUserPlayer(p);
        // The logged-in player's own side first (a split team sits on both sides).
        const mine = resolvedSides.find(({ players }) => players.some(isCurrentUser)) ||
            resolvedSides.find(({ players }) => players.some(isOnMyTeam));
        const mySide = mine?.side;
        const mySideId = mySide?.id || 'TEAM_A';

        // Discord channel for our side, resolved from the tournament's real config
        const discordChannel = _resolveDiscordChannelName(match, mySideId);
        const discordHTML = discordChannel
            ? `<div class="discord-channel-badge">${ICON_SVGS.headphones} Discord Channel ${_escapeHtmlSafe(discordChannel)}</div>`
            : '';

        // Show every side's actual players, not a single "opponent team"
        // label -- a split-format side (e.g. the 2v2 half of a linked
        // 3v3+2v2 pair) can draw players from more than one team, so
        // collapsing it to "vs <first player's team>" was often wrong or
        // incomplete. This also directly answers "who am I playing WITH"
        // (teammates on my own side) as well as "who am I playing AGAINST".
        const sidesHTML = resolvedSides.map(({ side, players }) => {
            const isMySide = side === mySide;
            const rowsHTML = players.map(p => {
                const color = getHexColor(p.color);
                const youTag = isCurrentUser(p) ? '<strong>YOU</strong> &middot; ' : '';
                return `<div class="match-side-player" style="color: ${color};">${youTag}${_escapeHtmlSafe(p.name)}</div>`;
            }).join('') || '<div class="match-side-player" style="color:#64748b;">TBD</div>';
            return `<div class="match-side-col${isMySide ? ' match-side-mine' : ''}">${rowsHTML}</div>`;
        }).join('<div class="match-vs">VS</div>');

        return `
            <div class="match-assignment-card">
                ${gameImage ? `<img src="${gameImage}" class="game-image" alt="${gameName}" onerror="this.style.display='none'">` : ''}
                <div class="game-name">${gameLabel}</div>
                <div class="match-sides">${sidesHTML}</div>
                ${discordHTML}
            </div>
        `;
    }).join('');
}

/**
 * Show per-team readiness (two-status) in the lobby overlay.
 */
function renderReadinessStatus() {
    const container = document.getElementById('readyStatus');
    if (!container) return;

    const lobbyReady = gameData.lobbyReady || {};
    const teams = gameData.teams || [];
    const queue = gameData.gameQueue || [];

    // Find team IDs with pending/ongoing matches. Uses getMatchSidePlayers()
    // (same dual-shape resolution as renderMatchCardsWithDiscord/
    // _matchInvolvesUs) instead of reading side.players[] directly -- every
    // real queue entry is teams[].playerIds, which side.players[] never
    // matches, so this used to report "No teams need to ready up." for
    // every real match (documented but left unfixed by Task 13; fixed now).
    const activeTeamIds = new Set();
    queue.forEach(match => {
        if (match.isBreak || match.status === 'completed') return;
        const sides = match.teams || match.sides || [];
        sides.forEach(side => {
            getMatchSidePlayers(side).forEach(p => {
                if (p.teamId !== undefined && p.teamId !== null) activeTeamIds.add(String(p.teamId));
            });
        });
    });

    const teamsHTML = teams
        .filter(team => activeTeamIds.has(String(team.id)))
        .map(team => {
            const players = team.players || [];
            const teamColor = getHexColor(team.color);

            return `
                <div class="ready-team-group">
                    <div class="ready-team-name" style="color: ${teamColor};">
                        ${team.name || 'Team ' + team.id}
                    </div>
                    <div>
                        ${players.map(p => {
                            const r = lobbyReady[p.uid] || {};
                            const needLobby = _lobbyConfirmRequired();
                            const gl = !needLobby || r.gameLobby === true || r.ready === true;
                            const dc = r.discord === true || r.ready === true;
                            const isYou = p.uid === currentUser.uid;
                            return `<span class="ready-player ${gl && dc ? 'is-ready' : 'not-ready'}">
                                ${needLobby ? `<span class="ready-icon ${gl ? 'on' : ''}">${ICON_SVGS.gamepad2}</span>` : ''}
                                <span class="ready-icon ${dc ? 'on' : ''}">${ICON_SVGS.headphones}</span>
                                ${p.name || 'Player'}${isYou ? ' (you)' : ''}
                            </span>`;
                        }).join('')}
                    </div>
                </div>
            `;
        }).join('');

    container.innerHTML = teamsHTML || '<p style="color: var(--text-muted);">No teams need to ready up.</p>';
}

/**
 * Tournament setting: must players confirm the game lobby (default off)?
 * Off: the bot's Discord move alone makes a player ready. Mirrors
 * PhaseManager.lobbyConfirmRequired() on the admin side.
 */
function _lobbyConfirmRequired() {
    return gameData?.lobbyConfirmRequired === true;
}

/**
 * Confirm game-lobby readiness for the current player, or on behalf of a
 * teammate (team members vouch for each other being in the lobby).
 * Discord readiness is no longer player-settable — the bot's automated
 * voice move writes lobbyReady.{uid}.discord itself.
 * @param {'gameLobby'} statusType
 * @param {string} [targetUid]  Teammate's uid; defaults to the current player
 */
async function setReadyStatus(statusType, targetUid = null) {
    if (statusType !== 'gameLobby') {
        console.warn(`[Team Controls] setReadyStatus('${statusType}') ignored — only gameLobby is player-settable`);
        return;
    }
    if (!currentUser || !currentTournamentId) return;
    if (_refuseWhileOffline()) return;

    const uid = targetUid || currentUser.uid;
    const isSelf = uid === currentUser.uid;

    // Only allow confirming for players on our own team
    const teammate = isSelf ? null : teamData?.players?.find(p => p.uid === uid);
    if (!isSelf && !teammate) return;

    const lobbyReady = gameData.lobbyReady || {};
    const existing = lobbyReady[uid] || {};

    // Already set this status
    if (existing[statusType] === true) return;

    const name = isSelf
        ? _nickForUid(currentUser.uid, currentUser.displayName)
        : _resolvePlayerName(teammate);

    try {
        const db = firebase.firestore();
        const tournamentRef = db.collection('tournaments').doc(currentTournamentId);
        const now = new Date().toISOString();

        const update = {
            [`lobbyReady.${uid}.${statusType}`]: true,
            [`lobbyReady.${uid}.${statusType}At`]: now,
            [`lobbyReady.${uid}.teamId`]: currentTeamId,
            [`lobbyReady.${uid}.name`]: name
        };
        if (!isSelf) {
            update[`lobbyReady.${uid}.${statusType}By`] = currentUser.uid;
        }

        await tournamentRef.update(update);

        if (!isSelf) {
            showStatus(`Confirmed ${statusType === 'discord' ? 'Discord' : 'game lobby'} for ${name}`, 'success');
        }
        console.log(`[Team Controls] ${isSelf ? 'Player' : name} marked ${statusType} ready`);
    } catch (error) {
        console.error(`[Team Controls] Error setting ${statusType} ready:`, error);
        showStatus(`Error confirming ${statusType}: ` + error.message, 'error');
    }
}

/**
 * Resolve a game name using the standard fallback chain.
 */
function resolveGameName(gameId) {
    if (gameData.gameDefinitions && gameData.gameDefinitions[gameId]) {
        return gameData.gameDefinitions[gameId].name;
    }
    if (typeof GAMES_CONFIG !== 'undefined' && GAMES_CONFIG.getGameName) {
        return GAMES_CONFIG.getGameName(gameId);
    }
    return gameId || 'Match';
}

/**
 * Resolve a game image URL using the standard fallback chain.
 */
function resolveGameImage(gameId) {
    if (gameData.gameDefinitions && gameData.gameDefinitions[gameId]?.image) {
        const img = gameData.gameDefinitions[gameId].image;
        if (img.startsWith('http')) return img;
        return (window.BOARDGAME_BASE || '..') + '/' + img;
    }
    if (typeof GAMES_CONFIG !== 'undefined' && GAMES_CONFIG.getGame) {
        const game = GAMES_CONFIG.getGame(gameId);
        if (game?.image) {
            return GAMES_CONFIG.resolveImagePath
                ? GAMES_CONFIG.resolveImagePath(game.image)
                : (window.BOARDGAME_BASE || '..') + '/' + game.image;
        }
    }
    return null;
}

// ==================== CHALLENGE (self-service heart-hex dispute) ====================
//
// Team-facing equivalent of admin.html's TD-only "⚔ Challenge" button
// (addChallengeToQueue/updateChallengeHexPicker/confirmChallengeSetup in
// full/scripts/admin.js ~2182-2403). Deliberately NOT a port of that full
// multi-team/multi-player picker -- a team can only ever raise a dispute as
// itself (single side) against whichever other team currently controls a
// contested heart hex, with each side's FULL roster auto-included (no
// player-by-player picking).
//
// Rulebook eligibility rule: a heart-hex dispute is TRIGGERED by placing
// your own plate adjacent to a heart hex already controlled by another team
// -- that placement creates the OPPORTUNITY to dispute it, it does not force
// immediate action. The team can then freely decide whether, and when (in
// any later "challenges" phase), to actually raise it, and the eligibility
// persists indefinitely once triggered -- it never expires on its own.
// The adjacency trigger itself lives where plates get placed: see
// admin.js's markAdjacentHeartHexesEligible() / board-manager.js's
// _markAdjacentHeartHexesEligible(), both of which set
// gameState.heartHexChallengeEligibility[heartCoord][teamId] = true using
// boardModule.getHexNeighbors() for the actual hex-adjacency math. This
// function only READS that persisted flag -- it does not compute adjacency
// itself.
//
// Exception: the "Täytä sopimus" ("Complete the Contract") spell lets its
// caster dispute the Mountain Heart specifically from anywhere on the board,
// no adjacency trigger required -- see _hasCompleteContractException() below.

/**
 * True if `teamId` currently holds an unexpired "Täytä sopimus" active
 * effect, granting it unconditional eligibility to dispute the Mountain
 * Heart regardless of adjacency (spells.json id "complete-contract" --
 * "Saatte haastaa Vuoren Sydämen ... hallinnan").
 */
function _hasCompleteContractException(teamId) {
    const effects = gameData?.activeEffects || [];
    return effects.some(eff =>
        eff.spellId === 'complete-contract' &&
        !eff.isExpired &&
        String(eff.castByTeamId) === String(teamId)
    );
}

/**
 * All heart hexes our team is currently eligible to dispute: hexes
 * controlled by another team where either (a) our team has a persisted
 * adjacency-triggered eligibility flag (gameState.heartHexChallengeEligibility),
 * or (b) it's the Mountain Heart and our team holds the "Täytä sopimus"
 * exception. Mirrors admin.js's updateChallengeHexPicker() hex-gathering
 * logic (same coord regex, same hex-type labeling via boardModule.getHexType).
 */
function _getEligibleChallengeHexes() {
    const control = gameData?.heartHexControl || {};
    const eligibility = gameData?.heartHexChallengeEligibility || {};
    const mountainHeartCoord = boardModule?.mountainHeartLocation || 'q0r0';
    const hasContractException = _hasCompleteContractException(currentTeamId);
    const result = [];

    Object.entries(control).forEach(([coord, ownerId]) => {
        if (ownerId == null || String(ownerId) === String(currentTeamId)) return;

        const triggered = eligibility[coord]?.[currentTeamId] === true;
        const contractException = hasContractException && coord === mountainHeartCoord;
        if (!triggered && !contractException) return;

        const team = gameData.teams?.find(t => String(t.id) === String(ownerId));
        const teamName = team?.name || `Team ${ownerId}`;

        let typeLabel = 'Heart';
        try {
            const m = coord.match(/q(-?\d+)r(-?\d+)/);
            if (m && boardModule?.getHexType) {
                const hexType = boardModule.getHexType(parseInt(m[1]), parseInt(m[2]));
                typeLabel = hexType === 'mountain-heart' ? 'Mountain Heart'
                    : hexType === 'side-heart' ? 'Side Heart'
                    : 'Heart';
            }
        } catch (e) { /* board not ready yet -- fall back to generic label */ }

        result.push({ coord, ownerId, teamName, typeLabel });
    });

    return result;
}

/**
 * Render the CHALLENGE panel (left sidebar). Only visible during the
 * "challenges" phase -- same gameData?.currentPhase?.name pattern used by
 * renderPhaseBanner()/renderTeammates()/renderPhaseOverlays() elsewhere in
 * this file. Shows a disabled/explained state when there's nothing this
 * team could dispute right now.
 */
function renderChallengePanel() {
    const section = document.getElementById('challengeSection');
    const body = document.getElementById('challengePanelBody');
    if (!section || !body) return;

    if (gameData?.currentPhase?.name !== 'challenges') {
        section.style.display = 'none';
        return;
    }
    section.style.display = '';

    const eligible = _getEligibleChallengeHexes();
    // Rulebook section 7 in one breath (rulebook.html#challenge): what a
    // challenge is, who runs it, what it costs and what it wins.
    const explainer = `<p class="challenge-explainer">A challenge is a separate game against the team holding the heart. ` +
        `You pick the game; the tournament director runs it in the Challenge Game phase. ` +
        `It scores no point and no tile: the winner holds the heart. While it is open the heart pays nobody.</p>`;
    const mine = _myChallengeNotices().filter(n => n.kind === 'challenger');
    const queuedLine = mine.length === 0 ? '' : mine.map(n =>
        `<p class="empty-state-inline">Your challenge #${_escapeHtmlSafe(String(n.matchNumber ?? '?'))} against ` +
        `<strong>${_teamNameHtml(n.otherTeamName)}</strong> for the ${_escapeHtmlSafe(n.hexLabel)}` +
        `${n.hexCoord ? ` (${_escapeHtmlSafe(n.hexCoord)})` : ''} is queued.</p>`).join('');
    const buttonLabel = mine.length > 0 ? 'CHALLENGE ANOTHER HEART' : 'CHALLENGE';

    if (eligible.length === 0) {
        body.innerHTML = explainer + queuedLine + `
            <p class="empty-state-inline">No contested hexes to challenge right now -- every heart hex is either unclaimed or already yours.</p>
            <button class="btn primary" disabled title="No eligible hex to dispute">${buttonLabel}</button>
        `;
        return;
    }

    const summary = eligible.length === 1
        ? `1 contested hex available to challenge (held by ${_escapeHtmlSafe(eligible[0].teamName)}).`
        : `${eligible.length} contested hexes available to challenge.`;

    body.innerHTML = explainer + queuedLine + `
        <p class="empty-state-inline">${summary}</p>
        <button class="btn primary" onclick="openChallengeModal()">${buttonLabel}</button>
    `;
}

/** Challenge notices for the viewing team (challenge-notices.js), with the board's hex types. */
function _myChallengeNotices() {
    if (!window.ChallengeNotices || !gameData) return [];
    return window.ChallengeNotices.compute(gameData, currentTeamId, {
        getHexType: boardModule?.getHexType ? (q, r) => boardModule.getHexType(q, r) : null,
        getGameDisplayName
    });
}

/**
 * Cards under the phase banner while a challenge involving this team is
 * pending or ongoing: the challenger sees "queued", the defender learns
 * that the heart is under challenge and stops paying (rulebook.html
 * #challenge). Hidden once the challenge game is confirmed.
 */
function renderChallengeNotices() {
    const el = document.getElementById('challengeNotices');
    if (!el) return;
    const notices = _myChallengeNotices();
    if (notices.length === 0) {
        el.hidden = true;
        el.innerHTML = '';
        return;
    }
    const HEX_COLOR = /^#[0-9a-fA-F]{3,8}$/;
    el.innerHTML = notices.map(n => {
        const color = n.otherTeamColor && HEX_COLOR.test(n.otherTeamColor) ? n.otherTeamColor : '#c8b37e';
        const where = `${_escapeHtmlSafe(n.hexLabel)}${n.hexCoord ? ` (${_escapeHtmlSafe(n.hexCoord)})` : ''}`;
        const num = n.matchNumber != null ? `#${_escapeHtmlSafe(String(n.matchNumber))} ` : '';
        const game = `Game: ${_escapeHtmlSafe(n.game)}.`;
        const text = n.kind === 'defender'
            ? `<span class="challenge-notice-kicker">You have been challenged</span>` +
              `<strong>${_teamNameHtml(n.otherTeamName)}</strong> has challenged your ${where}. ` +
              `Until the challenge game is settled this heart pays nobody. Win the challenge game to keep it. ${game}`
            : `<span class="challenge-notice-kicker">Challenge queued</span>` +
              `Your challenge ${num}against <strong>${_teamNameHtml(n.otherTeamName)}</strong> for the ${where} is queued. ` +
              `The director runs it in the Challenge Game phase. ${game}`;
        return `<div class="challenge-notice ${n.kind}" style="--notice-color: ${color}">` +
            `<div class="challenge-notice-text">${text}</div>` +
            `<a class="phase-banner-help" href="../rulebook.html#challenge" target="_blank" rel="noopener" ` +
            `aria-label="Challenge rules" title="Challenge rules">?</a></div>`;
    }).join('');
    el.hidden = false;
}

/**
 * Open the confirm modal. With exactly one eligible hex, skip the picker
 * and go straight to a confirm summary (per spec). With 2+, show a select
 * so the requesting team picks which hex/opposing team to dispute.
 */
function openChallengeModal() {
    const eligible = _getEligibleChallengeHexes();
    if (eligible.length === 0) {
        showStatus('No eligible hex to challenge right now.', 'warning');
        return;
    }

    const modal = document.getElementById('challengeModal');
    const pickerWrap = document.getElementById('challengeHexPickerWrap');
    const select = document.getElementById('challengeHexPicker');
    if (!modal || !pickerWrap || !select) return;

    // Defensive reset: a prior successful submit leaves the button disabled
    // (see submitChallenge()'s comment) until the modal is opened again.
    const submitBtn = document.getElementById('submitChallengeBtn');
    if (submitBtn) submitBtn.disabled = false;

    // The challenger picks the game (rulebook.html#challenge): the
    // tournament's own game list, first one preselected.
    const gamePicker = document.getElementById('challengeGamePicker');
    if (gamePicker) {
        const ids = _challengeGameChoices();
        gamePicker.innerHTML = ids.map(id =>
            `<option value="${_escapeHtmlSafe(id)}">${_escapeHtmlSafe(getGameDisplayName(id))}</option>`).join('');
        gamePicker.onchange = () => _updateChallengePreview();
    }

    if (eligible.length === 1) {
        pickerWrap.style.display = 'none';
        _selectedChallengeHex = eligible[0];
    } else {
        pickerWrap.style.display = '';
        select.innerHTML = eligible.map(h =>
            `<option value="${h.coord}">${h.typeLabel} (${h.coord}) — ${_escapeHtmlSafe(h.teamName)}</option>`
        ).join('');
        select.value = eligible[0].coord;
        select.onchange = () => {
            _selectedChallengeHex = eligible.find(h => h.coord === select.value) || eligible[0];
            _updateChallengePreview();
        };
        _selectedChallengeHex = eligible[0];
    }

    _updateChallengePreview();
    modal.style.display = 'flex';
}

function _updateChallengePreview() {
    const preview = document.getElementById('challengeConfirmText');
    if (!preview) return;
    const hex = _selectedChallengeHex;
    if (!hex) {
        preview.textContent = '';
        return;
    }
    const gameId = document.getElementById('challengeGamePicker')?.value || _challengeGameChoices()[0];
    const team = _escapeHtmlSafe(hex.teamName);
    preview.innerHTML = `You challenge <strong>${team}</strong> for the <strong>${_escapeHtmlSafe(hex.typeLabel)}</strong> ` +
        `at ${_escapeHtmlSafe(hex.coord)}. Game: <strong>${_escapeHtmlSafe(getGameDisplayName(gameId))}</strong>. ` +
        `The director runs it later this round, your full roster against theirs. ` +
        `Until it is settled the heart pays nobody, including ${team}.`;
}

/**
 * Game ids the challenger may pick: the tournament's selected games when
 * set, else every active game in games-config.js. Never empty: falls back
 * to the first active game, like the old hard-coded default.
 */
function _challengeGameChoices() {
    const active = (window.GAMES_CONFIG?.getActiveGames?.() || []).map(g => g.id);
    const selected = Array.isArray(gameData?.selectedGames)
        ? gameData.selectedGames.filter(id => typeof id === 'string')
        : [];
    const ids = selected.length ? selected : active;
    return ids.length ? ids : ['predecessor'];
}

function closeChallengeModal() {
    const modal = document.getElementById('challengeModal');
    if (modal) modal.style.display = 'none';
    _selectedChallengeHex = null;
}

/**
 * Assign Discord channels + designate a lobby creator for a freshly-created
 * challenge queue entry. Team.html-local equivalent of admin.js's
 * assignDiscordAndLobby() (~admin.js:2414) -- reimplemented here rather than
 * imported since team.html doesn't load admin.js. Trimmed to what a
 * self-service challenge entry actually needs: our `teams` array only ever
 * has the normalized `{id, playerIds}` shape (no legacy `team.players`
 * sub-array), so only the playerIds->registry lookup branch applies.
 * Mutates `entry` in place; `queue`/`playerRegistry` should be the FRESH
 * (transaction-read) gameQueue/players, not a possibly-stale gameData copy.
 */
function _assignChallengeDiscordAndLobby(entry, queue, playerRegistry) {
    const usedChannels = new Set();
    (queue || []).forEach(m => {
        if (m.isBreak || m.status === 'completed') return;
        if (m.discordChannels) {
            Object.values(m.discordChannels).forEach(ch => usedChannels.add(ch));
        }
    });
    const available = [1, 2, 3, 4, 5].filter(ch => !usedChannels.has(ch));

    const discordChannels = {};
    let channelIdx = 0;
    (entry.teams || []).forEach(team => {
        if (channelIdx < available.length) {
            discordChannels[team.id] = available[channelIdx++];
        }
    });
    entry.discordChannels = discordChannels;

    const lobbyCreators = {};
    (entry.teams || []).forEach(team => {
        const pid = (team.playerIds || [])[0];
        if (!pid) return;
        const reg = playerRegistry?.[pid];
        if (reg) {
            lobbyCreators[team.id] = { name: reg.name || reg.email || 'Player', uid: reg.uid || null, teamId: reg.teamId };
        }
    });
    entry.lobbyCreators = lobbyCreators;
}

/**
 * Submit the challenge: builds a queue entry with the SAME shape and
 * insertion-position logic as admin.js's confirmChallengeSetup()
 * (~admin.js:2303-2403), with disputingSideA/disputingSideB reduced to our
 * single team vs the controlling team, and `teams[].playerIds` built from
 * each side's FULL roster (PlayerUtils.getTeamPlayerIds -- same helper
 * normal/legacy team-roster resolution uses elsewhere in the codebase)
 * rather than a manual player-by-player pick. Runs as a Firestore
 * transaction (same pattern as submitVote() above) so a concurrent TD queue
 * edit, or the hex being resolved/placed between render and click, can't
 * silently corrupt the queue or create a stale/invalid dispute.
 *
 * Unlike submitVote() (which self-dedupes by uid -- a double-click is a
 * harmless no-op), the transaction's only guard here checks
 * `heartHexControl`, which QUEUING a challenge never mutates (only later
 * RESOLVING one does) -- so nothing in the transaction itself would stop a
 * rapid double-click from creating two real duplicate dispute matches. The
 * submit button is disabled for the duration of the call as a client-side
 * guard against that; re-enabled on any non-success outcome (stale hex,
 * wrong phase, or a thrown error) so the player can retry, left disabled on
 * success since closeChallengeModal()/the next openChallengeModal() call
 * resets it.
 */
async function submitChallenge() {
    if (_refuseWhileOffline()) return;
    const hex = _selectedChallengeHex;
    if (!hex) {
        showStatus('Select a hex to challenge', 'warning');
        return;
    }

    const submitBtn = document.getElementById('submitChallengeBtn');
    if (submitBtn?.disabled) return; // already submitting -- ignore a rapid double-click
    if (submitBtn) submitBtn.disabled = true;

    const myTeamId = currentTeamId;
    const controllingTeamId = hex.ownerId;
    // Read the picker before the modal closes; the transaction below may
    // retry, and the value must not change between attempts.
    const pickedGame = document.getElementById('challengeGamePicker')?.value || _challengeGameChoices()[0];

    try {
        const db = firebase.firestore();
        const tournamentRef = db.collection('tournaments').doc(currentTournamentId);

        const result = await db.runTransaction(async (tx) => {
            const snap = await tx.get(tournamentRef);
            if (!snap.exists) throw new Error('Tournament not found');
            const data = snap.data();

            // Re-verify against fresh data -- the hex may have been placed/
            // resolved, or the phase may have moved on, since this modal
            // was opened.
            const control = data.heartHexControl || {};
            if (String(control[hex.coord]) !== String(controllingTeamId)) {
                return { stale: true };
            }
            if (data.currentPhase?.name !== 'challenges') {
                return { wrongPhase: true };
            }

            const teamsList = data.teams || [];
            const otherTeam = teamsList.find(t => String(t.id) === String(controllingTeamId));

            const myPlayerIds = window.PlayerUtils.getTeamPlayerIds(data, myTeamId);
            const otherPlayerIds = window.PlayerUtils.getTeamPlayerIds(data, controllingTeamId);

            const teams = [
                { id: 'TEAM_A', playerIds: myPlayerIds },
                { id: 'TEAM_B', playerIds: otherPlayerIds }
            ];
            const playType = teams.map(t => t.playerIds.length).join('v');
            // The challenger picks the game (rulebook.html#challenge); the
            // TD can still change it via Edit Match on admin.html.
            const defaultGame = pickedGame;

            const queue = (data.gameQueue || []).map(m => ({ ...m }));
            const matchNumber = queue.length === 0
                ? 1
                : Math.max(...queue.map(m => m.matchNumber || 0)) + 1;

            const queueEntry = {
                id: Date.now(),
                matchNumber,
                game: defaultGame,
                playType,
                teams,
                status: 'pending',
                isChallenge: true,
                // Same 'challenge' slot key admin-improved-adapter.js stamps
                // on TD-created challenges (_tagNewQueueEntries/
                // _tagImportedBatch) -- required for _resolveDiscordChannelName()
                // to find this match's configured channel in
                // discordConfig.slotChannels.challenge; without it, a
                // self-service challenge's Discord card silently never
                // resolves even though the channel IS configured.
                slot: 'challenge',
                challengeHexCoord: hex.coord,
                disputingSideA: [myTeamId],
                disputingSideB: [controllingTeamId],
                disputingTeamIds: [myTeamId, controllingTeamId],
                createdAt: new Date().toISOString()
            };

            _assignChallengeDiscordAndLobby(queueEntry, queue, data.players);

            // Same insertion-position logic as confirmChallengeSetup():
            // after ongoing games + first pending match.
            const ongoingCount = queue.filter(g => g.status === 'ongoing').length;
            const firstPendingIndex = queue.findIndex(g =>
                g.status === 'pending' || g.status === undefined || g.status === 'queued'
            );
            const insertIndex = firstPendingIndex === -1 ? ongoingCount : firstPendingIndex + 1;
            queue.splice(insertIndex, 0, queueEntry);

            tx.update(tournamentRef, { gameQueue: queue });
            return { matchNumber, otherTeamName: otherTeam?.name || `Team ${controllingTeamId}` };
        });

        if (result.stale) {
            showStatus('That hex is no longer available to challenge -- it may already have been resolved.', 'warning');
            if (submitBtn) submitBtn.disabled = false;
        } else if (result.wrongPhase) {
            showStatus('Challenges can only be submitted during the Challenges phase.', 'warning');
            if (submitBtn) submitBtn.disabled = false;
        } else {
            showStatus(`Challenge #${result.matchNumber} against ${result.otherTeamName} is queued. The director runs it in the Challenge Game phase.`, 'success');
            // Left disabled -- the modal is about to close; re-enabled the
            // next time openChallengeModal() runs.
        }
        closeChallengeModal();
    } catch (error) {
        console.error('[Team Controls] Error submitting challenge:', error);
        showStatus('Error submitting challenge: ' + error.message, 'error');
        if (submitBtn) submitBtn.disabled = false;
    }
}

// ==================== STATUS ====================

// ── Your-turn attention: popup that stays, tab title, opt-in notification ──
// scripts/team-attention.js decides WHAT needs the player; this decides
// how to show it. The first snapshot only seeds the seen-set: opening the
// page in the middle of your turn shows the banner state, not a popup.
const _baseTitle = document.title;
let _attentionSeen = null;
let _popupEvent = null;

function _attentionCtx() {
    const ids = new Set();
    (teamData?.players || []).forEach(p => { if (p.id) ids.add(p.id); if (p.uid) ids.add(p.uid); });
    if (currentUser?.uid) ids.add(currentUser.uid);
    return {
        teamId: currentTeamId,
        uid: currentUser?.uid,
        myPlayerIds: ids,
        matchInvolvesUs: _matchInvolvesUs,
        historyInvolvesUs: _historyInvolvesUs,
        belongsToCurrentRound: _belongsToCurrentRound,
        lobbyConfirmRequired: _lobbyConfirmRequired(),
        challengeNotices: _myChallengeNotices(),
        getGameDisplayName
    };
}

function renderAttention() {
    if (!window.TeamAttention || !gameData) return;
    const events = TeamAttention.compute(gameData, _attentionCtx());
    document.title = TeamAttention.tabTitle(_baseTitle, events);
    renderAttentionBar();

    const keys = new Set(events.map(e => e.key));
    if (_attentionSeen === null) { _attentionSeen = keys; return; }

    const fresh = events.find(e => !_attentionSeen.has(e.key)) || null;
    events.forEach(e => _attentionSeen.add(e.key));
    // A condition that cleared may come back later (next round's spell
    // turn, another live match): forget its key so it fires again.
    [..._attentionSeen].forEach(k => { if (!keys.has(k)) _attentionSeen.delete(k); });

    if (fresh) {
        _showTurnPopup(fresh);
        _notifyTurn(fresh);
    } else if (_popupEvent && !keys.has(_popupEvent.key)) {
        turnPopupClose();
    }
}

function _showTurnPopup(event) {
    const popup = document.getElementById('turnPopup');
    if (!popup) return;
    document.getElementById('turnPopupTitle').textContent = event.title;
    const popupBody = document.getElementById('turnPopupBody');
    if (window.TeamNameColors) popupBody.innerHTML = TeamNameColors.html(event.body, gameData?.teams);
    else popupBody.textContent = event.body;
    popup.hidden = false;
    _popupEvent = event;
}

function turnPopupShowMe() {
    const target = _popupEvent && document.getElementById(_popupEvent.target);
    turnPopupClose();
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function turnPopupClose() {
    const popup = document.getElementById('turnPopup');
    if (popup) popup.hidden = true;
    _popupEvent = null;
}

/** Silent browser notification, only when opted in and the tab is not in view. */
function _notifyTurn(event) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible') return;
    try {
        const n = new Notification(event.title, { body: event.body, tag: event.key, silent: true });
        n.onclick = () => { window.focus(); if (typeof n.close === 'function') n.close(); };
    } catch (e) {
        console.warn('[Team Controls] notification failed:', e);
    }
}

/** The opt-in button shows only while the browser has not been asked. */
function renderAttentionBar() {
    const bar = document.getElementById('attentionBar');
    if (!bar) return;
    bar.hidden = !(typeof Notification !== 'undefined' && Notification.permission === 'default');
}

/** The one place Notification.requestPermission() is called: a tap. */
function requestTurnAlerts() {
    if (typeof Notification === 'undefined') return;
    let r;
    try { r = Notification.requestPermission(() => renderAttentionBar()); } catch (e) { renderAttentionBar(); return; }
    if (r && typeof r.then === 'function') r.then(() => renderAttentionBar(), () => renderAttentionBar());
}

// ── Connectivity ──
// navigator.onLine cannot tell "Wi-Fi, no internet" from online, so the
// page asks the server (shared/scripts/connectivity.js). Quiet by default:
// no read while live snapshots arrive, at most one a minute otherwise.
let _connectivity = null;

function _startConnectivityProbe(tournamentRef) {
    if (_connectivity || typeof ConnectivityProbe === 'undefined') return;
    const banner = document.getElementById('connectivityBanner');
    _connectivity = ConnectivityProbe.create({
        getRef: () => tournamentRef.collection('meta').doc('actionLogCounter'),
        intervalMs: window.__connectivityIntervalMs || 60000, // __connectivityIntervalMs: test-only override
        staleMs: window.__connectivityIntervalMs || 60000,
        onChange: (state) => { if (banner) banner.hidden = state !== 'offline'; }
    });
    _connectivity.start();
}

/** True (and a warning shown) when the server is known to be unreachable. */
function _refuseWhileOffline() {
    if (!_connectivity?.isOffline()) return false;
    showStatus('You are offline. Try again when the connection is back.', 'warning');
    return true;
}

function showStatus(message, type = 'info') {
    const statusEl = document.getElementById('statusMessage');

    // Team names in their team colour (shared/scripts/team-name-colors.js)
    if (window.TeamNameColors) statusEl.innerHTML = TeamNameColors.html(message, gameData?.teams);
    else statusEl.textContent = message;
    statusEl.style.display = 'block';

    // Remove previous type classes
    statusEl.classList.remove('success', 'error', 'info', 'warning');
    statusEl.classList.add(type);

    // Auto-hide after 5 seconds
    setTimeout(() => {
        statusEl.style.display = 'none';
    }, 5000);
}

/**
 * Cleanup on page unload
 */
window.addEventListener('beforeunload', () => {
    if (unsubscribeGameListener) {
        unsubscribeGameListener();
    }
    if (unsubscribeDiscordConfigListener) {
        unsubscribeDiscordConfigListener();
    }
    if (unsubscribeDiscordChannelCacheListener) {
        unsubscribeDiscordChannelCacheListener();
    }
});

// =============================================================================
// DRINK COUNTER
// =============================================================================
// A fun, non-competitive tally: tap a button, a count goes up. Deliberately
// drink-generic (soft drink / beer), never alcohol-specific, and completely
// separate from scoring -- see docs/superpowers/plans/2026-08-05-drink-counter.md.

/**
 * Render the current player's own counters plus their running total.
 * Called from the same snapshot callback as every other team.html renderer,
 * so the numbers update live as teammates log their own.
 */
// One drink per DRINK_COOLDOWN_MS per player, on this device: the buttons
// were spammable (owner's manual test 2026-12-08). A courtesy limiter only --
// the write is a plain increment the rules cannot rate-limit -- so it is
// honest about what it is: it stops accidental double taps and casual
// button mashing, not a determined cheater.
// Removing one (a misclick) has its own 10 s cooldown, separate from adding,
// so a wrong tap can be taken back at once instead of after the add wait.
const DRINK_COOLDOWN_MS = 10000;
let _drinkCooldownUntil = 0;
let _drinkRemoveCooldownUntil = 0;
let _drinkCooldownTimer = null;

function _drinkCooldownLeftMs() {
    return Math.max(0, _drinkCooldownUntil - Date.now());
}

function _drinkRemoveCooldownLeftMs() {
    return Math.max(0, _drinkRemoveCooldownUntil - Date.now());
}

// One shared ticker redraws the countdowns once a second and stops when both
// cooldowns have run out (the last tick re-enables the buttons).
function _ensureDrinkCooldownTicker() {
    if (_drinkCooldownTimer) return;
    _drinkCooldownTimer = setInterval(() => {
        renderDrinkCounter();
        if (_drinkCooldownLeftMs() === 0 && _drinkRemoveCooldownLeftMs() === 0) {
            clearInterval(_drinkCooldownTimer);
            _drinkCooldownTimer = null;
        }
    }, 1000);
}

function _startDrinkCooldown() {
    _drinkCooldownUntil = Date.now() + DRINK_COOLDOWN_MS;
    _ensureDrinkCooldownTicker();
}

function _startDrinkRemoveCooldown() {
    _drinkRemoveCooldownUntil = Date.now() + DRINK_COOLDOWN_MS;
    _ensureDrinkCooldownTicker();
}

function renderDrinkCounter() {
    const container = document.getElementById('drinkCounterBody');
    if (!container || !currentUser) return;

    const entry = (gameData?.drinkCounts || {})[currentUser.uid] || {};
    const total = window.DrinkCounter.totalFor(entry);
    const leftMs = _drinkCooldownLeftMs();
    const cooling = leftMs > 0;
    const removeLeftMs = _drinkRemoveCooldownLeftMs();
    const removeCooling = removeLeftMs > 0;

    // Vector line icons (ICON_SVGS), matching the rest of the page's icon
    // language, rather than raw color emoji -- keyed here rather than in
    // drink-counter.js since that module stays icon-system-agnostic (no
    // DOM, no globals) and is also consumed by pages with no icon needs
    // (display-manager.js's leaderboard, statistics.js's table).
    const DRINK_ICON_KEYS = { soft: 'cupSoda', beer: 'beerMug' };

    const buttonsHTML = window.DrinkCounter.DRINK_TYPES.map(type => `
        <button class="btn drink-btn" onclick="logDrink('${type.id}')" ${cooling ? 'disabled' : ''}>
            <span class="drink-btn-icon">${ICON_SVGS[DRINK_ICON_KEYS[type.id]] || ''}</span>
            <span class="drink-btn-label">${type.label}</span>
            <span class="drink-btn-count">${Number(entry[type.id]) || 0}</span>
        </button>
    `).join('');

    // "Remove one" per type, for a misclick. Disabled at zero and during the
    // removal cooldown.
    const removeHTML = window.DrinkCounter.DRINK_TYPES.map(type => {
        const count = Number(entry[type.id]) || 0;
        const off = removeCooling || count <= 0;
        return `
        <button class="btn drink-remove-btn" data-drink="${type.id}" onclick="removeDrink('${type.id}')" ${off ? 'disabled' : ''}
                title="Logged one by mistake? Take it back.">&minus;1 ${type.label}</button>`;
    }).join('');

    const notes = [];
    if (cooling) notes.push(`Next one in ${Math.ceil(leftMs / 1000)} s`);
    if (removeCooling) notes.push(`Remove again in ${Math.ceil(removeLeftMs / 1000)} s`);

    container.innerHTML = `
        <div class="drink-btn-row">${buttonsHTML}</div>
        <div class="drink-remove-row">${removeHTML}</div>
        <div class="drink-total">Your total: <strong>${total}</strong></div>
        ${notes.length ? `<div class="drink-cooldown">${notes.join(' &middot; ')}</div>` : ''}
    `;
}

/**
 * Log one drink for the signed-in player.
 *
 * Uses FieldValue.increment so two taps from two devices (or a double-tap
 * over a slow connection) can never clobber each other the way a
 * read-modify-write would.
 *
 * Requires 'drinkCounts' in isPlayerGameplayUpdate()'s whitelist in
 * firestore.rules -- that file is gitignored, so if this starts failing with
 * permission-denied on a fresh machine, that is why.
 *
 * @param {string} typeId - a DRINK_TYPES id ('soft' | 'beer')
 */
async function logDrink(typeId) {
    if (!currentUser || !currentTournamentId) return;
    if (!window.DrinkCounter.DRINK_TYPES.some(t => t.id === typeId)) {
        console.warn(`[Team Controls] logDrink('${typeId}') ignored — unknown drink type`);
        return;
    }
    if (_drinkCooldownLeftMs() > 0) {
        renderDrinkCounter();
        return false;
    }
    // Arm the cooldown before the write so a double tap never gets two in.
    _startDrinkCooldown();
    renderDrinkCounter();

    try {
        const db = firebase.firestore();
        const uid = currentUser.uid;

        await db.collection('tournaments').doc(currentTournamentId).update({
            [`drinkCounts.${uid}.${typeId}`]: firebase.firestore.FieldValue.increment(1),
            [`drinkCounts.${uid}.name`]: _nickForUid(uid, currentUser.displayName),
            [`drinkCounts.${uid}.teamId`]: currentTeamId,
            [`drinkCounts.${uid}.updatedAt`]: new Date().toISOString()
        });

        console.log(`[Team Controls] Logged a ${typeId}`);
        return true;
    } catch (error) {
        // Nothing was written, so do not make the player wait for it.
        _drinkCooldownUntil = 0;
        renderDrinkCounter();
        console.error('[Team Controls] Error logging drink:', error);
        // Surface it rather than letting the button look merely unresponsive.
        // A quota wall (429 resource-exhausted) reads exactly like a dead
        // button otherwise.
        showStatus('Could not log that drink: ' + error.message, 'error');
    }
}

/**
 * Take back one drink of a type (a misclick). Refused at zero, so a count
 * never goes below 0 from this page, and limited to one removal per
 * DRINK_COOLDOWN_MS so the minus button cannot be mashed either.
 *
 * @param {string} typeId - a DRINK_TYPES id ('soft' | 'beer')
 * @returns {Promise<boolean|undefined>} true written, false refused
 */
async function removeDrink(typeId) {
    if (!currentUser || !currentTournamentId) return;
    if (!window.DrinkCounter.DRINK_TYPES.some(t => t.id === typeId)) {
        console.warn(`[Team Controls] removeDrink('${typeId}') ignored — unknown drink type`);
        return;
    }
    const uid = currentUser.uid;
    const count = Number(((gameData?.drinkCounts || {})[uid] || {})[typeId]) || 0;
    if (count <= 0 || _drinkRemoveCooldownLeftMs() > 0) {
        renderDrinkCounter();
        return false;
    }
    _startDrinkRemoveCooldown();
    renderDrinkCounter();

    try {
        const db = firebase.firestore();
        await db.collection('tournaments').doc(currentTournamentId).update({
            [`drinkCounts.${uid}.${typeId}`]: firebase.firestore.FieldValue.increment(-1),
            [`drinkCounts.${uid}.updatedAt`]: new Date().toISOString()
        });
        console.log(`[Team Controls] Removed a ${typeId}`);
        return true;
    } catch (error) {
        _drinkRemoveCooldownUntil = 0;
        renderDrinkCounter();
        console.error('[Team Controls] Error removing drink:', error);
        showStatus('Could not remove that drink: ' + error.message, 'error');
    }
}
