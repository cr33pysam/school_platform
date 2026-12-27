import { Router } from 'express';
import db from '../db.js';
import { hashSecret, verifySecret, createSession } from '../auth.js';

const router = Router();

// In-memory rate limit: max N POST per IP per 10 min
const limits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_POSTS = Number(process.env.JOIN_RATE_LIMIT) || 20;

function overLimit(req) {
  const ip = req.ip;
  const now = Date.now();
  let entry = limits.get(ip);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + WINDOW_MS };
    limits.set(ip, entry);
  }
  entry.count += 1;
  return entry.count > MAX_POSTS;
}

function classByCode(code) {
  return db.prepare('SELECT * FROM classes WHERE join_code = ?').get(String(code));
}

router.get('/join/:code', (req, res) => {
  const cls = classByCode(req.params.code);
  if (!cls) return res.status(404).json({ error: 'Класс не найден' });
  const members = db
    .prepare(
      'SELECT id, display_name AS name, (user_id IS NOT NULL) AS taken FROM members WHERE class_id = ? ORDER BY id',
    )
    .all(cls.id);
  res.json({ classId: cls.id, title: cls.title, locked: Boolean(cls.locked), members });
});

router.post('/join/:code/claim', (req, res) => {
  if (overLimit(req)) return res.status(429).json({ error: 'Слишком много попыток, подожди' });
  const cls = classByCode(req.params.code);
  if (!cls) return res.status(404).json({ error: 'Класс не найден' });
  const memberId = Number(req.body && req.body.memberId);
  const pin = String(req.body && req.body.pin || '');
  if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: 'PIN — 4 цифры' });
  if (!Number.isInteger(memberId) || memberId <= 0) return res.status(400).json({ error: 'Неверный запрос' });
  const member = db.prepare('SELECT * FROM members WHERE id = ? AND class_id = ?').get(memberId, cls.id);
  if (!member || member.user_id !== null) return res.status(400).json({ error: 'Имя уже занято' });
  if (cls.locked) return res.status(400).json({ error: 'Вход закрыт' });
  const r = db.prepare("INSERT INTO users (role, pin_hash, created_at) VALUES ('student', ?, ?)").run(
    hashSecret(pin),
    new Date().toISOString(),
  );
  const userId = Number(r.lastInsertRowid);
  db.prepare('UPDATE members SET user_id = ? WHERE id = ?').run(userId, member.id);
  createSession(userId, res);
  res.json({ ok: true, classId: cls.id, memberId: member.id });
});

router.post('/join/:code/login', (req, res) => {
  if (overLimit(req)) return res.status(429).json({ error: 'Слишком много попыток, подожди' });
  const cls = classByCode(req.params.code);
  if (!cls) return res.status(404).json({ error: 'Класс не найден' });
  const memberId = Number(req.body && req.body.memberId);
  const pin = String(req.body && req.body.pin || '');
  if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: 'PIN — 4 цифры' });
  if (!Number.isInteger(memberId) || memberId <= 0) return res.status(400).json({ error: 'Неверный запрос' });
  const row = db
    .prepare(
      'SELECT m.id, m.user_id, u.pin_hash FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.class_id = ?',
    )
    .get(memberId, cls.id);
  if (!row || !verifySecret(pin, row.pin_hash)) return res.status(401).json({ error: 'Неверный PIN' });
  createSession(row.user_id, res);
  res.json({ ok: true, classId: cls.id, memberId: row.id });
});

export default router;
