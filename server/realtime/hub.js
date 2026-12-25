import { WebSocketServer, WebSocket } from 'ws';

export function attachWebSocketHub(server, db, pubsub) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const replayQuery = db.prepare(
    'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
  );

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = Number(url.searchParams.get('since') || 0);
    const since = Number.isFinite(sinceParam) && sinceParam >= 0 ? sinceParam : 0;

    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    // Buffer live events while replaying missed balls from SQLite
    let replaying = true;
    let lastSentSeq = since;
    const buffer = [];

    const sendJson = (payload) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const unsubscribe = pubsub.subscribe(matchId, (event) => {
      if (replaying) {
        buffer.push(event);
        return;
      }
      if (event.type === 'ball' && event.seq <= lastSentSeq) {
        return;
      }
      if (event.type === 'ball') {
        lastSentSeq = event.seq;
      }
      sendJson(event);
    });

    try {
      // Replay missed balls in strict seq order
      const missedBalls = replayQuery.all(matchId, since);
      for (const ball of missedBalls) {
        sendJson({
          type: 'ball',
          seq: ball.seq,
          ball,
          replay: true
        });
        if (ball.seq > lastSentSeq) {
          lastSentSeq = ball.seq;
        }
      }

      // Drain buffered live events without duplicates
      for (const event of buffer) {
        if (event.type === 'ball') {
          if (event.seq <= lastSentSeq) continue;
          lastSentSeq = event.seq;
        }
        sendJson(event);
      }
      buffer.length = 0;
      replaying = false;
    } catch (err) {
      replaying = false;
      sendJson({ type: 'error', error: 'Replay failed' });
      console.error('WS replay error:', err);
    }

    ws.on('close', () => {
      unsubscribe();
    });

    ws.on('error', () => {
      unsubscribe();
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  return wss;
}
