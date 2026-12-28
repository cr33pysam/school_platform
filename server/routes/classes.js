import { Router } from 'express';
import { randomInt } from 'node:crypto';
import db from '../db.js';
import { requireTeacher } from '../auth.js';

const router = Router();
router.use(requireTeacher);

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomJoinCode() {
  let code = '';
  for (let i = 0; i < 8; i++) code += CODE_CHARS[randomInt(0, CODE_CHARS.length)];
  return code;
}

function ownClass(id, userId) {
  return db.prepare('SELECT * FROM classes WHERE id = ? AND owner_id = ?').get(id, userId);
}

router.get('/classes', (req, res) => {
  const rows = db.prepare('SELECT * FROM classes WHERE owner_id = ? ORDER BY id').all(req.user.id);
  res.json(rows);
});

router.post('/classes', (req, res) => {
  const title = String((req.body && req.body.title) || '').trim();
  if (!title) return res.status(400).json({ error: 'Укажи название' });
  const join_code = randomJoinCode();
  const r = db.prepare('INSERT INTO classes (owner_id, title, join_code, locked) VALUES (?, ?, ?, 0)').run(
    req.user.id,
    title,
    join_code,
  );
  res.json(db.prepare('SELECT * FROM classes WHERE id = ?').get(r.lastInsertRowid));
});

router.patch('/classes/:id', (req, res) => {
  const cls = ownClass(Number(req.params.id), req.user.id);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const sets = [];
  const vals = [];
  if (req.body && typeof req.body.title === 'string') {
    sets.push('title = ?');
    vals.push(req.body.title);
  }
  if (req.body && typeof req.body.locked === 'number') {
    sets.push('locked = ?');
    vals.push(req.body.locked ? 1 : 0);
  }
  if (sets.length) {
    vals.push(cls.id);
    db.prepare(`UPDATE classes SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }
  res.json(db.prepare('SELECT * FROM classes WHERE id = ?').get(cls.id));
});

router.delete('/classes/:id', (req, res) => {
  const cls = ownClass(Number(req.params.id), req.user.id);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const del = db.transaction((id) => {
    const ids = db.prepare('SELECT id FROM activities WHERE class_id = ?').all(id).map((a) => a.id);
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      db.prepare(`DELETE FROM entries WHERE activity_id IN (${ph})`).run(...ids);
    }
    db.prepare('DELETE FROM activities WHERE class_id = ?').run(id);
    db.prepare('DELETE FROM members WHERE class_id = ?').run(id);
    db.prepare('DELETE FROM classes WHERE id = ?').run(id);
  });
  del(cls.id);
  res.json({ ok: true });
});

router.get('/classes/:id/members', (req, res) => {
  const cls = ownClass(Number(req.params.id), req.user.id);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const rows = db
    .prepare('SELECT id, display_name, user_id, level FROM members WHERE class_id = ? ORDER BY id')
    .all(cls.id);
  res.json(rows);
});

router.post('/classes/:id/members', (req, res) => {
  const cls = ownClass(Number(req.params.id), req.user.id);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const names = String((req.body && req.body.names) || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (names.some((n) => n.length > 100)) return res.status(400).json({ error: 'Имя слишком длинное' });
  const existing = new Set(
    db.prepare('SELECT display_name FROM members WHERE class_id = ?').all(cls.id).map((r) => r.display_name),
  );
  const toAdd = names.filter((n) => !existing.has(n));
  if (toAdd.length) {
    const ins = db.prepare('INSERT INTO members (class_id, display_name, user_id, level) VALUES (?, ?, NULL, 2)');
    const txn = db.transaction((rows) => {
      for (const n of rows) ins.run(cls.id, n);
    });
    txn(toAdd);
  }
  res.json({ added: toAdd.length });
});

router.patch('/members/:id', (req, res) => {
  const member = db
    .prepare('SELECT m.id FROM members m JOIN classes c ON c.id = m.class_id WHERE m.id = ? AND c.owner_id = ?')
    .get(Number(req.params.id), req.user.id);
  if (!member) return res.status(403).json({ error: 'Нет доступа' });
  const level = Number(req.body && req.body.level);
  if (![1, 2, 3].includes(level)) return res.status(400).json({ error: 'Уровень должен быть 1, 2 или 3' });
  db.prepare('UPDATE members SET level = ? WHERE id = ?').run(level, member.id);
  res.json(db.prepare('SELECT id, display_name, user_id, level FROM members WHERE id = ?').get(member.id));
});

router.delete('/members/:id', (req, res) => {
  const member = db
    .prepare('SELECT m.id FROM members m JOIN classes c ON c.id = m.class_id WHERE m.id = ? AND c.owner_id = ?')
    .get(Number(req.params.id), req.user.id);
  if (!member) return res.status(403).json({ error: 'Нет доступа' });
  db.prepare('DELETE FROM members WHERE id = ?').run(member.id);
  res.json({ ok: true });
});

export default router;
