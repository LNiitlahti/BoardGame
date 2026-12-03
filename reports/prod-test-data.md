# Production test data created by Tier 2 smoke runs

Written by `BoardGame/dev/tests/prod-smoke.js`. Each run appends one section below.

The standing e2e player accounts (PLAYER1..14 in `BoardGame/dev/tests/.env.e2e`) already exist in production and are re-used. No users and no referral codes are ever created by these runs.

Besides documents inside `tournaments/E2E-TEST-*`, the only other production write is the one god.html's own link action makes: `users/{uid}.assignedTournamentId` of the standing player accounts used.

**Nothing listed here may be deleted without the owner's say-so.** The two archived past tournaments must never be touched.
