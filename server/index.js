import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './db.js';
import db from './db.js';
import { ensureTeacher, getUser } from './auth.js';
import { subscribe } from './sse.js';
import authRoutes from './routes/auth.js';
import classesRoutes from './routes/classes.js';
import joinRoutes from './routes/join.js';
import activitiesRoutes from './routes/activities.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json());
app.use(cookieParser());

ensureTeacher();

app.get('/api/ping', (req, res) => {
  res.json({ ok: true });
});

app.use('/api', authRoutes);
// join routes are public; mount before classes so its requireTeacher guard
// (registered via router.use) does not intercept /api/join/* requests.
// activities routes the same: /activities/* and /classes/:id/activities must
// be handled before the classes router's requireTeacher guard runs
app.use('/api', joinRoutes);
app.use('/api', activitiesRoutes);
app.use('/api', classesRoutes);

app.get('/api/class/:id/stream', (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Нужен вход' });
  const classId = Number(req.params.id);
  let allowed = false;
  if (user.role === 'teacher') {
    allowed = !!db.prepare('SELECT id FROM classes WHERE id = ? AND owner_id = ?').get(classId, user.id);
  } else if (user.role === 'student') {
    allowed = !!db.prepare('SELECT id FROM members WHERE class_id = ? AND user_id = ? AND active = 1').get(classId, user.id);
  }
  if (!allowed) return res.status(403).json({ error: 'Нет доступа' });
  subscribe(classId, req, res);
});

app.use(express.static(path.join(__dirname, '..', 'client', 'dist')));

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'client', 'dist', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
