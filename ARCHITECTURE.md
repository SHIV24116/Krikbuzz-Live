# Architecture — Krikbuzz Live

## 1. System Diagram

```mermaid
flowchart LR
  Client["Mobile / Desktop PWA (React + Vite)"]
  WS["WebSocket Hub (/ws?matchId=&since=)"]
  API["Express REST API (/api/*)"]
  Sim["Demo Ball Simulator (2.5s loop)"]
  PubSub["MatchPubSub (Memory or Redis)"]
  DB[("SQLite WAL (users, matches, balls, predictions, chat)")]
  AI["Grounded AI Service (Gemini/Groq/OpenRouter + Fallback)"]

  Client <-->|"HTTP + Bearer JWT"| API
  Client <-->|"WS frames (ball, chat, commentary)"| WS
  API --> DB
  API --> AI
  API -->|"publish chat"| PubSub
  Sim -->|"persist ball (seq)"| DB
  Sim -->|"1. immediate fan-out"| PubSub
  Sim -.->|"2. async non-blocking"| AI
  AI -.->|"update commentary"| PubSub
  PubSub -->|"fan-out < 1s"| WS
  WS -->|"replay seq > since"| DB
```

---

## 2. Data Model (`node:sqlite` with WAL Mode)

| Table | Key Columns | Constraints & Indexes |
|---|---|---|
| `users` | `id`, `email`, `name`, `password_hash`, `role` (`'fan' \| 'admin'`), `created_at` | `email UNIQUE`, `CHECK (role IN ('fan', 'admin'))` |
| `series` | `id`, `name`, `season`, `format`, `status`, `start_date`, `end_date` | `id PRIMARY KEY` |
| `matches` | `id`, `title`, `team_a`, `team_b`, `overs_limit`, `status`, `current_cycle`, `current_innings`, `target_runs`, `series_id`, `format`, `venue`, `scheduled_at`, `result_text`, `team_a_score`, `team_b_score`, `potm` | `id PRIMARY KEY` |
| `balls` | `id`, `match_id`, `cycle`, `seq`, `innings`, `over_num`, `ball_in_over`, `is_legal`, `batsman`, `non_striker`, `bowler`, `runs_batter`, `extras_type`, `extras_runs`, `total_runs`, `is_wicket`, `wicket_type`, `dismissed_batsman`, `commentary` | `UNIQUE(match_id, seq)`, `idx_balls_match_seq(match_id, seq)`, `idx_balls_match_cycle(match_id, cycle, seq)` |
| `predictions` | `id`, `match_id`, `cycle`, `user_id`, `innings`, `over_num`, `bucket`, `points_awarded`, `scored` | `UNIQUE(match_id, cycle, user_id, innings, over_num)`, `CHECK (bucket IN ('0-5','6-10','11+'))` |
| `chat_messages` | `id`, `match_id`, `user_id`, `user_name`, `text`, `created_at` | `idx_chat_match(match_id, id DESC)` |
| `innings_summaries` | `id`, `match_id`, `cycle`, `innings`, `highlights_json` | `UNIQUE(match_id, cycle, innings)` |

---

## 3. Core Flows & Engineering Trade-Offs

### A. Reconnect Replay Without Gaps or Duplicates
- **Design**: When a client connects to `/ws?matchId=demo&since=42`, the hub (`server/realtime/hub.js`) immediately subscribes to live pub/sub events in a `replaying = true` state and pushes incoming events into an in-memory buffer. It then queries `SELECT * FROM balls WHERE match_id = ? AND seq > 42 ORDER BY seq ASC`, sends each missed ball while updating `lastSentSeq`, drains the buffer skipping any event with `seq <= lastSentSeq`, and finally switches to direct live streaming.
- **Trade-off**: Slightly more state per socket during the brief handshake in exchange for a strict guarantee of zero missed deliveries and zero duplicate `seq` frames even if a ball lands mid-query.

### B. Non-Blocking AI Commentary & Anti-Hallucination Q&A
- **Design**:
  1. **Commentary**: The simulator persists the ball and publishes `{ type: "ball", seq, ball }` **before** invoking `generateBallCommentary()`. Commentary updates arrive asynchronously as `{ type: "commentary", seq, commentary }`, ensuring LLM latency never delays the `< 1s` ball feed.
  2. **Ask the Match**: `computeMatchSummary()` deterministically aggregates all scores, run rates, batters, bowlers, and recent balls from SQLite. Only that verified JSON snapshot is passed to the LLM with explicit refusal rules for unrecorded topics (weather, pitch, future winners), backed by a deterministic parser/refusal fallback.
- **Trade-off**: Deterministic aggregation limits Q&A to recorded match statistics, which intentionally sacrifices open-ended trivia to guarantee zero fabricated numbers.

### C. Prediction Locking & Scoring
- **Design**: Over predictions are locked as soon as `over <= MAX(over_num)` in `balls` for the current `(match_id, cycle, innings)`, catching even wides/no-balls at the start of an over. Double predictions are blocked at the database layer via `UNIQUE(match_id, cycle, user_id, innings, over_num)`.
- **Trade-off**: Enforcing uniqueness in SQLite guarantees race-free protection under concurrent requests.

### D. Single-Origin Architecture vs. Separate Services
- **Design**: Express serves `/api/*`, `ws` upgrades `/ws` on the same HTTP server, and Vite's production bundle is served from `client/dist/`.
- **Trade-off**: Eliminates CORS configuration and simplifies single-container deployment for a hackathon, while `MatchPubSub` (`REDIS_URL`) still allows horizontal scaling across multiple Node instances behind Nginx (`docker-compose.yml`).

### E. What Breaks First at 100,000 Fans?
1. **Single-process WebSocket event loop & OS file descriptors**: One Node process saturates around 10k–30k concurrent sockets (memory, GC pauses during JSON serialization, FD limits).
   - *Fix*: Run multiple stateless WS edge nodes behind an L4/L7 load balancer connected via Redis Pub/Sub (`REDIS_URL`), and serialize each ball payload once per broadcast rather than per client.
2. **SQLite single-writer lock & replay storm**: If 100k fans reconnect simultaneously after a network blip, 100k `SELECT ... WHERE seq > ?` queries hit one SQLite file.
   - *Fix*: Move to Postgres with read replicas for replay queries and cache recent ball slices (`since=N`) in Redis/CDN.
