import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function createDb(dbPath = process.env.DB_PATH || './data/krikbuzz.db') {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS series (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      season TEXT NOT NULL,
      format TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      overs_limit INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'live',
      current_cycle INTEGER NOT NULL DEFAULT 1,
      current_innings INTEGER NOT NULL DEFAULT 1,
      target_runs INTEGER,
      series_id TEXT,
      format TEXT NOT NULL DEFAULT 'T20',
      venue TEXT NOT NULL DEFAULT 'Wankhede Stadium, Mumbai',
      scheduled_at TEXT,
      result_text TEXT,
      team_a_score TEXT,
      team_b_score TEXT,
      potm TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL DEFAULT 1,
      batsman TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_batter INTEGER NOT NULL DEFAULT 0,
      extras_type TEXT,
      extras_runs INTEGER NOT NULL DEFAULT 0,
      total_runs INTEGER NOT NULL DEFAULT 0,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_batsman TEXT,
      commentary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      points_awarded INTEGER NOT NULL DEFAULT 0,
      scored INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(match_id, cycle, user_id, innings, over_num)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match ON chat_messages(match_id, id DESC);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      highlights_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(match_id, cycle, innings)
    );
  `);

  seedInitialData(db);
  ensureMatchColumns(db);
  seedScheduleAndSeries(db);
  return db;
}

function ensureMatchColumns(db) {
  const cols = db.prepare('PRAGMA table_info(matches)').all().map((c) => c.name);
  const additions = [
    ['series_id', 'TEXT'],
    ['format', "TEXT NOT NULL DEFAULT 'T20'"],
    ['venue', "TEXT NOT NULL DEFAULT 'Wankhede Stadium, Mumbai'"],
    ['scheduled_at', 'TEXT'],
    ['result_text', 'TEXT'],
    ['team_a_score', 'TEXT'],
    ['team_b_score', 'TEXT'],
    ['potm', 'TEXT']
  ];
  for (const [col, def] of additions) {
    if (!cols.includes(col)) {
      db.exec(`ALTER TABLE matches ADD COLUMN ${col} ${def};`);
    }
  }
}

function seedScheduleAndSeries(db) {
  const insertSeries = db.prepare(`
    INSERT OR IGNORE INTO series (id, name, season, format, status, start_date, end_date)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insertSeries.run('ind-aus-t20', 'India vs Australia T20I Series', '2026', 'T20I', 'live', '2026-12-20', '2026-12-30');
  insertSeries.run('bgt-2026', 'Border-Gavaskar Test Trophy', '2026-27', 'TEST', 'upcoming', '2027-01-05', '2027-01-28');
  insertSeries.run('ind-eng-odi', 'India vs England ODI Series', '2026', 'ODI', 'completed', '2026-11-10', '2026-11-22');

  db.prepare(`UPDATE matches SET series_id = 'ind-aus-t20', format = 'T20I', venue = 'M. Chinnaswamy Stadium, Bengaluru' WHERE id = 'demo' AND series_id IS NULL`).run();

  const insertMatch = db.prepare(`
    INSERT OR IGNORE INTO matches (
      id, title, team_a, team_b, overs_limit, status, current_cycle, current_innings,
      series_id, format, venue, scheduled_at, result_text, team_a_score, team_b_score, potm
    ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Upcoming scheduled matches
  insertMatch.run(
    'ind-aus-t20-4',
    'India vs Australia · 4th T20I',
    'IND',
    'AUS',
    20,
    'upcoming',
    'ind-aus-t20',
    'T20I',
    'Narendra Modi Stadium, Ahmedabad',
    '2026-12-27T19:00:00+05:30',
    null,
    null,
    null,
    null
  );
  insertMatch.run(
    'ind-aus-t20-5',
    'India vs Australia · 5th T20I',
    'IND',
    'AUS',
    20,
    'upcoming',
    'ind-aus-t20',
    'T20I',
    'Eden Gardens, Kolkata',
    '2026-12-30T19:00:00+05:30',
    null,
    null,
    null,
    null
  );
  insertMatch.run(
    'bgt-test-1',
    'India vs Australia · 1st Test',
    'IND',
    'AUS',
    90,
    'upcoming',
    'bgt-2026',
    'TEST',
    'MCG, Melbourne',
    '2027-01-05T05:00:00+05:30',
    null,
    null,
    null,
    null
  );

  // Past completed matches with results
  insertMatch.run(
    'ind-aus-t20-2',
    'India vs Australia · 2nd T20I',
    'IND',
    'AUS',
    20,
    'completed',
    'ind-aus-t20',
    'T20I',
    'Rajiv Gandhi Intl Stadium, Hyderabad',
    '2026-12-23T19:00:00+05:30',
    'India won by 6 wickets',
    '187/4 (18.4 ov)',
    '184/7 (20.0 ov)',
    'S. Yadav (74* off 39)'
  );
  insertMatch.run(
    'ind-eng-odi-3',
    'India vs England · 3rd ODI',
    'IND',
    'ENG',
    50,
    'completed',
    'ind-eng-odi',
    'ODI',
    'Wankhede Stadium, Mumbai',
    '2026-11-22T13:30:00+05:30',
    'India won by 42 runs (Series 2-1)',
    '334/6 (50.0 ov)',
    '292/10 (47.3 ov)',
    'V. Kohli (112 off 98)'
  );
  insertMatch.run(
    'ind-eng-odi-2',
    'India vs England · 2nd ODI',
    'IND',
    'ENG',
    50,
    'completed',
    'ind-eng-odi',
    'ODI',
    'MA Chidambaram Stadium, Chennai',
    '2026-11-16T13:30:00+05:30',
    'England won by 3 wickets',
    '268/9 (50.0 ov)',
    '271/7 (48.5 ov)',
    'J. Buttler (88* off 71)'
  );
}

function seedInitialData(db) {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
  const fanEmail = (process.env.DEMO_FAN_EMAIL || 'fan@krikbuzz.live').toLowerCase();
  const fanPassword = process.env.DEMO_FAN_PASSWORD || 'fan123';

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (email, name, password_hash, role)
    VALUES (?, ?, ?, ?)
  `);

  insertUser.run(adminEmail, 'Match Admin', hashPassword(adminPassword), 'admin');
  insertUser.run(fanEmail, 'Cricket Fan', hashPassword(fanPassword), 'fan');

  db.prepare(`
    INSERT OR IGNORE INTO matches (id, title, team_a, team_b, overs_limit, status, current_cycle, current_innings)
    VALUES ('demo', 'India vs Australia · T20 Live', 'IND', 'AUS', 5, 'live', 1, 1)
  `).run();
}
