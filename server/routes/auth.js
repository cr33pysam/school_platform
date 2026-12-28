import { Router } from 'express';
import db from '../db.js';
import { verifySecret, createSession, getUser } from '../auth.js';

const router = Router();

router.post('/login', (req, res) => {
  const password = req.body && req.body.password;
  if (!password) return res.status(400).json({ error: 'Нужен пароль' });
  const teacher = db.prepare("SELECT id, pin_hash FROM users WHERE role = 'teacher' LIMIT 1").get();
  if (!teacher || !verifySecret(password, teacher.pin_hash)) {
    return res.status(401).json({ error: 'Неверный пароль' });
  }
  createSession(teacher.id, res);
  res.json({ ok: true, role: 'teacher' });
});

const logout = (req, res) => {
  const user = getUser(req);
  if (user) db.prepare('DELETE FROM sessions WHERE id = ?').run(user.session_id);
  res.clearCookie('sid');
  res.json({ ok: true });
};
router.post('/logout', logout);
// GET is supported too: logout can be a plain link/navigation, and tests use it
router.get('/logout', logout);

router.get('/me', (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Нужен вход' });
  if (user.role === 'student') {
    const member = db
      .prepare('SELECT id, class_id, display_name FROM members WHERE user_id = ?')
      .get(user.id);
    return res.json({
      role: 'student',
      classId: member ? member.class_id : null,
      memberId: member ? member.id : null,
      name: member ? member.display_name : null,
    });
  }
  res.json({ role: user.role });
});

export default router;
