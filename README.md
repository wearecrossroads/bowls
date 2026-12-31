# Bowl Pick 'Em ("Bowl Madness")

College football bowl pick 'em with confidence points, per-kickoff locks, multiple groups and AI roasts.

## How it plays
- Pick a straight-up winner for every bowl from Dec 15 on (`POOL_START`).
- Rank confidence: N for your surest pick down to 1. Each value once. Picking a value another open game holds swaps them.
- Each game locks at its kickoff. Other people's picks show only after lock.
- Correct pick = its confidence points. Tiebreaker: total points in the national title game.
- Your picks count in every group you're in. Groups (family, staff, friends) each get an invite link, roast level (off, mild, medium, spicy), inside jokes for the roaster, and an optional prize.
- After games go final, Claude writes a group recap and a one-liner per player, shown on the leaderboard.
- "Max" column and the Busted Bracket Graveyard show who can no longer catch the leader.

## Stack
Node 22, Express, SQLite (better-sqlite3), ESPN public scoreboard feed (synced every 10 min, every 2 min around games), Anthropic SDK (`claude-opus-5-5`).

## Run
```
cp .env.example .env   # fill in BASE_URL and ANTHROPIC_API_KEY
docker compose up -d --build
docker compose exec pickem node scripts/create-admin.js "Zac" you@example.com   # prints your login link
```
Then sign in with that link, create groups on the home page, and share each group's invite link.

## Dev
```
npm install && npm test
DISABLE_SYNC=true npm run dev
```

## Phone widget feed

`node --env-file=.env scripts/feed-address.js you@example.com` prints a private address that returns that person's own standings as JSON. Add `--new` to replace the address if it leaks.
