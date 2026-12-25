import express from 'express';
import { hashPassword, verifyPassword } from '../db.js';
import { signToken } from '../auth.js';

export function createAuthRouter(db) {
  const router = express.Router();

  const findByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
  const insertUser = db.prepare(`
    INSERT INTO users (email, name, password_hash, role)
    VALUES (?, ?, ?, 'fan')
  `);
  const findById = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?');

  router.post('/signup', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (!name) {
      return res.status(400).json({ error: 'Name is required' });
    }

    const existing = findByEmail.get(email);
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    // Server always enforces 'fan' role on public signup regardless of request body
    const result = insertUser.run(email, name, hashPassword(password));
    const user = findById.get(result.lastInsertRowid);
    const token = signToken(user);

    return res.status(201).json({ token, user });
  });

  router.post('/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const userRow = findByEmail.get(email);
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      created_at: userRow.created_at
    };
    const token = signToken(user);
    return res.json({ token, user });
  });

  return router;
}
