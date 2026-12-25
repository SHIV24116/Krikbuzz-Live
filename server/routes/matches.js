import express from 'express';
import { computeMatchSummary, getLeaderboard } from '../services/cricket.js';
import { answerMatchQuestion, moderateChatMessage } from '../services/ai.js';

const VALID_BUCKETS = new Set(['0-5', '6-10', '11+']);
const CHAT_RATE_LIMIT = 5;
const CHAT_WINDOW_MS = 10_000;

export function createMatchesRouter(db, pubsub, simulator, auth, liveFeed = null) {
  const router = express.Router();
  const chatTimestamps = new Map(); // `${userId}:${matchId}` -> number[]

  const getMatch = db.prepare('SELECT * FROM matches WHERE id = ?');

  router.get('/', (_req, res) => {
    const rows = db.prepare('SELECT * FROM matches ORDER BY created_at ASC').all();
    const matches = rows.map((m) => ({
      ...computeMatchSummary(db, m),
      dataFeed: liveFeed ? liveFeed.getStatus() : undefined
    }));
    return res.json({ matches });
  });

  router.get('/series/all', (_req, res) => {
    const seriesRows = db.prepare('SELECT * FROM series ORDER BY start_date DESC').all();
    const matchRows = db.prepare('SELECT * FROM matches ORDER BY scheduled_at ASC, created_at ASC').all();
    const matchesBySeries = new Map();
    for (const m of matchRows) {
      const summary = computeMatchSummary(db, m);
      if (!matchesBySeries.has(m.series_id)) matchesBySeries.set(m.series_id, []);
      matchesBySeries.get(m.series_id).push(summary);
    }
    const series = seriesRows.map((s) => ({
      ...s,
      matches: matchesBySeries.get(s.id) || []
    }));
    return res.json({ series });
  });

  router.get('/:id', (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const summary = computeMatchSummary(db, match);
    if (liveFeed) summary.dataFeed = liveFeed.getStatus();
    return res.json({ match: summary });
  });

  router.get('/:id/balls', (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const sinceParam = Number(req.query.since || 0);
    const since = Number.isFinite(sinceParam) && sinceParam >= 0 ? sinceParam : 0;

    const balls = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(match.id, since);

    return res.json({ balls });
  });

  router.get('/:id/predictions', auth.requireAuth, (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const predictions = db
      .prepare(
        'SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND user_id = ? ORDER BY innings ASC, over_num ASC'
      )
      .all(match.id, match.current_cycle, req.user.id);

    return res.json({ predictions });
  });

  router.post('/:id/predictions', auth.requireAuth, (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = req.body?.bucket;

    if (![1, 2].includes(innings)) {
      return res.status(400).json({ error: 'Innings must be 1 or 2' });
    }
    if (!Number.isInteger(over) || over < 1 || over > match.overs_limit) {
      return res.status(400).json({ error: `Over must be an integer between 1 and ${match.overs_limit}` });
    }
    if (!VALID_BUCKETS.has(bucket)) {
      return res.status(400).json({ error: 'Bucket must be 0-5, 6-10, or 11+' });
    }

    if (match.status === 'completed') {
      return res.status(409).json({ error: 'Match has already completed' });
    }
    if (innings < match.current_innings) {
      return res.status(409).json({ error: 'Innings has already finished' });
    }
    if (innings === match.current_innings) {
      const maxOverRow = db
        .prepare(
          'SELECT COALESCE(MAX(over_num), 0) AS maxOver FROM balls WHERE match_id = ? AND cycle = ? AND innings = ?'
        )
        .get(match.id, match.current_cycle, innings);
      if (over <= maxOverRow.maxOver) {
        return res.status(409).json({ error: `Over ${over} has already started and is locked` });
      }
    }

    try {
      const result = db
        .prepare(
          `INSERT INTO predictions (match_id, cycle, user_id, innings, over_num, bucket)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(match.id, match.current_cycle, req.user.id, innings, over, bucket);

      const prediction = db
        .prepare('SELECT * FROM predictions WHERE id = ?')
        .get(result.lastInsertRowid);

      return res.status(201).json({ prediction });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'You have already submitted a prediction for this over' });
      }
      throw err;
    }
  });

  router.get('/:id/leaderboard', (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    return res.json({ leaderboard: getLeaderboard(db, match.id) });
  });

  router.get('/:id/chat', (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const messages = db
      .prepare('SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT 50')
      .all(match.id)
      .reverse();

    return res.json({ messages });
  });

  router.post('/:id/chat', auth.requireAuth, async (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      return res.status(400).json({ error: 'Message text is required' });
    }
    if (text.length > 300) {
      return res.status(400).json({ error: 'Message must be 300 characters or less' });
    }

    // Rate limit: 5 messages per 10 seconds
    const key = `${req.user.id}:${match.id}`;
    const now = Date.now();
    const recent = (chatTimestamps.get(key) || []).filter((ts) => now - ts < CHAT_WINDOW_MS);
    if (recent.length >= CHAT_RATE_LIMIT) {
      return res.status(429).json({
        error: 'Rate limit exceeded: max 5 messages per 10 seconds',
        retryAfterSeconds: Math.ceil((CHAT_WINDOW_MS - (now - recent[0])) / 1000)
      });
    }

    // AI moderation (blocks abuse with HTTP 422)
    const mod = await moderateChatMessage(text);
    if (!mod.allowed) {
      return res.status(422).json({
        error: mod.reason || 'Message blocked by AI moderation',
        code: 'MODERATION_BLOCKED'
      });
    }

    recent.push(now);
    chatTimestamps.set(key, recent);

    const result = db
      .prepare(
        'INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES (?, ?, ?, ?)'
      )
      .run(match.id, req.user.id, req.user.name, text);

    const message = db
      .prepare('SELECT * FROM chat_messages WHERE id = ?')
      .get(result.lastInsertRowid);

    pubsub.publish(match.id, {
      type: 'chat',
      message
    });

    return res.status(201).json({ message });
  });

  router.post('/:id/ask', async (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      return res.status(400).json({ error: 'Question is required' });
    }

    const summary = computeMatchSummary(db, match);
    const result = await answerMatchQuestion(question, summary);
    return res.json(result);
  });

  router.post('/:id/simulate', auth.requireAuth, auth.requireAdmin, async (req, res) => {
    const match = getMatch.get(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const ball = await simulator.stepMatch(match.id, req.body && Object.keys(req.body).length > 0 ? req.body : null);
    const updated = getMatch.get(match.id);
    return res.status(201).json({
      ball,
      scorecard: computeMatchSummary(db, updated)
    });
  });

  return router;
}
