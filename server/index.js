import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';

import { createDb } from './db.js';
import { createAuthMiddleware } from './auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createMatchesRouter } from './routes/matches.js';
import { MatchPubSub } from './realtime/pubsub.js';
import { attachWebSocketHub } from './realtime/hub.js';
import { MatchSimulator } from './services/simulator.js';
import { LiveDataFeedManager } from './services/liveFeed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createAppServer({ dbPath, startSimulator = true, intervalMs } = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const db = createDb(dbPath);
  const pubsub = new MatchPubSub();
  const auth = createAuthMiddleware(db);
  const liveFeed = new LiveDataFeedManager(db, pubsub);
  const simulator = new MatchSimulator(db, pubsub, intervalMs, liveFeed);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', pubsub: pubsub.mode, dataFeed: liveFeed.getStatus() });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/matches', createMatchesRouter(db, pubsub, simulator, auth, liveFeed));

  // Serve built React PWA client if present
  const clientDist = path.resolve(__dirname, '..', 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = attachWebSocketHub(server, db, pubsub);

  if (startSimulator) {
    liveFeed.start();
    simulator.start();
  }

  async function close() {
    liveFeed.stop();
    simulator.stop();
    wss.close();
    await pubsub.close();
    db.close();
    await new Promise((resolve) => server.close(resolve));
  }

  return { app, server, db, pubsub, simulator, wss, close };
}

// Start server when executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const instance = createAppServer();
  instance.server.listen(port, () => {
    console.log(`Krikbuzz Live server running on http://localhost:${port}`);
  });
}
