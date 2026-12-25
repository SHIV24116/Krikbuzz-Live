import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createAppServer } from '../server/index.js';

let appInstance;
let baseUrl;
let wsBaseUrl;
let fanToken;
let adminToken;

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function connectWs(path) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}${path}`);
    const messages = [];
    ws.on('message', (raw) => {
      try {
        messages.push({ recvAt: Date.now(), data: JSON.parse(raw.toString()) });
      } catch {
        // ignore
      }
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

describe('Krikbuzz Live Contract & Realtime Suite', () => {
  before(async () => {
    appInstance = createAppServer({ dbPath: ':memory:', startSimulator: false });
    await new Promise((resolve) => {
      appInstance.server.listen(0, '127.0.0.1', resolve);
    });
    const addr = appInstance.server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await appInstance.close();
  });

  it('GET /api/health returns { status: "ok" }', async () => {
    const { status, data } = await api('/api/health');
    assert.equal(status, 200);
    assert.equal(data.status, 'ok');
  });

  it('M1: signup enforces fan role & login works for fan and admin', async () => {
    const signup = await api('/api/auth/signup', {
      method: 'POST',
      body: { email: 'testfan@example.com', password: 'password123', name: 'Test Fan', role: 'admin' }
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.data.user.role, 'fan');
    assert.ok(signup.data.token);
    fanToken = signup.data.token;

    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@krikbuzz.live', password: 'admin123' }
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;
  });

  it('M1/M2: simulate is admin-only and increments seq & scorecard', async () => {
    const unauth = await api('/api/matches/demo/simulate', { method: 'POST' });
    assert.equal(unauth.status, 401);

    const forbidden = await api('/api/matches/demo/simulate', { method: 'POST', token: fanToken });
    assert.equal(forbidden.status, 403);

    const sim1 = await api('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs_batter: 4 }
    });
    assert.equal(sim1.status, 201);
    assert.equal(sim1.data.ball.seq, 1);
    assert.equal(sim1.data.scorecard.score.runs, 4);
    assert.equal(sim1.data.scorecard.score.overs, '0.1');

    const sim2 = await api('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs_batter: 6 }
    });
    assert.equal(sim2.status, 201);
    assert.equal(sim2.data.ball.seq, 2);
    assert.equal(sim2.data.scorecard.score.runs, 10);
    assert.equal(sim2.data.scorecard.score.overs, '0.2');

    const ballsRes = await api('/api/matches/demo/balls?since=1');
    assert.equal(ballsRes.status, 200);
    assert.equal(ballsRes.data.balls.length, 1);
    assert.equal(ballsRes.data.balls[0].seq, 2);
  });

  it('M3: WS reconnect replay sends missed balls in order before live ones', async () => {
    const client = await connectWs('/ws?matchId=demo&since=0');
    await new Promise((r) => setTimeout(r, 100));

    const replayBalls = client.messages.filter((m) => m.data.type === 'ball');
    assert.equal(replayBalls.length, 2);
    assert.deepEqual(
      replayBalls.map((m) => m.data.seq),
      [1, 2]
    );

    await api('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs_batter: 1 }
    });
    await new Promise((r) => setTimeout(r, 100));

    const allBalls = client.messages.filter((m) => m.data.type === 'ball');
    assert.equal(allBalls.length, 3);
    assert.equal(allBalls[2].data.seq, 3);
    client.ws.close();
  });

  it('M3: 50 concurrent WS clients receive every ball within 1 second', async () => {
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectWs('/ws?matchId=demo&since=3'))
    );

    const start = Date.now();
    await api('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs_batter: 2 }
    });

    await new Promise((r) => setTimeout(r, 250));

    for (const c of clients) {
      const ballMsgs = c.messages.filter((m) => m.data.type === 'ball' && m.data.seq === 4);
      assert.equal(ballMsgs.length, 1, 'Each client must receive seq 4 exactly once');
      assert.ok(ballMsgs[0].recvAt - start < 1000, 'Ball delivery must be under 1s');
      c.ws.close();
    }
  });

  it('M4: predictions lock on started overs, prevent duplicates, and score accurately', async () => {
    // Over 1 already started (4 balls bowled) -> locked
    const locked = await api('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' }
    });
    assert.equal(locked.status, 409);

    // Over 2 not started -> allowed
    const ok = await api('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '6-10' }
    });
    assert.equal(ok.status, 201);

    // Duplicate prediction for Over 2 -> 409
    const dup = await api('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '11+' }
    });
    assert.equal(dup.status, 409);

    // Finish Over 1 (2 more balls) and bowl Over 2 (6 balls of 1 run each = 6 runs -> '6-10')
    for (let i = 0; i < 2; i++) {
      await api('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs_batter: 0 }
      });
    }
    for (let i = 0; i < 6; i++) {
      await api('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs_batter: 1 }
      });
    }

    const lb = await api('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard[0].points, 10);
  });

  it('M5: chat enforces AI moderation (422) and 5/10s rate limit (429)', async () => {
    const abused = await api('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'you are an idiot' }
    });
    assert.equal(abused.status, 422);

    for (let i = 0; i < 5; i++) {
      const ok = await api('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Great shot #${i}` }
      });
      assert.equal(ok.status, 201);
    }

    const limited = await api('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'One too many' }
    });
    assert.equal(limited.status, 429);
  });

  it('M6: Ask the match answers from stored data and refuses unrecorded questions', async () => {
    const topScorer = await api('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' }
    });
    assert.equal(topScorer.status, 200);
    assert.ok(topScorer.data.answer.includes('runs'));

    const weather = await api('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather at the stadium?' }
    });
    assert.equal(weather.status, 200);
    assert.ok(weather.data.answer.toLowerCase().includes('cannot answer'));
  });
});
