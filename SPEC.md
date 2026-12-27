# ClassroomKit — SPEC. Read before every task.

## RULES
1. Do ONLY the current task. No extra files, no extra features, no refactoring.
2. Use exact file names from the task. Never rename or move files.
3. Plain JavaScript ESM. No TypeScript.
4. Only allowed packages. Never install another.
5. Copy the style of existing files.
6. UI text in Russian. Code and comments in English.
7. Output only changed files. No explanations.
8. Unclear? Ask one short question. Never invent.

## STACK (fixed)
Node 22, "type":"module".
server: express@4, better-sqlite3, cookie-parser. Hashing: node:crypto scrypt. Tests: node:test.
client: react@18, vite, tailwindcss@3 (tailwind.config.js + postcss).
NO ORM (raw SQL only), NO Zod, NO UI kits, NO socket.io, NO PWA plugins, NO TypeScript.
One process: Express serves /api/* and static client/dist.

## ENV
All config from .env via dotenv (loaded at top of server/index.js as FIRST line: `import 'dotenv/config'`). Never hardcode.

Variables (with defaults):
| Variable | Default |
|---|---|
| `TEACHER_PASSWORD` | required, no default in prod; dev fallback `'admin'` |
| `DB_PATH` | `'data.db'` |
| `PORT` | `3000` |
| `SESSION_DAYS` | `30` |
| `JOIN_RATE_LIMIT` | `20` per IP per 10 min |
| `NODE_ENV` | `'development'` |

Rules:
- `.env` is in `.gitignore`; `.env.example` is committed with placeholder values.
- In code: `process.env.X ?? defaultValue`. Never throw if optional var missing.
- `TEACHER_PASSWORD` must be checked at startup: if missing in production, `exit(1)`.

## FILES
server/index.js  db.js  schema.sql  auth.js  sse.js
server/routes/{auth,classes,activities,join}.js
server/modules/{index,groups,picker,timer,poll}.js
client/src/{main.jsx,App.jsx,api.js}
client/src/pages/  client/src/components/  client/src/modules/{index,picker,groups}.jsx
client/public/{manifest.json,sw.js}

## DB (schema.sql, CREATE TABLE IF NOT EXISTS, run at startup)
users(id PK, role TEXT teacher|student, pin_hash TEXT, created_at TEXT)
classes(id PK, owner_id INT, title TEXT, join_code TEXT UNIQUE, locked INT 0)
members(id PK, class_id INT, display_name TEXT, user_id INT NULL, active INT 1)
activities(id PK, class_id INT, module_type TEXT, module_version INT, title TEXT,
  status TEXT draft|open|running|published|archived, config_json TEXT, seed TEXT,
  result_json TEXT, created_at TEXT, published_at TEXT)
entries(activity_id INT, user_id INT, joined_at TEXT, payload_json TEXT)
sessions(id TEXT PK, user_id INT, expires_at TEXT)
Use db.prepare(...).run/get/all. Never build SQL by string concat of user input.

## MODULE CONTRACT (never change)
Backend module = plain object, pure run(), no DB/HTTP access. Example — copy this style:

export default {
  type: 'picker',
  title: 'Случайный ученик',
  version: 1,
  needsParticipants: true,
  defaultConfig: { excludePicked: true },
  run({ participants, config, seed }) {
    const rnd = mulberry32(hashSeed(seed));
    const pool = participants.map(p => p.id);
    return { pickedId: pool[Math.floor(rnd() * pool.length)] };
  }
};

server/modules/index.js exports { picker, groups, ... } keyed by type.
client/src/modules/index.js exports same keys, each: { Setup, Student, Result } React components.
Setup({config,onChange}) Student({activity,result}) Result({result,members})
Adding a module = 1 backend file + 1 frontend file + 1 line in each index. Never edit core.

## AUTH
Teacher: one account from env TEACHER_PASSWORD, no registration UI.
Student: /join/:code -> pick own name from roster -> set 4-digit PIN -> session cookie.
Cookie: sid=randomUUID, httpOnly, sameSite lax, 30 days, row in sessions.
Guards: requireTeacher, requireStudent in auth.js. Check role in every route.
join_code = 8 random chars. Limit join attempts per IP. Never store full names, emails, phones.

## SSE
GET /api/class/:id/stream. sse.js keeps Map<classId, Set<res>>.
send(classId, event, data). Events: activity:created, activity:updated, entries:count, result:published.
Client: EventSource + auto reconnect. No websockets.

## PRODUCT MUST-HAVES
3 modes: phone / school PC / zero devices (teacher marks attendance and runs alone).
/screen/:code = read-only projector page: QR, live participants, result. No login.
Mobile look: bottom tab bar, big buttons >=44px, 100dvh, safe-area, skeletons.
Errors: return 400 + { error: "текст по-русски" }.