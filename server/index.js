import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './db.js';
import { ensureTeacher } from './auth.js';
import authRoutes from './routes/auth.js';
import classesRoutes from './routes/classes.js';
import joinRoutes from './routes/join.js';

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
// (registered via router.use) does not intercept /api/join/* requests
app.use('/api', joinRoutes);
app.use('/api', classesRoutes);

app.use(express.static(path.join(__dirname, '..', 'client', 'dist')));

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'client', 'dist', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
