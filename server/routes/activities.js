import { Router } from 'express';
import db from '../db.js';
import { getUser, requireTeacher, requireStudent } from '../auth.js';
import { send } from '../sse.js';

const router = Router();

function ownClass(id, userId) {
  return db.prepare('SELECT * FROM classes WHERE id = ? AND owner_id = ?').get(id, userId);
}

function classAccess(classId, user) {
  if (user.role === 'teacher') return ownClass(classId, user.id);
  if (user.role !== 'student') return null;
  return db
    .prepare(
      'SELECT c.* FROM classes c JOIN members m ON m.class_id = c.id WHERE c.id = ? AND m.user_id = ? AND m.active = 1',
    )
    .get(classId, user.id);
}

// Access helper: load activity + class, check teacher owner or student member
function loadAccess(activityId, user) {
  const activity = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!activity) return { code: 404, error: 'Активность не найдена' };
  const cls = classAccess(activity.class_id, user);
  if (!cls) return { code: 403, error: 'Нет доступа' };
  let myMemberId = null;
  let joinedByMe = false;
  if (user.role === 'student') {
    myMemberId = db
      .prepare('SELECT id FROM members WHERE class_id = ? AND user_id = ? AND active = 1')
      .get(cls.id, user.id).id;
    joinedByMe = !!db.prepare('SELECT 1 FROM entries WHERE activity_id = ? AND user_id = ?').get(activity.id, user.id);
  }
  const entriesCount = db.prepare('SELECT COUNT(*) AS n FROM entries WHERE activity_id = ?').get(activity.id).n;
  return { activity, cls, myMemberId, joinedByMe, entriesCount };
}

router.post('/classes/:id/activities', requireTeacher, (req, res) => {
  const cls = ownClass(Number(req.params.id), req.user.id);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const module_type = String((req.body && req.body.module_type) || '').trim();
  const title = String((req.body && req.body.title) || '').trim();
  if (!module_type) return res.status(400).json({ error: 'Укажи модуль' });
  if (!title) return res.status(400).json({ error: 'Укажи название' });
  const config = req.body && req.body.config;
  const r = db
    .prepare(
      "INSERT INTO activities (class_id, module_type, module_version, title, status, config_json, created_at) VALUES (?, ?, 1, ?, 'draft', ?, ?)",
    )
    .run(cls.id, module_type, title, JSON.stringify(config || {}), new Date().toISOString());
  const row = db.prepare('SELECT * FROM activities WHERE id = ?').get(r.lastInsertRowid);
  send(cls.id, 'activity:created', { id: row.id });
  res.json(row);
});

router.get('/classes/:id/activities', (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Нужен вход' });
  const cls = classAccess(Number(req.params.id), user);
  if (!cls) return res.status(403).json({ error: 'Нет доступа' });
  const activities = db
    .prepare(
      'SELECT a.*, (SELECT COUNT(*) FROM entries e WHERE e.activity_id = a.id) AS entriesCount FROM activities a WHERE a.class_id = ? ORDER BY a.id DESC',
    )
    .all(cls.id);
  res.json({ class: { id: cls.id, title: cls.title, join_code: cls.join_code }, activities });
});

router.get('/activities/:id', (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Нужен вход' });
  const r = loadAccess(Number(req.params.id), user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  res.json({ activity: r.activity, entriesCount: r.entriesCount, myMemberId: r.myMemberId, joinedByMe: r.joinedByMe });
});

router.post('/activities/:id/open', requireTeacher, (req, res) => {
  const r = loadAccess(Number(req.params.id), req.user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  db.prepare("UPDATE activities SET status = 'open' WHERE id = ?").run(r.activity.id);
  send(r.cls.id, 'activity:updated', { id: r.activity.id });
  res.json({ ok: true });
});

router.post('/activities/:id/join', requireStudent, (req, res) => {
  const r = loadAccess(Number(req.params.id), req.user);
  if (r.error) return res.status(r.code).json({ error: r.error });
  if (r.activity.status !== 'open') return res.status(400).json({ error: 'Набор не открыт' });
  db.prepare('INSERT OR IGNORE INTO entries (activity_id, user_id, joined_at) VALUES (?, ?, ?)').run(
    r.activity.id,
    req.user.id,
    new Date().toISOString(),
  );
  const count = db.prepare('SELECT COUNT(*) AS n FROM entries WHERE activity_id = ?').get(r.activity.id).n;
  send(r.cls.id, 'entries:count', { activityId: r.activity.id, count });
  res.json({ ok: true });
});

export default router;
