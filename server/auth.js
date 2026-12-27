import { scryptSync, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import db from './db.js';

export function hashSecret(secret) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(String(secret), salt, 64).toString('hex');
}

export function verifySecret(secret, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = scryptSync(String(secret), salt, 64);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function ensureTeacher() {
  if (!process.env.TEACHER_PASSWORD && process.env.NODE_ENV === 'production') {
    console.error('TEACHER_PASSWORD missing');
    process.exit(1);
  }
  const existing = db.prepare("SELECT id FROM users WHERE role = 'teacher' LIMIT 1").get();
  if (existing) return existing.id;
  const res = db.prepare('INSERT INTO users (role, pin_hash, created_at) VALUES (?, ?, ?)').run(
    'teacher',
    hashSecret(process.env.TEACHER_PASSWORD || 'admin'),
    new Date().toISOString(),
  );
  return res.lastInsertRowid;
}

export function createSession(userId, res) {
  const id = randomUUID();
  const sessionMs = (Number(process.env.SESSION_DAYS) || 30) * 86400000;
  const expiresAt = new Date(Date.now() + sessionMs).toISOString();
  db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(id, userId, expiresAt);
  res.cookie('sid', id, { httpOnly: true, sameSite: 'lax', maxAge: sessionMs });
  return id;
}

export function getUser(req) {
  const sid = req.cookies && req.cookies.sid;
  console.log('getUser: sid from cookies =', sid);
  if (!sid) return null;
  const row = db.prepare(`
    SELECT s.id AS session_id, s.expires_at, u.id, u.role, u.pin_hash, u.created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.id = ?
  `).get(sid);
  console.log('getUser: row found =', row ? 'yes' : 'no');
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    console.log('getUser: session expired, deleting');
    db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    return null;
  }
  return row;
}

export function requireTeacher(req, res, next) {
  const user = getUser(req);
  if (!user || user.role !== 'teacher') return res.status(401).json({ error: 'Нужен вход' });
  req.user = user;
  next();
}

export function requireStudent(req, res, next) {
  const user = getUser(req);
  if (!user || user.role !== 'student') return res.status(401).json({ error: 'Нужен вход' });
  req.user = user;
  next();
}
