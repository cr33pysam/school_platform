import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
const db = new Database(process.env.DB_PATH || 'data.db');
db.pragma('journal_mode = WAL');
db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
export default db;
