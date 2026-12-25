# Krikbuzz Live

Real-time cricket match centre with WebSocket fan-out, missed-ball reconnect replay, over predictions & leaderboard, AI-moderated fan chat, and data-grounded match Q&A.

## Quick Start

```bash
npm install
npm --prefix client install
npm run build
npm start
```

Server runs on `http://localhost:3000` (API, `/ws`, and built PWA client).

### Seeded Test Accounts
- **Admin**: `admin@krikbuzz.live` / `admin123`
- **Fan**: `fan@krikbuzz.live` / `fan123`

## Contract & Integration Tests

```bash
npm test
```

Tests verify `/api/health`, auth & server-enforced roles, sequenced balls, 50-client WebSocket fan-out (<1s), reconnect replay (`since=<seq>`), prediction locking & scoring, chat rate limit (5/10s) & AI moderation (`422`), and grounded Q&A.

## Multi-Instance Scaling (G1)

```bash
docker compose up --build
```

Runs 2 Node instances behind Nginx with Redis Pub/Sub (`REDIS_URL=redis://redis:6379`).

## Walkthrough Notes
1. **How a reconnecting fan gets missed balls**: The client tracks `lastSeq` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. The hub buffers live pub/sub events while querying SQLite for `seq > since ORDER BY seq ASC`, sends missed balls in order, deduplicates buffered live events with `seq <= lastSentSeq`, and then streams live.
2. **How we stop the AI from inventing stats**: `computeMatchSummary` deterministically aggregates all batting, bowling, over, and score stats from `balls`. Only that verified JSON snapshot is passed to the LLM with strict refusal instructions (and a deterministic fallback when no LLM key is set).
3. **What breaks first at 100,000 fans**: Single-node SQLite write lock and single-process WebSocket event loop / OS file descriptors (~10k–30k sockets/node). Scaling requires horizontal WS edge nodes + Redis Pub/Sub (implemented), Postgres/read replicas for replay, and CDN caching for `GET /api/matches/:id/balls`.
