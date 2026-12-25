// Grounded AI service for Krikbuzz Live
// Supports Gemini / Groq / OpenRouter when API keys are set, with deterministic
// data-grounded fallback so the app works reliably offline and never hallucinates stats.

const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'cunt',
  'slut',
  'whore',
  'chutiya',
  'madarchod',
  'behenchod',
  'bhosdike',
  'harami',
  'kutta',
  'mc',
  'bc',
  'kill yourself',
  'kys',
  'nigger',
  'faggot',
  'retard',
  'idiot',
  'stupid',
  'scam',
  'spam',
  'hate you',
  'die '
];

export async function moderateChatMessage(text) {
  const normalized = ` ${text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ')} `;
  for (const term of BLOCKED_TERMS) {
    const pattern = term.includes(' ')
      ? term
      : ` ${term} `;
    if (normalized.includes(pattern) || text.toLowerCase().includes(term) && term.length >= 4) {
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation: abusive or inappropriate language detected.'
      };
    }
  }

  // Optional LLM moderation if key is configured
  const llmResult = await callLLM(
    'You are a strict cricket chat moderator. Reply ONLY with JSON {"allowed": boolean, "reason": string}. Block hate speech, slurs, harassment, threats, profanity, or spam.',
    `Message: "${text.slice(0, 300)}"`,
    1500
  );
  if (llmResult) {
    try {
      const parsed = JSON.parse(extractJson(llmResult));
      if (typeof parsed.allowed === 'boolean' && !parsed.allowed) {
        return {
          allowed: false,
          reason: parsed.reason || 'Message blocked by AI moderation.'
        };
      }
    } catch {
      // Ignore malformed LLM moderation response; deterministic filter already ran
    }
  }

  return { allowed: true };
}

export async function generateBallCommentary(ball, match) {
  const deterministic = buildDeterministicCommentary(ball, match);

  const prompt = `Write ONE crisp, exciting TV-style cricket commentary line (max 22 words) using ONLY these exact ball facts. Do not invent any player names, speeds, or numbers not present:
${JSON.stringify({
  over: `${ball.over_num}.${ball.ball_in_over}`,
  bowler: ball.bowler,
  batsman: ball.batsman,
  runs_batter: ball.runs_batter,
  extras_type: ball.extras_type,
  extras_runs: ball.extras_runs,
  total_runs: ball.total_runs,
  is_wicket: Boolean(ball.is_wicket),
  wicket_type: ball.wicket_type
})}`;

  const llmText = await callLLM(
    'You are a concise cricket commentator. Output exactly one sentence grounded strictly in the provided JSON.',
    prompt,
    1800
  );

  return llmText ? llmText.replace(/\s+/g, ' ').trim() : deterministic;
}

function buildDeterministicCommentary(ball, match) {
  const overLabel = `${ball.over_num - 1}.${ball.ball_in_over}`;
  if (ball.is_wicket) {
    return `OUT! ${ball.bowler} strikes — ${ball.dismissed_batsman || ball.batsman} is ${ball.wicket_type || 'dismissed'} on ${overLabel}!`;
  }
  if (ball.extras_type === 'wide') {
    return `Wide ball from ${ball.bowler}, ${ball.extras_runs} extra run${ball.extras_runs > 1 ? 's' : ''} added to ${match.battingTeam || 'the total'}.`;
  }
  if (ball.extras_type === 'noball') {
    return `No-ball by ${ball.bowler}! ${ball.batsman} picks up ${ball.runs_batter} off the bat (${ball.total_runs} total).`;
  }
  if (ball.runs_batter === 6) {
    return `MAXIMUM! ${ball.batsman} launches ${ball.bowler} over the ropes for SIX!`;
  }
  if (ball.runs_batter === 4) {
    return `FOUR! ${ball.batsman} threads the gap off ${ball.bowler} to the boundary.`;
  }
  if (ball.runs_batter === 0) {
    return `Dot ball — ${ball.bowler} keeps ${ball.batsman} quiet on ${overLabel}.`;
  }
  return `${ball.batsman} works ${ball.bowler} for ${ball.runs_batter} run${ball.runs_batter > 1 ? 's' : ''}.`;
}

export async function generateInningsSummary(inningsData, match, inningsNum) {
  const topBatter = [...inningsData.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowler = [...inningsData.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];

  const fallback = [
    `${inningsData.team} posted ${inningsData.runs}/${inningsData.wickets} in ${inningsData.overs} overs (RR ${inningsData.runRate}).`,
    topBatter
      ? `Top scorer: ${topBatter.name} with ${topBatter.runs} off ${topBatter.balls} balls (SR ${topBatter.strikeRate}).`
      : `No batters faced a delivery in innings ${inningsNum}.`,
    topBowler
      ? `Pick of the bowlers: ${topBowler.name} with ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
      : `No bowling figures recorded yet.`
  ];

  const llmText = await callLLM(
    'You summarize a cricket innings into exactly 3 short bullet highlights as a JSON array of 3 strings. Use ONLY numbers from the provided JSON.',
    JSON.stringify({
      match: match.title,
      innings: inningsNum,
      team: inningsData.team,
      runs: inningsData.runs,
      wickets: inningsData.wickets,
      overs: inningsData.overs,
      runRate: inningsData.runRate,
      topBatter,
      topBowler
    }),
    2500
  );

  if (llmText) {
    try {
      const arr = JSON.parse(extractJson(llmText));
      if (Array.isArray(arr) && arr.length === 3 && arr.every((s) => typeof s === 'string')) {
        return arr;
      }
    } catch {
      // Fallback
    }
  }
  return fallback;
}

export async function answerMatchQuestion(question, summary) {
  const q = (question || '').trim();
  if (!q) {
    return {
      answer: 'Please ask a question about the current match.',
      grounded: true
    };
  }

  const allBatters = [...summary.innings1.batters, ...summary.innings2.batters];
  const allBowlers = [...summary.innings1.bowlers, ...summary.innings2.bowlers];
  const topScorer = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topBowler = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;

  const facts = {
    match: summary.title,
    status: summary.status,
    currentInnings: summary.currentInnings,
    battingTeam: summary.battingTeam,
    bowlingTeam: summary.bowlingTeam,
    currentScore: summary.score,
    targetRuns: summary.targetRuns,
    innings1: {
      team: summary.innings1.team,
      runs: summary.innings1.runs,
      wickets: summary.innings1.wickets,
      overs: summary.innings1.overs,
      runRate: summary.innings1.runRate,
      batters: summary.innings1.batters,
      bowlers: summary.innings1.bowlers
    },
    innings2: {
      team: summary.innings2.team,
      runs: summary.innings2.runs,
      wickets: summary.innings2.wickets,
      overs: summary.innings2.overs,
      runRate: summary.innings2.runRate,
      batters: summary.innings2.batters,
      bowlers: summary.innings2.bowlers
    },
    topScorer,
    topBowler,
    lastBall: summary.recentBalls[0] || null
  };

  // Try LLM with strict anti-hallucination system prompt
  const llmAnswer = await callLLM(
    `You are Krikbuzz AI, a strictly data-grounded cricket analyst.
RULES:
1. Answer ONLY using the numbers and facts in the PROVIDED_MATCH_DATA JSON below.
2. NEVER invent, guess, estimate, or extrapolate any number, player, weather, venue, pitch condition, age, or future prediction.
3. If the question asks about anything not present in PROVIDED_MATCH_DATA (e.g. weather, stadium, pitch, player salary/age, who will win, next ball outcome), respond: "I cannot answer that from the stored match data — I only have live ball-by-ball statistics for this match."
4. Keep answers concise (1-3 sentences).`,
    `PROVIDED_MATCH_DATA:\n${JSON.stringify(facts)}\n\nQUESTION: ${q}`,
    3000
  );

  if (llmAnswer) {
    return { answer: llmAnswer.trim(), grounded: true };
  }

  return {
    answer: deterministicAnswer(q, facts),
    grounded: true
  };
}

function deterministicAnswer(question, facts) {
  const ql = question.toLowerCase();

  // Explicitly refuse out-of-scope / unrecorded questions
  const outOfScopeKeywords = [
    'weather', 'rain', 'pitch', 'stadium', 'venue', 'umpire', 'captain',
    'age', 'salary', 'wife', 'birthday', 'who will win', 'predict the winner',
    'forecast', 'toss', 'crowd', 'ticket', 'ranking', 'world cup'
  ];
  if (outOfScopeKeywords.some((kw) => ql.includes(kw))) {
    return 'I cannot answer that from the stored match data — I only have recorded ball-by-ball statistics for this match.';
  }

  if (ql.includes('top scorer') || ql.includes('highest scorer') || ql.includes('most runs') || ql.includes('leading run')) {
    if (!facts.topScorer) return 'No batting data has been recorded yet in this match.';
    const b = facts.topScorer;
    return `The top scorer is ${b.name} with ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}).`;
  }

  if (ql.includes('top bowler') || ql.includes('most wickets') || ql.includes('best bowler') || ql.includes('leading wicket')) {
    if (!facts.topBowler) return 'No bowling data has been recorded yet in this match.';
    const bw = facts.topBowler;
    return `The leading bowler is ${bw.name} with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runs} runs in ${bw.overs} overs (economy ${bw.economy}).`;
  }

  if (ql.includes('run rate') || ql.includes('rr')) {
    return `${facts.battingTeam} currently has a run rate of ${facts.currentScore.runRate} (${facts.currentScore.runs}/${facts.currentScore.wickets} in ${facts.currentScore.overs} overs).`;
  }

  if (ql.includes('target') || ql.includes('need to win') || ql.includes('chase')) {
    if (!facts.targetRuns) {
      return `No target has been set yet — ${facts.innings1.team} is still batting in the 1st innings (${facts.innings1.runs}/${facts.innings1.wickets}).`;
    }
    const needed = Math.max(0, facts.targetRuns - facts.innings2.runs);
    return `${facts.innings2.team} is chasing a target of ${facts.targetRuns} and currently needs ${needed} more run${needed === 1 ? '' : 's'} (${facts.innings2.runs}/${facts.innings2.wickets} in ${facts.innings2.overs} overs).`;
  }

  if (ql.includes('last ball') || ql.includes('latest ball') || ql.includes('previous ball')) {
    if (!facts.lastBall) return 'No balls have been bowled yet in this match.';
    const lb = facts.lastBall;
    return `Last ball (${lb.over_num - 1}.${lb.ball_in_over}): ${lb.commentary || `${lb.bowler} to ${lb.batsman}, ${lb.total_runs} run(s).`}`;
  }

  if (ql.includes('score') || ql.includes('wickets') || ql.includes('overs') || ql.includes('status')) {
    const s = facts.currentScore;
    const targetNote = facts.targetRuns ? ` Chasing target ${facts.targetRuns}.` : '';
    return `${facts.battingTeam} is ${s.runs}/${s.wickets} in ${s.overs} overs (RR ${s.runRate}) in innings ${facts.currentInnings}.${targetNote}`;
  }

  // Check if user asks about a specific player in our stored data
  const allBatters = [...facts.innings1.batters, ...facts.innings2.batters];
  const matchedBatter = allBatters.find((b) => ql.includes(b.name.toLowerCase()));
  if (matchedBatter) {
    return `${matchedBatter.name} has scored ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${matchedBatter.strikeRate})${matchedBatter.out ? ` — ${matchedBatter.dismissal}` : ' (not out)'}.`;
  }

  const allBowlers = [...facts.innings1.bowlers, ...facts.innings2.bowlers];
  const matchedBowler = allBowlers.find((bw) => ql.includes(bw.name.toLowerCase()));
  if (matchedBowler) {
    return `${matchedBowler.name} has bowled ${matchedBowler.overs} overs, taking ${matchedBowler.wickets} wicket${matchedBowler.wickets === 1 ? '' : 's'} for ${matchedBowler.runs} runs (economy ${matchedBowler.economy}).`;
  }

  return 'I cannot answer that from the stored match data — try asking about the current score, run rate, top scorer, leading bowler, target, or a player in the match.';
}

function extractJson(text) {
  const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  return match ? match[0] : text;
}

async function callLLM(systemPrompt, userPrompt, timeoutMs = 2500) {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;

  if (!geminiKey && !groqKey && !openRouterKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (geminiKey) {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 220 }
          })
        }
      );
      if (resp.ok) {
        const data = await resp.json();
        return data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
      }
    }

    if (groqKey || openRouterKey) {
      const url = groqKey
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
      const key = groqKey || openRouterKey;
      const model = groqKey ? 'llama-3.1-8b-instant' : 'google/gemini-2.0-flash-001';

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 220,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        return data?.choices?.[0]?.message?.content || null;
      }
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  return null;
}
