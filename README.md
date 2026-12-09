<h1 align="center">BoardGame</h1>

<p align="center"><strong>Your LAN party, but every win conquers territory.</strong></p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-v1.1.0--alpha-orange">
  <img alt="No build step" src="https://img.shields.io/badge/build%20step-none-brightgreen">
  <img alt="Vanilla JS" src="https://img.shields.io/badge/vanilla-JavaScript-f7df1e">
  <img alt="Firebase" src="https://img.shields.io/badge/realtime-Firebase-ffca28">
</p>

![The opening cinematic: a 169-hex board assembles around its glowing heart, then fills with five teams' territory](BoardGame/docs/images/cinematic.webp)

Five teams play CS2, Dota 2, Age of Empires IV or whatever is on the night's list. Every win earns a hex tile on a shared board. Tiles grow into territory, territory reaches the seven **heart hexes**, and hearts score the victory points that decide the event. A team can lose a match and still win the night.

BoardGame runs the whole thing: seating, the match schedule, results, the board, and the big screen. It runs in a browser and syncs live across every phone, laptop and TV in the room.

## A night with BoardGame

| 1. Everyone sits down | 2. The admin runs the night | 3. The room watches the board |
|:-:|:-:|:-:|
| ![Seated onboarding TV](BoardGame/docs/images/tv-onboarding-seated.jpg) | ![Admin dashboard](BoardGame/docs/images/admin-match-live.jpg) | ![Spectator TV](BoardGame/docs/images/tv-match-live.jpg) |
| Players sign in on their phones. The TV shows each one's setup progress, laid out by where they sit. | One guided dashboard queues the next match, confirms results and hands out hex placements. It always shows the next step. | The live match and the standings on the big screen, while the board fills with each team's colour. |

All names in the screenshots are invented. They come from a scripted demo event on the local Firebase emulator (`BoardGame/dev/tests/emulator/readme-shots.js`).

## What makes it fun

- **The board is the scoreboard.** No win/loss table: territory shifts live on the TV, and one placement can cut off a rival's path to a heart.
- **Fair, mixed matchups.** A scheduler balances who plays with and against whom. Matches run as 5v5 or 3v3+2v2, with team-splitting, and any other format (1v1, 2v2, 2v2v2) on demand.
- **An event, not a spreadsheet.** An opening cinematic with the players' names, phases, spells, challenges, a drink counter, and a replay of the whole tournament exported as video afterwards.
- **Discord does the herding.** When a match starts, players are moved into the right voice channels automatically.
- **Stats that last.** Win rates, leaderboards and JSON export per event, and seasons that combine tournaments into standings, best teammates and other cross-event stats.
- **Works on what's in the room.** Phone and tablet layouts, touch alternatives for every drag-and-drop, and a 1920×1080 spectator display for the TV.

## How a tournament works

```
 Setup       →  Create tournament, add teams and players, assign seating
                ↓
 Match Loop  →  Admin queues a match (manually or via auto-scheduler)
                Teams play externally (CS2, Dota 2, Valorant, etc.)
                Admin confirms the result
                Winning team places a hex tile on the board
                Victory points update automatically
                ↓
 Repeat      →  Continue until a winner emerges or all rounds are complete
                ↓
 Post-Event  →  View statistics, export data, review match history
```

The board has 169 hexes (or the original 91-hex Legacy board, chosen per tournament) and 7 hearts: 6 side hearts worth 1 VP each and a mountain heart worth 2 VP. The full rules are in [rulebook.html](BoardGame/rulebook.html).

## Project status

**v1.1.0-alpha** (December 2026), in active development.

- **February 2026:** the lightweight version ran its first live LAN event and proved the concept.
- **August 2026:** the full version (phases, spells, undo and backup, replay, player pages, guided admin flow) ran its first LAN event, mostly successfully.
- **Since then:** the Version 2 board with new tile art, an admin dashboard rebuilt around the phase flow, a player-first TV layout, phone and tablet layouts, shared invite links, a points ledger with undo, and the opening cinematic.
- **December 2026:** a test campaign before the next LAN. Every issue found is tracked and closed in `docs/KNOWN_ISSUES.md` (KI-01 to KI-33) and checked by 816 unit tests, an emulator suite that plays whole events, and a scripted rehearsal against the live site.

It stays alpha until it has run a real LAN without surprises.

## Technology

| Layer | Technology |
|-------|-----------|
| Frontend | Vanilla JavaScript (ES6+), HTML5 Canvas |
| Database | Firebase Firestore (real-time NoSQL) |
| Auth | Firebase Authentication |
| Hosting | Any static file server |

No build tools, no frameworks, no dependencies to install. Clone, configure Firebase, and serve.

## Getting Started

1. **Clone the repository**
   ```bash
   git clone https://github.com/lniitlahti/boardgame.git
   ```

2. **Set up Firebase**
   - Create a [Firebase project](https://console.firebase.google.com/) with Authentication and Firestore enabled
   - Copy `BoardGame/shared/scripts/firebase.example.js` to `firebase.js`
   - Paste your Firebase credentials into the config

3. **Serve locally**
   ```bash
   cd BoardGame
   python3 -m http.server 8080
   ```

4. **Create your first tournament**
   - Open `http://localhost:8080/login.html` and register an account
   - In Firestore, set `isAdmin: true` on your user document
   - Open the admin panel and create a tournament

For detailed instructions, see the [Setup Guide](BoardGame/docs/guides/SETUP_GUIDE.md).

## User Roles

| Role | What they can do |
|------|-----------------|
| **Admin** | Full tournament control — manage teams, queue matches, confirm results, place tiles |
| **Player** | View their team dashboard and participate in matches |
| **Spectator** | Watch the live hex board and statistics (anonymous access) |

## Credits

| What | Source | License |
|------|--------|---------|
| Radial status dial (navbar) | Adapted from the **Radial Dial Control Menu** by [LukyVJ](https://codepen.io/LukyVJ), itself inspired by [Josh Guo's concept](https://twitter.com/JoshGuoSpace/status/1648259938110836738) | MIT |
| Icons | [Lucide](https://lucide.dev) | ISC |
| Fonts | Russo One, Quantico (via Google Fonts) | SIL OFL 1.1 |

The status dial uses CSS `@property` and `:has()`, so it needs Chrome/Edge 115+, Safari 16.4+, or Firefox 128+. Nothing else in the app has that requirement.

## License

Free to use for non-profit purposes. For commercial use, contact the maintainer.

---

<details>
<summary><strong>Project Structure (for contributors)</strong></summary>

```
BoardGame/
├── full/                  # The game — OOP module stack + guided admin
│   ├── god.html            # Superadmin dashboard
│   ├── admin.html           # Guided tournament admin dashboard (next-step flow, safety rails)
│   ├── setup.html           # Tournament creation wizard (incl. Room Hexes step)
│   ├── view.html            # Spectator display (1920×1080)
│   ├── statistics.html      # Analytics & data export
│   ├── season-stats.html    # Cross-tournament season standings
│   ├── onboarding.html / onboarding-status.html / view-onboarding.html / view-onboarding-layout.html
│   ├── match-queue.html     # Match queue TV display
│   ├── team.html / home.html / profile.html / replay.html
│   ├── css/                 # Full-version styles (admin, onboarding, statistics, themes, etc.)
│   └── scripts/             # OOP managers (phase, board, spell, undo, backup, onboarding, etc.)
│
├── shared/                # Shared engine, config, and utilities
│   ├── scripts/           # Firebase, board engine, match scheduling, utilities
│   ├── css/               # Theme, navbar, toast notifications
│   └── images/            # Favicons, game logos, hex tiles
│
├── docs/                  # Documentation
│   ├── architecture/      # System design diagrams
│   ├── images/            # README screenshots
│   └── guides/            # Setup, testing, and reference guides
│
├── dev/                   # Dev tools & test pages
├── tools/                 # Utility tools
├── index.html             # Entry point (auth redirect)
├── login.html             # Authentication page
└── rulebook.html          # Game rules reference
```

</details>

<details>
<summary><strong>Security</strong></summary>

- Firebase credentials are excluded from version control via `.gitignore`
- Firestore Security Rules enforce all permissions server-side
- Role-based access control via user document fields
- Spectator pages use anonymous authentication (no account required to watch)
- Input sanitization via `escapeHtml()` on user-generated content

</details>

<details>
<summary><strong>Match Scheduling Algorithm</strong></summary>

The system includes two scheduling approaches:

**Rotation Pattern** — A proven 10-match cycle for 5v5 format where each team is split exactly twice per cycle, ensuring fair distribution across all team combinations.

**Balance Optimizer** — A greedy variance-minimization algorithm that tracks "with" and "against" matrices for all player pairs and selects matchups that minimize the cost function across the tournament. Supports 5v5, 3v3, and 2v2 formats.

Both approaches ensure that no team is unfairly over- or under-matched throughout the event.

</details>
