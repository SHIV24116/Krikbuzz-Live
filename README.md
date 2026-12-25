# Krikbuzz Live

**Live Demo:** https://krikbuzz-live-0f51.onrender.com/

A real-time, mobile-first cricket match centre with WebSocket ball-by-ball streaming, missed-ball reconnect replay, over-bucket predictions & live leaderboard, AI-moderated fan chat, data-grounded `"Ask the match"`, and scheduled/completed series views.

---

## Screenshots

### Live Match Centre
![Live Match Centre](docs/screenshots/live-match.png)

### Matches, Schedule & Series
![Schedule and Series](docs/screenshots/schedule-series.png)

---

## How It Currently Works

1. **Live Data & Automatic Simulator Fallback (`server/services/liveFeed.js` + `server/services/simulator.js`)**:
   - On startup, `LiveDataFeedManager` checks environment variables for a real cricket data provider (`CRICAPI_KEY` or `SPORTMONKS_API_KEY`).
   - **If a key is configured**: it polls the external cricket API (`LIVE_FEED_INTERVAL_MS`, default `5000ms`), logs `[LiveFeed] Connected to <Provider>`, normalizes incoming deliveries into the `balls` table, and shows **`Connected to <Provider>`** in the UI header.
   - **If no key is configured OR the external API fails / times out / has no active live match**: it logs the reason (`[LiveFeed] ... Shifting to Simulator (Demo)`) and **automatically falls back** to `MatchSimulator`, which drives the always-live `demo` match (1 delivery every `2.5s`, looping forever) and shows **`Connected to Simulator (Demo)`** or **`Connected to Simulator (Fallback)`** in the UI.
2. **Real-Time Fan-Out & Replay (`server/realtime/hub.js` + `server/realtime/pubsub.js`)**:
   - Every ball is persisted in SQLite (`WAL` mode) with a monotonically increasing `seq` and immediately broadcast over WebSockets (`/ws?matchId=<id>&since=<seq>`).
   - Reconnecting clients send their last `seq`; the hub buffers live events while replaying missed balls (`seq > since ORDER BY seq ASC`), deduplicates by `seq`, and then streams live.
3. **Grounded AI (`server/services/ai.js`)**:
   - **Ball Commentary**: Generated asynchronously after the ball is broadcast so LLM latency never blocks the `<1s` live feed.
   - **Ask the Match**: `computeMatchSummary()` deterministically aggregates all scores, batters, bowlers, and run rates from SQLite; only that verified JSON snapshot is sent to the LLM (or deterministic fallback) with strict refusal rules for unrecorded topics.
   - **Fan Chat Moderation**: Blocks abusive messages with `HTTP 422` and enforces a 5 messages / 10s rate limit (`HTTP 429`).

---

## Adding & Operating Different APIs (Cricket Data + AI)

All external integrations are **zero-code, environment-driven** — add any key in `.env` (locally) or in **Render → Environment** and restart:

### 1. Live Cricket Data Providers
| Env Variable | Provider | Behavior |
|---|---|---|
| `CRICAPI_KEY` (or `CRICKET_API_KEY`) | **CricAPI** (`api.cricapi.com/v1`) | Polls `currentMatches` (or `match_info` if `CRICKET_MATCH_ID` is set). Auto-falls back to Simulator on error or when no live match is active. |
| `SPORTMONKS_API_KEY` | **Sportmonks** (`cricket.sportmonks.com/api/v2.0/livescores`) | Polls live fixtures and ingests score updates. Auto-falls back to Simulator on error. |
| *(none)* | **Simulator (Demo)** | Built-in realistic T20 ball simulator emitting a delivery every `SIMULATOR_INTERVAL_MS` (default `2500ms`). |

Optional tuning: `CRICKET_MATCH_ID=<external-match-id>`, `LIVE_FEED_INTERVAL_MS=5000`.

### 2. AI / LLM Providers
| Env Variable | Provider | Model Used |
|---|---|---|
| `GEMINI_API_KEY` | **Google Gemini** | `gemini-2.0-flash` |
| `GROQ_API_KEY` | **Groq** | `llama-3.1-8b-instant` |
| `OPENROUTER_API_KEY` | **OpenRouter** | `google/gemini-2.0-flash-001` |
| *(none)* | **Deterministic Fallback** | Local data-computed commentary, moderation, highlights & Q&A |

### 3. Horizontal WebSocket Scaling
| Env Variable | Purpose |
|---|---|
| `REDIS_URL` | Enables Redis Pub/Sub (`ioredis`) across multiple app instances (`docker compose up --build` with Nginx). |

---

## Quick Start (Local)

```bash
npm install
npm --prefix client install
npm run build
npm start
```

Open `http://localhost:3000` (works in a fresh Incognito window with no prior state).

### Environment Variables (`.env.example`)
Copy `.env.example` to `.env` if you want to customize settings or enable external LLM/Redis integrations. **No `.env` is required to run locally** — sensible defaults and a deterministic data-grounded AI fallback are built in.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP + WebSocket server port |
| `JWT_SECRET` | dev fallback | HMAC-SHA256 signing secret (set a strong secret in production) |
| `DB_PATH` | `./data/krikbuzz.db` | SQLite database file path |
| `SIMULATOR_INTERVAL_MS` | `2500` | Demo match ball interval in ms (always-live `demo` match) |
| `REDIS_URL` | unset | Optional Redis URL for multi-instance WebSocket Pub/Sub (G1) |
| `GEMINI_API_KEY` | unset | Optional Gemini API key for live LLM commentary/Q&A/moderation |
| `GROQ_API_KEY` | unset | Optional Groq API key (alternative LLM provider) |
| `OPENROUTER_API_KEY` | unset | Optional OpenRouter API key (alternative LLM provider) |

---

## Seeded Test Logins

| Role | Email | Password | Capabilities |
|---|---|---|---|
| **Admin** | `admin@krikbuzz.live` | `admin123` | All fan features + `POST /api/matches/:id/simulate` & live `+Ball / +6 / +W` controls |
| **Fan** | `fan@krikbuzz.live` | `fan123` | Predictions, fan chat, `"Ask the match"`, live feed & schedule |

Public `POST /api/auth/signup` always enforces `role: "fan"` on the server.

---

## Feature Status

### Mandatory (M1–M7)
- [x] **M1 Auth & Roles**: Signup & login with scrypt password hashing, Bearer JWT auth, and server-enforced `fan` / `admin` roles.
- [x] **M2 Live Feed & Scorecard**: Every ball persisted with monotonically increasing `seq`; accurate runs, wickets, legal-ball overs, and run rate.
- [x] **M3 Realtime & Replay**: WebSocket `/ws?matchId=<id>&since=<seq>` fans out balls to 50+ clients in `<1s` and replays missed balls in strict `seq` order before live ones.
- [x] **M4 Predictions & Leaderboard**: Over buckets (`0-5`, `6-10`, `11+`), locked once the over begins, 1 prediction per fan per over, scored `10` (exact) / `3` (adjacent) / `0`, live leaderboard.
- [x] **M5 Fan Chat**: Realtime WebSocket chat per match, 5 messages / 10s rate limit (`429`), AI moderation blocking abuse (`422`).
- [x] **M6 Grounded AI**: Non-blocking 1-line ball commentary from ball data only; `"Ask the match"` computed strictly from stored SQLite match data with explicit refusal for unrecorded questions.
- [x] **M7 Product Quality**: Mobile-first responsive UI, loading/empty/error states, keyboard navigation, `aria-live` scoreboard, and Schedule & Series views.

### Good to Have & Bonus
- [x] **G1 Multi-Instance Scaling**: Redis Pub/Sub (`ioredis`) via `REDIS_URL` + `docker-compose.yml` + `nginx.conf`.
- [x] **G2 AI Innings Summary**: 3 data-grounded highlights generated and broadcast when an innings ends.
- [x] **Bonus — Wicket Push Alerts**: Browser `Notification` API toggle for live wickets.
- [x] **Bonus — Offline PWA Scorecard**: `manifest.json` + `sw.js` service worker + `localStorage` fallback.
- [x] **Bonus — Voice "Ask the match"**: Web Speech API (`SpeechRecognition`) voice input.

---

## Required API & WebSocket Contract

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{email, password, name}` → `{ "token": "...", "user": {...} }`
- `POST /api/auth/login` `{email, password}` → `{ "token": "...", "user": {...} }`
- `GET /api/matches` → `{ "matches": [...] }`
- `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }`
- `WS /ws?matchId=<id>&since=<seq>` → JSON `{ "type": "ball", "seq": <int>, "ball": {...} }`
- `POST /api/matches/:id/predictions` `{innings, over, bucket}`
- `GET /api/matches/:id/leaderboard` → `{ "leaderboard": [...] }`
- `POST /api/matches/:id/chat` `{text}` (`422` on abuse, `429` on rate limit)
- `POST /api/matches/:id/ask` `{question}` → `{ "answer": "..." }`
- `POST /api/matches/:id/simulate` (admin only)

---

## Testing

```bash
npm test
```

Runs [tests/contract.test.js](tests/contract.test.js) (8 automated contract & integration tests, including 50-client concurrent WebSocket fan-out under 1s and reconnect replay).

---

## Deploying a Live Link (Incognito-Ready)

1. Push this repo to GitHub.
2. Create a Web Service on **Render** or **Railway** (using the included `Dockerfile` or Node build `npm install && npm --prefix client install && npm run build`, start command `npm start`).
3. Set `JWT_SECRET` in environment variables (and optionally `GEMINI_API_KEY`).
4. Open the generated `https://...` URL in an **Incognito window** to verify.

---

## AI Usage Log

- **Development Assistance**: Used AI coding assistant (Antigravity / Gemini) to plan the architecture, scaffold the Express + `ws` + SQLite backend, build the React + Tailwind PWA UI, and write the 50-client WebSocket contract test suite. All generated code was reviewed, verified against the contract tests (`npm test`), and smoke-tested end-to-end.
- **Runtime AI Features**: Implemented in `server/services/ai.js` with strict JSON-grounded prompts (supporting Gemini, Groq, and OpenRouter) and a deterministic data-computed fallback so the app remains 100% functional and hallucination-free even without an external API key.
