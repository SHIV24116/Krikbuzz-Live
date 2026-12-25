export function runsToBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePredictionPoints(predictedBucket, actualBucket) {
  if (predictedBucket === actualBucket) return 10;
  const order = ['0-5', '6-10', '11+'];
  const diff = Math.abs(order.indexOf(predictedBucket) - order.indexOf(actualBucket));
  return diff === 1 ? 3 : 0;
}

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function computeInningsStats(balls, oversLimit) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let maxOverStarted = 0;
  const battersMap = new Map();
  const bowlersMap = new Map();
  const oversMap = new Map();

  for (const b of balls) {
    runs += b.total_runs;
    if (b.is_wicket) wickets += 1;
    if (b.is_legal) legalBalls += 1;
    if (b.over_num > maxOverStarted) maxOverStarted = b.over_num;

    // Over breakdown
    if (!oversMap.has(b.over_num)) {
      oversMap.set(b.over_num, { over: b.over_num, runs: 0, wickets: 0, legalBalls: 0 });
    }
    const ov = oversMap.get(b.over_num);
    ov.runs += b.total_runs;
    if (b.is_wicket) ov.wickets += 1;
    if (b.is_legal) ov.legalBalls += 1;

    // Batter stats
    if (!battersMap.has(b.batsman)) {
      battersMap.set(b.batsman, {
        name: b.batsman,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: null
      });
    }
    const bat = battersMap.get(b.batsman);
    bat.runs += b.runs_batter;
    if (b.extras_type !== 'wide') bat.balls += 1;
    if (b.runs_batter === 4) bat.fours += 1;
    if (b.runs_batter === 6) bat.sixes += 1;

    if (b.is_wicket) {
      const outName = b.dismissed_batsman || b.batsman;
      if (!battersMap.has(outName)) {
        battersMap.set(outName, {
          name: outName,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          out: true,
          dismissal: `${b.wicket_type || 'out'} b ${b.bowler}`
        });
      } else {
        const outBat = battersMap.get(outName);
        outBat.out = true;
        outBat.dismissal = `${b.wicket_type || 'out'} b ${b.bowler}`;
      }
    }

    // Bowler stats
    if (!bowlersMap.has(b.bowler)) {
      bowlersMap.set(b.bowler, {
        name: b.bowler,
        legalBalls: 0,
        runs: 0,
        wickets: 0
      });
    }
    const bowl = bowlersMap.get(b.bowler);
    if (b.is_legal) bowl.legalBalls += 1;
    if (b.extras_type !== 'bye' && b.extras_type !== 'legbye') {
      bowl.runs += b.total_runs;
    }
    if (b.is_wicket && b.wicket_type !== 'run out') {
      bowl.wickets += 1;
    }
  }

  const batters = Array.from(battersMap.values()).map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0
  }));

  const bowlers = Array.from(bowlersMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runs * 6) / bw.legalBalls).toFixed(2)) : 0
  }));

  const runRate = legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;
  const completedOvers = Math.floor(legalBalls / 6);
  const currentOver = Math.min(oversLimit, completedOvers + 1);
  const nextPredictableOver =
    maxOverStarted >= oversLimit ? null : maxOverStarted + 1;

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate,
    maxOverStarted,
    currentOver,
    nextPredictableOver,
    batters,
    bowlers,
    overBreakdown: Array.from(oversMap.values()).sort((a, b) => a.over - b.over)
  };
}

export function computeMatchSummary(db, match) {
  const balls = db
    .prepare(
      'SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC'
    )
    .all(match.id, match.current_cycle);

  const inn1Balls = balls.filter((b) => b.innings === 1);
  const inn2Balls = balls.filter((b) => b.innings === 2);

  const innings1 = computeInningsStats(inn1Balls, match.overs_limit);
  const innings2 = computeInningsStats(inn2Balls, match.overs_limit);

  const activeInningsNum = match.current_innings || 1;
  const activeInnings = activeInningsNum === 1 ? innings1 : innings2;
  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;

  const summaries = db
    .prepare(
      'SELECT innings, highlights_json FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC'
    )
    .all(match.id, match.current_cycle)
    .map((row) => ({
      innings: row.innings,
      highlights: JSON.parse(row.highlights_json)
    }));

  return {
    id: match.id,
    title: match.title,
    teamA: match.team_a,
    teamB: match.team_b,
    oversLimit: match.overs_limit,
    status: match.status,
    seriesId: match.series_id || null,
    format: match.format || 'T20',
    venue: match.venue || null,
    scheduledAt: match.scheduled_at || null,
    resultText: match.result_text || null,
    teamAScore: match.team_a_score || null,
    teamBScore: match.team_b_score || null,
    potm: match.potm || null,
    currentCycle: match.current_cycle,
    currentInnings: activeInningsNum,
    targetRuns: match.target_runs,
    lastSeq: lastBall ? lastBall.seq : 0,
    battingTeam: activeInningsNum === 1 ? match.team_a : match.team_b,
    bowlingTeam: activeInningsNum === 1 ? match.team_b : match.team_a,
    score: {
      runs: activeInnings.runs,
      wickets: activeInnings.wickets,
      overs: activeInnings.overs,
      legalBalls: activeInnings.legalBalls,
      runRate: activeInnings.runRate
    },
    innings1: {
      team: match.team_a,
      ...innings1
    },
    innings2: {
      team: match.team_b,
      ...innings2
    },
    maxOverStarted: activeInnings.maxOverStarted,
    nextPredictableOver: activeInnings.nextPredictableOver,
    recentBalls: balls.slice(-12).reverse(),
    inningsSummaries: summaries
  };
}

export function scoreCompletedOver(db, matchId, cycle, innings, overNum) {
  const overBalls = db
    .prepare(
      'SELECT total_runs FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ?'
    )
    .all(matchId, cycle, innings, overNum);

  if (overBalls.length === 0) return [];

  const actualRuns = overBalls.reduce((sum, b) => sum + b.total_runs, 0);
  const actualBucket = runsToBucket(actualRuns);

  const pending = db
    .prepare(
      'SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND scored = 0'
    )
    .all(matchId, cycle, innings, overNum);

  const updateStmt = db.prepare(
    'UPDATE predictions SET points_awarded = ?, scored = 1 WHERE id = ?'
  );

  const results = [];
  for (const pred of pending) {
    const pts = scorePredictionPoints(pred.bucket, actualBucket);
    updateStmt.run(pts, pred.id);
    results.push({
      predictionId: pred.id,
      userId: pred.user_id,
      bucket: pred.bucket,
      actualBucket,
      actualRuns,
      points: pts
    });
  }

  return results;
}

export function getLeaderboard(db, matchId) {
  return db
    .prepare(
      `SELECT
        u.id AS userId,
        u.name AS name,
        COALESCE(SUM(p.points_awarded), 0) AS points,
        SUM(CASE WHEN p.scored = 1 AND p.points_awarded = 10 THEN 1 ELSE 0 END) AS exactHits,
        SUM(CASE WHEN p.scored = 1 AND p.points_awarded = 3 THEN 1 ELSE 0 END) AS adjacentHits,
        COUNT(p.id) AS totalPredictions
      FROM predictions p
      JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      GROUP BY u.id, u.name
      ORDER BY points DESC, exactHits DESC, totalPredictions ASC`
    )
    .all(matchId);
}
