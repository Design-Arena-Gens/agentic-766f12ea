# WildCard Bingo

Real-time multiplayer WildCard Bingo platform featuring lobby management, synchronized master cards, seeded number calling, and automated payouts. The stack is built for Vercel deployment using Next.js, Socket.IO, and SQLite.

## Features
- **Lobby system** with three entry tiers ($5, $10, $25) and four sequential games per lobby
- **Seat reservations** with balance debits, two-seat cap per player, and real-time availability updates
- **Seeded game engine** that generates a shared 15×5 master card and deterministic number calling via an LCG
- **Live gameplay loop** with auto-countdown on fill, adjustable call interval (1–5s), winner detection, prize distribution, and automated reset
- **Persistent storage** powered by SQLite with transactional updates for balances, seats, and payouts
- **Admin tools** (toggle via `?admin=1`) to force start games and adjust number cadence on the fly

## Tech Stack
- [Next.js 14](https://nextjs.org/) (App Router + legacy `pages/api` for Socket.IO)
- [React 18](https://react.dev/)
- [Socket.IO 4](https://socket.io/) for real-time transport
- [SQLite](https://www.sqlite.org/) + [`better-sqlite3`](https://github.com/WiseLibs/better-sqlite3) for low-latency storage
- TypeScript, ESLint, and modern CSS styling

## Getting Started

### Prerequisites
- Node.js 18+
- npm 9+

### Installation
```bash
npm install
```

### Local Development
```bash
npm run dev
```
The app boots on [http://localhost:3000](http://localhost:3000). A player profile is auto-created on first visit with a $50 balance (5,000 credits).

Append `?admin=1` to the URL to reveal the admin control strip for the active game.

### Production Build & Preview
```bash
npm run build
npm start
```

## Architecture Overview

### Game Engine (`server/gameEngine.ts`)
- Initializes default lobbies and game rows, manages timers, and coordinates countdown/number calling
- Uses a deterministic LCG to generate the shared master card and number sequence per game
- Handles seat joins with transactional balance debits, enforces seat caps, and triggers countdowns
- Detects winning rows, pays out prize shares, and schedules game resets while purging historical seat data

### Database Layer (`server/database.ts`)
- Sets up the SQLite database (`data/wildcard-bingo.db`) with players, lobbies, games, seats, and transactions tables
- Enables WAL mode for concurrent reads/writes and ensures schema migrations run on boot

### Real-Time Transport (`pages/api/socket.ts`)
- Hosts a singleton Socket.IO server instance on the Next.js API route
- Supports lobby and game room subscriptions, player profile sync, and global lobby broadcasts

### HTTP API Surface
| Route | Method | Description |
|-------|--------|-------------|
| `/api/player` | POST | Create/update a player profile (returns balance & seat count) |
| `/api/player?id={playerId}` | GET | Fetch the latest player snapshot |
| `/api/lobbies` | GET | List lobbies with summary data for all games |
| `/api/games/:id` | GET | Detailed state for the requested game |
| `/api/seat` | POST | Reserve a seat (deducts entry fee and updates prize pool) |
| `/api/admin/start` | POST | Force-start the specified game (admin tooling) |
| `/api/admin/interval` | POST | Adjust call cadence (1–5s) for active game |

### Socket Events
- `lobbies:init` → initial lobby payload on connect
- `lobbies:refresh` → global lobby refresh broadcast after material changes
- `lobby:update` → granular updates for subscribers of a specific lobby
- `game:update` → per-game snapshots including seats, card, numbers, winners, and timers
- `player:update` → targeted balance/seat updates to subscribed player sockets

Clients should join lobby/game rooms using:
```ts
socket.emit("lobby:join", { lobbyId });
socket.emit("game:join", { gameId });
socket.emit("player:fetch", { playerId }); // also subscribes to future updates
```

## Data Model Highlights
- **players** — id, name, balance (cents), timestamps
- **lobbies** — id, descriptive name, entry fee (cents)
- **games** — status lifecycle, seat counts, prize pool, countdown, master card/seed, number history
- **seats** — seat number, player ref, derived row values, completion state
- **transactions** — audit ledger for debits (entry) and credits (payouts)

## Deployment
The project is configured for Vercel. After a successful local build:
```bash
vercel deploy --prod --yes --token $VERCEL_TOKEN --name agentic-766f12ea
```
Then verify DNS propagation:
```bash
curl https://agentic-766f12ea.vercel.app
```

## Scripts
- `npm run dev` – start the dev server with hot reload
- `npm run build` – create an optimized production build
- `npm start` – serve the production build locally
- `npm run lint` – run Next.js default linting pipeline

## Notes & Caveats
- SQLite runs in file-backed mode (`data/wildcard-bingo.db`). Adjust `SQLITE_PATH` in env if a different location is required.
- WebSocket transport relies on the Node.js runtime on Vercel. Ensure the project is deployed with the default (not edge) runtime for API routes.
- Prize payouts split evenly among simultaneous winners and round down to the nearest cent.

Happy dabbing! 🎉
