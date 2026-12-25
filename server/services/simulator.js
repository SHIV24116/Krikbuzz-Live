import {
  computeInningsStats,
  computeMatchSummary,
  getLeaderboard,
  scoreCompletedOver
} from './cricket.js';
import {
  generateBallCommentary,
  generateInningsSummary
} from './ai.js';

const TEAMS = {
  IND: {
    batters: ['R. Sharma', 'Y. Jaiswal', 'V. Kohli', 'S. Yadav', 'H. Pandya', 'R. Jadeja', 'A. Patel'],
    bowlers: ['J. Bumrah', 'A. Singh', 'M. Siraj', 'K. Yadav', 'H. Pandya']
  },
  AUS: {
    batters: ['T. Head', 'M. Marsh', 'S. Smith', 'G. Maxwell', 'M. Stoinis', 'T. David', 'P. Cummins'],
    bowlers: ['M. Starc', 'J. Hazlewood', 'P. Cummins', 'A. Zampa', 'M. Stoinis']
  }
};

export class MatchSimulator {
  constructor(db, pubsub, intervalMs = Number(process.env.SIMULATOR_INTERVAL_MS || 2500), liveFeed = null) {
    this.db = db;
    this.pubsub = pubsub;
    this.intervalMs = intervalMs;
    this.liveFeed = liveFeed;
    this.timer = null;
    this.stateByMatch = new Map();
    this.pauseUntil = new Map();
  }

  start() {
    if (this.timer) return;
    // Emit first ball quickly if demo has none, then loop every intervalMs
    const demoBalls = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM balls WHERE match_id = ?')
      .get('demo');
    if (demoBalls.cnt === 0 && !this.liveFeed?.isLiveApiActive()) {
      this.stepMatch('demo').catch((err) => console.error('Initial sim error:', err));
    }

    this.timer = setInterval(() => {
      if (this.liveFeed?.isLiveApiActive()) return;
      this.stepMatch('demo').catch((err) => console.error('Simulator tick error:', err));
    }, this.intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getLineupState(match) {
    const key = `${match.id}:${match.current_cycle}:${match.current_innings}`;
    if (!this.stateByMatch.has(key)) {
      const battingCode = match.current_innings === 1 ? match.team_a : match.team_b;
      const bowlingCode = match.current_innings === 1 ? match.team_b : match.team_a;
      const batList = (TEAMS[battingCode] || TEAMS.IND).batters;
      const bowlList = (TEAMS[bowlingCode] || TEAMS.AUS).bowlers;

      // Reconstruct striker/non-striker from existing balls in this innings if server restarted
      const existing = this.db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? ORDER BY seq ASC')
        .all(match.id, match.current_cycle, match.current_innings);

      let strikerIdx = 0;
      let nonStrikerIdx = 1;
      let nextBatterIdx = 2;

      for (const b of existing) {
        if (b.is_wicket) {
          strikerIdx = Math.min(nextBatterIdx, batList.length - 1);
          nextBatterIdx += 1;
        } else if (b.runs_batter % 2 === 1) {
          [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
        }
        if (b.is_legal && b.ball_in_over === 6) {
          [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
        }
      }

      this.stateByMatch.set(key, {
        batList,
        bowlList,
        strikerIdx,
        nonStrikerIdx,
        nextBatterIdx
      });
    }
    return this.stateByMatch.get(key);
  }

  async stepMatch(matchId, customBall = null) {
    const now = Date.now();
    const pausedUntil = this.pauseUntil.get(matchId) || 0;
    if (!customBall && now < pausedUntil) {
      return null;
    }

    const match = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!match) return null;

    // If match was completed or in innings_break and pause expired, advance state
    if (match.status === 'innings_break') {
      this.db
        .prepare('UPDATE matches SET status = ?, current_innings = 2 WHERE id = ?')
        .run('live', match.id);
      match.status = 'live';
      match.current_innings = 2;
    } else if (match.status === 'completed') {
      const nextCycle = match.current_cycle + 1;
      this.db
        .prepare(
          'UPDATE matches SET status = ?, current_cycle = ?, current_innings = 1, target_runs = NULL WHERE id = ?'
        )
        .run('live', nextCycle, match.id);
      match.status = 'live';
      match.current_cycle = nextCycle;
      match.current_innings = 1;
      match.target_runs = null;
    }

    const summaryBefore = computeMatchSummary(this.db, match);
    const activeInningsStats =
      match.current_innings === 1 ? summaryBefore.innings1 : summaryBefore.innings2;

    const lineup = this.getLineupState(match);
    const legalBalls = activeInningsStats.legalBalls;
    const overNum = Math.floor(legalBalls / 6) + 1;
    const bowler = lineup.bowlList[(overNum - 1) % lineup.bowlList.length];
    const batsman = lineup.batList[lineup.strikerIdx] || lineup.batList[0];
    const nonStriker = lineup.batList[lineup.nonStrikerIdx] || lineup.batList[1];

    const outcome = customBall
      ? this.normalizeCustomBall(customBall)
      : this.generateRandomOutcome();

    const isLegal = outcome.extras_type !== 'wide' && outcome.extras_type !== 'noball';
    const ballInOver = isLegal ? (legalBalls % 6) + 1 : (legalBalls % 6) + 1;

    const maxSeqRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM balls WHERE match_id = ?')
      .get(match.id);
    const seq = maxSeqRow.maxSeq + 1;

    const ballRecord = {
      match_id: match.id,
      cycle: match.current_cycle,
      seq,
      innings: match.current_innings,
      over_num: overNum,
      ball_in_over: ballInOver,
      is_legal: isLegal ? 1 : 0,
      batsman,
      non_striker: nonStriker,
      bowler,
      runs_batter: outcome.runs_batter,
      extras_type: outcome.extras_type,
      extras_runs: outcome.extras_runs,
      total_runs: outcome.runs_batter + outcome.extras_runs,
      is_wicket: outcome.is_wicket ? 1 : 0,
      wicket_type: outcome.wicket_type || null,
      dismissed_batsman: outcome.is_wicket ? batsman : null,
      commentary: ''
    };

    // Persist immediately so live feed is never blocked by AI latency
    const insertRes = this.db
      .prepare(
        `INSERT INTO balls (
          match_id, cycle, seq, innings, over_num, ball_in_over, is_legal,
          batsman, non_striker, bowler, runs_batter, extras_type, extras_runs,
          total_runs, is_wicket, wicket_type, dismissed_batsman, commentary
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ballRecord.match_id,
        ballRecord.cycle,
        ballRecord.seq,
        ballRecord.innings,
        ballRecord.over_num,
        ballRecord.ball_in_over,
        ballRecord.is_legal,
        ballRecord.batsman,
        ballRecord.non_striker,
        ballRecord.bowler,
        ballRecord.runs_batter,
        ballRecord.extras_type,
        ballRecord.extras_runs,
        ballRecord.total_runs,
        ballRecord.is_wicket,
        ballRecord.wicket_type,
        ballRecord.dismissed_batsman,
        ballRecord.commentary
      );

    ballRecord.id = Number(insertRes.lastInsertRowid);

    // Rotate strike
    if (ballRecord.is_wicket) {
      lineup.strikerIdx = Math.min(lineup.nextBatterIdx, lineup.batList.length - 1);
      lineup.nextBatterIdx += 1;
    } else if (ballRecord.runs_batter % 2 === 1) {
      [lineup.strikerIdx, lineup.nonStrikerIdx] = [lineup.nonStrikerIdx, lineup.strikerIdx];
    }
    if (isLegal && ballInOver === 6) {
      [lineup.strikerIdx, lineup.nonStrikerIdx] = [lineup.nonStrikerIdx, lineup.strikerIdx];
    }

    // Check over completion & score predictions
    let scoredPredictions = [];
    if (isLegal && ballInOver === 6) {
      scoredPredictions = scoreCompletedOver(
        this.db,
        match.id,
        match.current_cycle,
        match.current_innings,
        overNum
      );
    }

    // Check innings / match completion
    const newLegalBalls = legalBalls + (isLegal ? 1 : 0);
    const newRuns = activeInningsStats.runs + ballRecord.total_runs;
    const newWickets = activeInningsStats.wickets + (ballRecord.is_wicket ? 1 : 0);
    const allOut = newWickets >= 6;
    const oversDone = newLegalBalls >= match.overs_limit * 6;
    const chasedTarget = match.current_innings === 2 && match.target_runs && newRuns >= match.target_runs;

    if (allOut || oversDone || chasedTarget) {
      // Score partial over if innings ended mid-over
      if (!(isLegal && ballInOver === 6)) {
        const partial = scoreCompletedOver(
          this.db,
          match.id,
          match.current_cycle,
          match.current_innings,
          overNum
        );
        scoredPredictions.push(...partial);
      }

      if (match.current_innings === 1) {
        this.db
          .prepare('UPDATE matches SET status = ?, target_runs = ? WHERE id = ?')
          .run('innings_break', newRuns + 1, match.id);
        this.pauseUntil.set(match.id, Date.now() + 5000);
        this.publishInningsSummary(match, 1).catch(() => {});
      } else {
        this.db
          .prepare('UPDATE matches SET status = ? WHERE id = ?')
          .run('completed', match.id);
        this.pauseUntil.set(match.id, Date.now() + 6000);
        this.publishInningsSummary(match, 2).catch(() => {});
      }
    }

    const updatedMatch = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(match.id);
    const summaryAfter = computeMatchSummary(this.db, updatedMatch);
    if (this.liveFeed) {
      summaryAfter.dataFeed = this.liveFeed.getStatus();
    }

    // Broadcast ball immediately (<1s requirement)
    this.pubsub.publish(match.id, {
      type: 'ball',
      seq: ballRecord.seq,
      ball: ballRecord,
      scorecard: summaryAfter
    });

    if (scoredPredictions.length > 0) {
      this.pubsub.publish(match.id, {
        type: 'prediction_scored',
        over: overNum,
        innings: match.current_innings,
        scored: scoredPredictions,
        leaderboard: getLeaderboard(this.db, match.id)
      });
    }

    // Generate AI commentary asynchronously so it NEVER blocks the live feed
    generateBallCommentary(ballRecord, summaryAfter)
      .then((commentary) => {
        this.db
          .prepare('UPDATE balls SET commentary = ? WHERE id = ?')
          .run(commentary, ballRecord.id);
        this.pubsub.publish(match.id, {
          type: 'commentary',
          seq: ballRecord.seq,
          ballId: ballRecord.id,
          commentary
        });
      })
      .catch(() => {});

    return ballRecord;
  }

  async publishInningsSummary(match, inningsNum) {
    const balls = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? ORDER BY seq ASC')
      .all(match.id, match.current_cycle, inningsNum);
    const stats = computeInningsStats(balls, match.overs_limit);
    stats.team = inningsNum === 1 ? match.team_a : match.team_b;

    const highlights = await generateInningsSummary(stats, match, inningsNum);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO innings_summaries (match_id, cycle, innings, highlights_json)
         VALUES (?, ?, ?, ?)`
      )
      .run(match.id, match.current_cycle, inningsNum, JSON.stringify(highlights));

    this.pubsub.publish(match.id, {
      type: 'innings_summary',
      innings: inningsNum,
      highlights
    });
  }

  normalizeCustomBall(custom) {
    return {
      runs_batter: Number(custom.runs_batter ?? custom.runs ?? 0),
      extras_type: custom.extras_type || null,
      extras_runs: Number(custom.extras_runs ?? 0),
      is_wicket: Boolean(custom.is_wicket),
      wicket_type: custom.wicket_type || (custom.is_wicket ? 'caught' : null)
    };
  }

  generateRandomOutcome() {
    const r = Math.random();
    if (r < 0.05) {
      return { runs_batter: 0, extras_type: 'wide', extras_runs: 1, is_wicket: false, wicket_type: null };
    }
    if (r < 0.08) {
      return { runs_batter: 1, extras_type: 'noball', extras_runs: 1, is_wicket: false, wicket_type: null };
    }
    if (r < 0.14) {
      const types = ['caught', 'bowled', 'lbw', 'caught'];
      return {
        runs_batter: 0,
        extras_type: null,
        extras_runs: 0,
        is_wicket: true,
        wicket_type: types[Math.floor(Math.random() * types.length)]
      };
    }
    if (r < 0.36) return { runs_batter: 0, extras_type: null, extras_runs: 0, is_wicket: false, wicket_type: null };
    if (r < 0.66) return { runs_batter: 1, extras_type: null, extras_runs: 0, is_wicket: false, wicket_type: null };
    if (r < 0.78) return { runs_batter: 2, extras_type: null, extras_runs: 0, is_wicket: false, wicket_type: null };
    if (r < 0.91) return { runs_batter: 4, extras_type: null, extras_runs: 0, is_wicket: false, wicket_type: null };
    return { runs_batter: 6, extras_type: null, extras_runs: 0, is_wicket: false, wicket_type: null };
  }
}
