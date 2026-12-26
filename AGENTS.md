# ClassroomKit — SPEC (source of truth)

## Product
PWA, mobile-first, for one school CS teacher. Replaces many external tools.
Teacher: classes + activities. Students: join by QR, zero personal data.
UI text: Russian. Code, comments, commits: English.

## Stack — FIXED, never substitute
SvelteKit 2 + Svelte 5 (runes) + TS strict; SQLite + Drizzle (better-sqlite3) + drizzle-kit;
Tailwind + shadcn-svelte + lucide; Zod at every boundary; SSE for realtime; Vitest;
adapter-node; Docker + Caddy. New dependency => ask first.

## Forbidden
Microservices, separate SPA+API, GraphQL, Postgres, Redis, WebSocket, OAuth/social login,
email/SMS, dynamic plugin loading, analytics/trackers, heavy animation libs,
student PII (full names, emails, phones, photos), features outside current milestone,
TODO/placeholder code, mock data in real paths, `any`.

## Architecture: core + modules
Core owns auth, classes, roster, activity lifecycle, entries, SSE, history, export.
Module = pure logic + 3 UI components. Modules NEVER touch DB/HTTP/auth/SSE.
interface ActivityModule<C,R> {
  type: string; title: string; icon: string; version: number;
  needsParticipants: boolean;
  configSchema: ZodType<C>; defaultConfig: C;
  run(i: { participants: Participant[]; config: C; seed: string }): R;  // pure, deterministic
  ui: { Setup: Component<{config:C}>; Student: Component<{status,result}>; Result: Component<{result:R}> };
}
Registry lib/modules/index.ts. Adding a module = new folder + 1 registry line, ZERO core edits.
Do not generalize the module API before 3 modules exist.

## Data model
users(id, role teacher|student, pin_hash, created_at)
classes(id, owner_id, title, join_code, locked)
members(id, class_id, display_name, user_id NULL, pin_hash, active)   // roster + membership; claim sets user_id
activities(id, class_id, module_type, module_version, title, status, config_json, seed, result_json, created_at, published_at)
entries(activity_id, user_id, joined_at, payload_json)
sessions(id, user_id, expires_at)
audit_log(id, actor_id, action, meta_json, at)
Result is a snapshot: old results must render after module changes (keep module_version).

## Lifecycle
draft -> open(join) -> running -> published -> archived. Teacher-only transitions.
Publish = persist result + seed, then SSE broadcast.

## Auth
Teacher: single account seeded from env, argon2id, NO registration UI.
Student: /join/[code] -> roster list -> tap own name -> set 4-digit PIN -> cookie session
(httpOnly, SameSite=Lax, 30d). Re-login: name + PIN. No email/phone/password.
Teacher can: lock claiming, reset PIN, remove member, delete class with all data.
Codes nanoid(8), unguessable. Rate-limit join. Role guards in hooks.server + server loads.
Store minimal data: "Иван П.", never full names.

## Realtime
One SSE channel per class: /api/class/[id]/stream. In-memory Map<classId, Set<controller>>.
Events: activity:created | activity:updated | entries:count | result:published.
Client reconnect with backoff. Assume single process.

## Three modes — all must work
1) personal phone (PWA)  2) school PC lab (same site)
3) zero devices: teacher marks attendance manually and runs modules from laptop.
/screen/[code]: read-only projector view (QR, live participants, result), unguessable code, no auth.

## UI
Bottom tab bar, app-bar, 100dvh, safe-area insets, tap targets >=44px, skeletons,
optimistic taps, view transitions, no browser pull-to-refresh. Initial JS <150KB gz, ES2020.
PWA: manifest + SW (network-first API, cache-first assets), installable, iOS add-to-home.
Target: cheap Android, 30 devices on one Wi-Fi AP.

## Layout
src/lib/server/{db,auth,engine,realtime}
src/lib/modules/{types.ts,index.ts,groups/,picker/,poll/,timer/}
src/routes/(teacher)/, (student)/, join/[code]/, screen/[code]/, api/class/[id]/stream/

## Quality bar
Module logic.ts: pure + seeded + Vitest tests incl. edges (0/1 participant, uneven split,
unsatisfiable constraints). Zod validation on all input. Russian actionable error messages.
Backup script: sqlite .backup, 14-day retention. No secrets in repo.

## Workflow
Work ONE milestone per session. Plan in <=10 lines, implement, run typecheck+tests,
report what changed and what's next, then STOP. Never refactor unrelated code.
Ambiguity or spec-vs-reality conflict: ask, propose smallest deviation. Don't invent scope.