import { computeMatchSummary, scoreCompletedOver } from './cricket.js';

export class LiveDataFeedManager {
  constructor(db, pubsub, intervalMs = Number(process.env.LIVE_FEED_INTERVAL_MS || 5000)) {
    this.db = db;
    this.pubsub = pubsub;
    this.intervalMs = intervalMs;
    this.timer = null;
    this.seenExternalKeys = new Set();

    const cricApiKey = process.env.CRICAPI_KEY || process.env.CRICKET_API_KEY || '';
    const sportmonksKey = process.env.SPORTMONKS_API_KEY || '';

    if (cricApiKey) {
      this.configuredProvider = 'CricAPI';
      this.apiKey = cricApiKey;
    } else if (sportmonksKey) {
      this.configuredProvider = 'Sportmonks';
      this.apiKey = sportmonksKey;
    } else {
      this.configuredProvider = null;
      this.apiKey = '';
    }

    this.status = {
      mode: 'simulator',
      provider: 'Simulator (Demo)',
      configuredProvider: this.configuredProvider,
      connected: true,
      lastSyncAt: null,
      lastError: null
    };
  }

  getStatus() {
    return { ...this.status };
  }

  isLiveApiActive() {
    return this.status.mode === 'live_api' && this.status.connected;
  }

  start() {
    if (!this.configuredProvider) {
      console.log('[LiveFeed] No external cricket API key set. Connected to Simulator (Demo).');
      return;
    }
    console.log(`[LiveFeed] Configured external provider: ${this.configuredProvider}. Attempting sync...`);
    this.pollOnce().catch(() => {});
    this.timer = setInterval(() => {
      this.pollOnce().catch(() => {});
    }, this.intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async pollOnce() {
    if (!this.configuredProvider) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    try {
      let liveUpdate = null;
      if (this.configuredProvider === 'CricAPI') {
        liveUpdate = await this.fetchFromCricApi(controller.signal);
      } else if (this.configuredProvider === 'Sportmonks') {
        liveUpdate = await this.fetchFromSportmonks(controller.signal);
      }

      if (!liveUpdate) {
        throw new Error('No active live match payload returned');
      }

      const wasFallback = this.status.mode !== 'live_api';
      this.status = {
        mode: 'live_api',
        provider: this.configuredProvider,
        configuredProvider: this.configuredProvider,
        connected: true,
        lastSyncAt: new Date().toISOString(),
        lastError: null
      };

      if (wasFallback) {
        console.log(`[LiveFeed] Connected to ${this.configuredProvider} (${liveUpdate.matchTitle}).`);
      }

      this.ingestExternalDelivery(liveUpdate);
    } catch (err) {
      const msg = err?.name === 'AbortError' ? 'Request timed out' : err?.message || 'Fetch failed';
      if (this.status.mode !== 'simulator' || this.status.lastError !== msg) {
        console.warn(`[LiveFeed] ${this.configuredProvider} fetch failed (${msg}). Shifting to Simulator (Demo).`);
      }
      this.status = {
        mode: 'simulator',
        provider: 'Simulator (Fallback)',
        configuredProvider: this.configuredProvider,
        connected: true,
        lastSyncAt: this.status.lastSyncAt,
        lastError: msg
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async fetchFromCricApi(signal) {
    const matchId = process.env.CRICKET_MATCH_ID || '';
    const url = matchId
      ? `https://api.cricapi.com/v1/match_info?apikey=${encodeURIComponent(this.apiKey)}&id=${encodeURIComponent(matchId)}`
      : `https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(this.apiKey)}&offset=0`;

    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.status === 'failure') {
      throw new Error(json.reason || 'CricAPI rejected key or quota exceeded');
    }

    const matchObj = Array.isArray(json.data)
      ? json.data.find((m) => m.matchStarted && !m.matchEnded) || json.data[0]
      : json.data;

    if (!matchObj) return null;

    const scoreArr = Array.isArray(matchObj.score) ? matchObj.score : [];
    const latestScore = scoreArr[scoreArr.length - 1] || {};
    const externalKey = `${matchObj.id}:${latestScore.r ?? 0}:${latestScore.w ?? 0}:${latestScore.o ?? 0}`;

    return {
      externalKey,
      matchTitle: matchObj.name || 'Live Match',
      runs: Number(latestScore.r ?? 0),
      wickets: Number(latestScore.w ?? 0),
      overs: Number(latestScore.o ?? 0),
      inningName: latestScore.inning || 'Live Innings'
    };
  }

  async fetchFromSportmonks(signal) {
    const url = `https://cricket.sportmonks.com/api/v2.0/livescores?api_token=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const fixture = Array.isArray(json.data) ? json.data[0] : null;
    if (!fixture) return null;

    const runs = Number(fixture.runs?.[0]?.score ?? 0);
    const wickets = Number(fixture.runs?.[0]?.wickets ?? 0);
    const overs = Number(fixture.runs?.[0]?.overs ?? 0);

    return {
      externalKey: `${fixture.id}:${runs}:${wickets}:${overs}`,
      matchTitle: fixture.note || `Fixture #${fixture.id}`,
      runs,
      wickets,
      overs,
      inningName: 'Live Innings'
    };
  }

  ingestExternalDelivery(update) {
    if (this.seenExternalKeys.has(update.externalKey)) return;
    this.seenExternalKeys.add(update.externalKey);

    const match = this.db.prepare('SELECT * FROM matches WHERE id = ?').get('demo');
    if (!match) return;

    const maxSeqRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM balls WHERE match_id = ?')
      .get('demo');
    const seq = maxSeqRow.maxSeq + 1;
    const overNum = Math.floor(update.overs) + 1;
    const ballInOver = Math.round((update.overs % 1) * 10) || 1;

    const ball = {
      match_id: 'demo',
      cycle: match.current_cycle,
      seq,
      innings: match.current_innings,
      over_num: overNum,
      ball_in_over: ballInOver,
      is_legal: 1,
      batsman: 'Live Batter',
      non_striker: 'Partner',
      bowler: 'Live Bowler',
      runs_batter: 0,
      extras_type: null,
      extras_runs: 0,
      total_runs: 0,
      is_wicket: 0,
      wicket_type: null,
      dismissed_batsman: null,
      commentary: `${this.configuredProvider} sync: ${update.matchTitle} — ${update.runs}/${update.wickets} (${update.overs} ov).`
    };

    const res = this.db
      .prepare(
        `INSERT INTO balls (
          match_id, cycle, seq, innings, over_num, ball_in_over, is_legal,
          batsman, non_striker, bowler, runs_batter, extras_type, extras_runs,
          total_runs, is_wicket, wicket_type, dismissed_batsman, commentary
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ball.match_id, ball.cycle, ball.seq, ball.innings, ball.over_num, ball.ball_in_over,
        ball.is_legal, ball.batsman, ball.non_striker, ball.bowler, ball.runs_batter,
        ball.extras_type, ball.extras_runs, ball.total_runs, ball.is_wicket,
        ball.wicket_type, ball.dismissed_batsman, ball.commentary
      );
    ball.id = Number(res.lastInsertRowid);

    scoreCompletedOver(this.db, 'demo', match.current_cycle, match.current_innings, overNum);
    const scorecard = computeMatchSummary(this.db, match);
    scorecard.dataFeed = this.getStatus();

    this.pubsub.publish('demo', {
      type: 'ball',
      seq: ball.seq,
      ball,
      scorecard
    });
  }
}
