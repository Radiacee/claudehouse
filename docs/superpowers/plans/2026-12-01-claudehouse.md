# ClaudeHouse Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code plugin (`worklog`) plus a zero-dependency local Node app that automatically records every Claude Code task and turn with screenshots and shows them on a daily dashboard.

**Architecture:** The app stream-parses Claude Code transcripts (`~/.claude/projects/*/*.jsonl`) into per-session summaries stored under `~/.claudehouse/`, extracting images as screenshots. A thin plugin adds async hooks that log task events, capture the desktop when a task completes, and re-ingest the transcript at turn end. A local HTTP server serves a static HTML/JS dashboard built from those summaries.

**Tech Stack:** Node ≥ 18, ES modules, built-ins only (`node:fs`, `node:http`, `node:readline`, `node:crypto`, `node:child_process`, `node:test`). No npm dependencies, no build step. Plain HTML/CSS/JS front end.

**Spec:** `docs/superpowers/specs/2026-12-01-claudehouse-design.md` — read it first.

## Global Constraints

- Node ≥ 18. `dependencies` and `devDependencies` stay empty. No build step, no transpiling.
- All runtime code lives under `plugin/app/` and must run when `plugin/` is copied somewhere on its own (no imports reaching outside `plugin/`).
- No `bin/` directory inside `plugin/`.
- Data root: `process.env.CLAUDEHOUSE_HOME` or `~/.claudehouse`. Claude root: `process.env.CLAUDE_CONFIG_DIR` or `~/.claude`. Both resolved at call time, never cached at import.
- "Day" always means the local-timezone calendar date, formatted `YYYY-MM-DD`.
- `plugin/app/hook.js` never writes to stdout, always exits 0, logs failures to `<home>/hook-errors.log`.
- The server binds `127.0.0.1` by default, port `4777`. No outbound network requests anywhere.
- User-originated text (prompts, replies, task subjects, notes, paths) reaches the DOM only through `textContent` or an escape function. Never `innerHTML` with unescaped data.
- Plugin name `worklog`; marketplace name `radiacee`; neither a plugin nor marketplace name may contain "claude" or "anthropic".
- Unknown transcript line types, unknown tool names and unparseable lines are skipped silently; a parse never throws on content.
- Commit after every task. Follow the commit-attribution instructions in your own context if you have them.

## Review Focus

1. **Half-written transcript**: last line truncated mid-JSON, or a garbage line in the middle (file is being written while read) → that line is skipped, the rest parses. (Task 3)
2. **Prompt containing markup**: `<b>…</b><script>alert(1)</script>` in a prompt → shown literally on the dashboard, no element created. (Task 9)
3. **Hook with bad input**: empty stdin, non-JSON stdin, unknown event, or unwritable home → exit code 0, nothing on stdout. (Task 7)
4. **Session crossing midnight**: turns at 23:50 and 00:10 local → each appears only on its own day; the session is listed on both. (Task 5)
5. **Path traversal / foreign Host**: `GET /shots/../config.json`, `GET /shots/%2e%2e/config.json`, and a request with `Host: evil.example` → 4xx, no file content. (Task 8)

---

## File Structure

```
.claude-plugin/marketplace.json        marketplace "radiacee" → ./plugin
package.json                           private; scripts: test, start, demo
.gitignore  README.md
plugin/
  .claude-plugin/plugin.json           manifest for "worklog"
  hooks/hooks.json                     5 async hooks → node app/hook.js
  skills/today/SKILL.md  skills/dashboard/SKILL.md  skills/note/SKILL.md
  app/
    package.json                       {"type":"module","private":true}
    cli.js                             argv → commands
    hook.js                            stdin JSON → handleHook
    lib/paths.js                       dirs, localDate
    lib/config.js                      defaults + config.json
    lib/store.js                       shots, sessions, events, notes on disk
    lib/transcript.js                  parseTranscript, cleanPrompt
    lib/scan.js                        scanAll, ingestTranscript
    lib/day.js                         buildDay, listDays, listProjects, listSessions
    lib/screenshot.js                  desktopCommand, shouldCapture, captureDesktop
    lib/hook-handler.js                handleHook
    lib/server.js                      createServer, startServer
    lib/report.js                      dayMarkdown
    lib/export.js                      exportDay
    lib/import-claude-ai.js            importClaudeAiExport
    lib/demo.js                        writeDemo
    web/index.html  web/app.js  web/styles.css
test/
  helpers.js                           tmpHome(), fixture(), PNG constants
  fixtures/basic.jsonl tasks.jsonl todos.jsonl images.jsonl midnight.jsonl
  fixtures/claude-ai-export/conversations.json projects.json
  *.test.js                            one per lib file
```

## Shared Shapes (every task uses these names exactly)

```js
// ShotRecord
{ id: string /* first 16 hex of sha256 of bytes */, file: string /* "YYYY-MM-DD/<id>.<ext>", forward slashes */,
  mime: string, ts: string /* ISO */, source: 'transcript'|'pasted'|'desktop'|'manual'|'demo', label: string }

// SessionSummary
{ v: 1, id, source: 'claude-code'|'claude-ai',
  projectPath: string, projectName: string, gitBranch: string|null, entrypoint: string|null, version: string|null,
  title: string, models: string[], startedAt: string, endedAt: string, activeMs: number,
  turns: [{ index, startedAt, endedAt, prompt, reply, tools: {[toolName]: number}, files: string[], shots: string[] /* ids */, error: boolean }],
  tasks: [{ id: string, subject, description, status: 'pending'|'in_progress'|'completed', createdAt, completedAt: string|null }],
  shots: ShotRecord[] /* each also has `turn: number` */,
  stats: { prompts, toolCalls, filesTouched, tasksTotal, tasksDone, shots },
  transcript: { path, size, mtimeMs } | null }

// EventRecord (one JSON per line in events/<date>.jsonl)
{ ts, event: 'SessionStart'|'TaskCreated'|'TaskCompleted'|'Stop'|'SessionEnd'|'shot', sessionId, cwd,
  transcriptPath?, taskId?, taskSubject?, taskDescription?, source?, reason?, trigger?: 'task'|'stop', shot?: ShotRecord }

// Note (notes.jsonl): { ts, text, project: string|null, shot: ShotRecord|null }

// DayView
{ date, generatedAt, demo: boolean,
  totals: { sessions, prompts, tasksDone, tasksTotal, filesTouched, shots, activeMs },
  projects: [{ name, path, sessions, prompts, tasksDone, shots, activeMs }],        // sorted by prompts desc
  sessions: [{ id, source, title, projectName, projectPath, gitBranch, model, startedAt, endedAt, activeMs, prompts, tasksDone, tasksTotal }],
  timeline: [                                                                        // sorted by ts asc
    { kind: 'turn', ts, endTs, sessionId, projectName, prompt, reply, tools, files, error, shots: ShotRecord[] },
    { kind: 'task', ts, sessionId, projectName, subject, description, status, shots: ShotRecord[] },
    { kind: 'note', ts, text, projectName, shots: ShotRecord[] } ],
  shots: [ShotRecord & { sessionId, projectName }] }                                 // sorted by ts asc
```

Config defaults (`lib/config.js`): `{ port: 4777, host: '127.0.0.1', screenshots: { desktop: 'auto', stopIntervalMinutes: 10, fromTranscripts: true }, idleGapMinutes: 5, textMaxChars: 2000, demo: false }`.

Real transcript line shapes (Claude Code 2.1.333; a real sample is at `/home/claude/ref/real-transcript-sample.jsonl` — read it, never copy it into the repo):

```jsonc
{"type":"queue-operation","operation":"enqueue","timestamp":"…","sessionId":"…","content":"…"}        // ignore
{"parentUuid":null,"isSidechain":false,"promptId":"…","type":"user","message":{"role":"user","content":"text or [blocks]"},"uuid":"…","timestamp":"2026-12-01T06:45:20.801Z","cwd":"/tmp/x","sessionId":"…","version":"2.1.333","gitBranch":"HEAD","entrypoint":"cli"}
{"type":"attachment","attachment":{"type":"environment",…},"uuid":"…","timestamp":"…", …}             // ignore
{"type":"assistant","uuid":"…","timestamp":"…","message":{"model":"claude-opus-5-5","role":"assistant","content":[{"type":"text","text":"…"},{"type":"tool_use","id":"toolu_1","name":"Write","input":{"file_path":"…"}}]},"isApiErrorMessage":true /* only on API errors; model is then "<synthetic>" */, …}
{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","content":"text" /* or [{"type":"text","text":"…"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"…"}}] */}]}, …}
{"type":"ai-title","aiTitle":"…","sessionId":"…"}  {"type":"custom-title","customTitle":"…"}  {"type":"summary","summary":"…"}   // title lines, any may be absent
{"type":"last-prompt",…} {"type":"cost-state",…} {"type":"atis-latch",…}                                // ignore
```

---

### Task 1: Scaffold, paths, config, test helper

**Files:** Create `package.json`, `.gitignore`, `plugin/app/package.json`, `plugin/app/lib/paths.js`, `plugin/app/lib/config.js`, `test/helpers.js`, `test/paths.test.js`.

**Interfaces — Produces:**
- `paths.js`: `homeDir(): string`, `claudeDir(): string`, `paths(): { home, config, sessionsDir, eventsDir, shotsDir, stateDir, notesFile, errorLog }` (absolute; does not create dirs), `ensureDirs(): void`, `localDate(d: Date|string|number): string`, `projectNameFromPath(p: string): string` (last path segment; handles `/` and `\`; `'unknown'` for empty).
- `config.js`: `DEFAULTS`, `loadConfig(): object` (deep-merges `config.json` over `DEFAULTS`; invalid JSON → defaults).
- `test/helpers.js`: sets `process.env.TZ = 'Asia/Manila'` at import; `tmpHome(): { home, claude }` creates a temp dir, sets `CLAUDEHOUSE_HOME` and `CLAUDE_CONFIG_DIR`, returns both; `fixture(name): string` absolute path; `PNG_A`, `PNG_B` (base64 strings below).
- Root `package.json`: `"private": true, "type": "module", "engines": {"node": ">=18"}`, scripts `"test": "node --test test/"`, `"start": "node plugin/app/cli.js serve --open"`, `"demo": "node plugin/app/cli.js demo"`.

`PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='`
`PNG_B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='`

- [ ] **Step 1: Write `test/paths.test.js`** asserting: `localDate('2026-12-01T15:50:00Z') === '2026-12-01'` and `localDate('2026-12-01T16:10:00Z') === '2026-12-02'` (TZ Asia/Manila); `projectNameFromPath('/Users/dev/sites/acme-shop') === 'acme-shop'`; `projectNameFromPath('C:\\Users\\dev\\sites\\bez-agency\\') === 'bez-agency'`; `projectNameFromPath('') === 'unknown'`; after `tmpHome()`, `paths().home` equals the temp home and changes when the env var changes; `loadConfig().port === 4777`; with `config.json` `{"screenshots":{"desktop":"off"}}` → `loadConfig().screenshots.desktop === 'off'` and `.stopIntervalMinutes === 10`; with `config.json` containing `not json` → defaults.
- [ ] **Step 2:** Run `npm test` — FAIL (modules missing).
- [ ] **Step 3:** Implement the files.
- [ ] **Step 4:** Run `npm test` — PASS.
- [ ] **Step 5:** Commit `chore: scaffold, paths and config`.

### Task 2: Store

**Files:** Create `plugin/app/lib/store.js`, `test/store.test.js`.

**Interfaces — Consumes:** `paths()`, `ensureDirs()`, `localDate()`.
**Produces:**
- `saveShot(buf: Buffer, mime: string, ts: string, source: string, label: string): ShotRecord` — id from sha256; ext from mime (`image/png`→png, `image/jpeg`→jpg, `image/webp`→webp, `image/gif`→gif, `image/svg+xml`→svg, else `bin`); file goes in the shot's local-date folder; if a file with that id already exists in any date folder, returns a record pointing at the existing file (no second copy).
- `shotPath(file: string): string|null` — absolute path inside `shotsDir`, or `null` if `file` would resolve outside it.
- `writeSession(s: SessionSummary): void`, `readSession(id): SessionSummary|null`, `listSessions(): SessionSummary[]` (skips unreadable files).
- `appendEvent(e: EventRecord): void` (to the event's local-date file), `readEvents(date): EventRecord[]` (skips bad lines).
- `addNote(n: Note): void`, `readNotes(date): Note[]`.
- `readState(name): object` / `writeState(name, obj): void` (JSON in `stateDir`, `{}` when missing).

- [ ] **Step 1: Write `test/store.test.js`** asserting: `saveShot(Buffer.from(PNG_A,'base64'),'image/png','2026-12-01T01:00:00Z','transcript','x')` returns `file` matching `/^2026-12-01\/[0-9a-f]{16}\.png$/` and the file exists; saving the same bytes with ts `2026-12-03T01:00:00Z` returns the same `id` and the same `file`, and only one file exists under `shotsDir`; `shotPath('../config.json') === null`, `shotPath('2026-12-01/..\\..\\x') === null`, `shotPath(rec.file)` is inside `shotsDir`; `writeSession` then `readSession` round-trips; `readSession('nope') === null`; a junk file in `sessionsDir` does not break `listSessions()`; `appendEvent({ts:'2026-12-01T16:10:00Z',…})` is returned by `readEvents('2026-12-02')` and not by `readEvents('2026-12-01')`; a garbage line appended to the events file is skipped; notes round-trip by date.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run — PASS. **Step 5:** Commit `feat: on-disk store`.

### Task 3: Transcript parser

**Files:** Create `plugin/app/lib/transcript.js`, `test/transcript.test.js`, `test/fixtures/{basic,tasks,todos,images,midnight}.jsonl`.

**Interfaces — Consumes:** `projectNameFromPath`, `loadConfig`.
**Produces:**
- `cleanPrompt(raw: string, max = 2000): string|null`
- `parseTranscript(filePath: string, opts?: { saveShot?: (buf, mime, ts, source, label) => ShotRecord, config?: object }): Promise<SessionSummary|null>` — streams with `readline`; `saveShot` defaults to a no-op that returns `null` (then no shots are recorded); returns `null` when the file has no real user prompt and no assistant line. `id` = the `sessionId` on the lines, falling back to the file's basename.

Rules the tests pin:
- A **real prompt** is a `type:"user"` line with `isSidechain !== true`, `isMeta !== true`, whose content is a string, or an array containing at least one `text` or `image` block and no `tool_result` block, and for which `cleanPrompt` of the joined text is non-null (or it has an image). Each real prompt starts a new turn.
- `cleanPrompt`: remove every `<system-reminder>…</system-reminder>` block; if the text contains `<command-name>X</command-name>` return `X` plus a space and the contents of `<command-args>` when non-empty; `<bash-input>cmd</bash-input>` → `! cmd`; return `null` if what remains is empty or starts with `<local-command-`, `<bash-stdout>`, `<bash-stderr>`, `<task-notification>` or `[Request interrupted`; truncate to `max` characters ending in `…`.
- `reply` = text of the last `text` block from a non-sidechain assistant line in the turn, truncated the same way. `error` = any assistant line in the turn has `isApiErrorMessage`.
- `tools` counts every `tool_use` block by `name`. `files` = unique `input.file_path` (or `input.notebook_path`) of `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, made relative to the session cwd when inside it, always with forward slashes.
- `models` = unique `message.model` values excluding `<synthetic>`. `title` = first present of `customTitle`, `aiTitle`, `summary` (last occurrence of each wins), else the first prompt cut to 80 chars, else `'Untitled session'`.
- `projectPath` = `cwd` of the first line that has one. `startedAt`/`endedAt` = first/last timestamp among `user` and `assistant` lines. `activeMs` = sum of gaps between consecutive such timestamps that are ≤ `idleGapMinutes`.
- Tasks: `TaskCreate` input `{subject, description}` creates a pending task; its id is the capture of `/Task #(\w+)/` in the matching `tool_result` text, else its 1-based creation index as a string. `TaskUpdate` input `{taskId, status?, subject?, description?}` updates it; `completed` sets `completedAt` to that line's timestamp; `deleted` removes it. `TodoWrite` input `{todos:[{content,status}]}` replaces the list with ids `todo-1…`, keeping `createdAt` from the first time a `content` was seen and setting `completedAt` the first time it is seen completed.
- Images: an `image` block inside a `tool_result` → `saveShot(bytes, media_type, lineTimestamp, 'transcript', <name of the tool whose id matches tool_use_id, or 'image'>)`; an `image` block in a real prompt → source `'pasted'`, label `'Pasted image'`. The returned record gets `turn` and is added to `summary.shots` once per id; the id is added to that turn's `shots` once.

Fixtures (write them by hand as JSONL in the real line shape above, including a few `queue-operation`, `attachment`, `last-prompt`, `cost-state` lines):
- `basic.jsonl` — sessionId `11111111-1111-4111-8111-111111111111`, cwd `/Users/dev/sites/acme-shop`, gitBranch `main`. Prompt `Build the hero section from the Figma file` at `2026-12-01T01:00:00.000Z`; assistant `Write` `/Users/dev/sites/acme-shop/sections/hero.liquid` at `01:00:10`; tool_result `01:00:11`; assistant `Bash` at `01:00:20`; tool_result `01:00:25`; assistant text `Hero section is built and passes theme check.` at `01:01:00`. Then one garbage line `{"type":"assistant","mess`. Prompt `<b>Make it responsive</b> <script>alert(1)</script>` at `01:20:00`; assistant `Edit` same file at `01:20:30`; assistant text `Responsive breakpoints added.` at `01:21:00`. Final line truncated mid-JSON with no newline.
- `tasks.jsonl` — sessionId `22222222-…`, cwd `C:\\Users\\dev\\sites\\bez-agency`. Line `{"type":"ai-title","aiTitle":"Bez Agency nav and footer"}`. Prompt `Build the nav and footer` at `2026-12-01T02:00:00.000Z`; two `TaskCreate` (`Build nav`, `Build footer`) with results `Task #1 created successfully: Build nav` / `Task #2 created successfully: Build footer`; `TaskUpdate {taskId:"1",status:"in_progress"}`; `TaskUpdate {taskId:"1",status:"completed"}` at `2026-12-01T02:30:00.000Z`. Also: a user line with `isMeta:true`, a user+assistant pair with `isSidechain:true`, a user line `<local-command-stdout>ok</local-command-stdout>`, a user line that is only a `<system-reminder>` block, and a user line `<command-name>/worklog:today</command-name>\n<command-message>worklog:today</command-message>\n<command-args></command-args>`.
- `todos.jsonl` — sessionId `55555555-…`, cwd `/Users/dev/sites/spring-sale-email`; one prompt at `2026-12-01T01:30:00.000Z`; `TodoWrite` at `01:30:10` with `Set up theme` pending + `Add cart drawer` pending, later `TodoWrite` at `01:40:00` with `Set up theme` completed + `Add cart drawer` in_progress.
- `images.jsonl` — sessionId `33333333-…`, cwd `/Users/dev/sites/acme-shop`. Turn 0: prompt `Check the homepage` at `2026-12-01T02:40:00.000Z`; `tool_use` `mcp__claude-in-chrome__computer`; its tool_result has a text block and an image block with `PNG_A`. Turn 1: prompt content `[{"type":"image",…PNG_B…},{"type":"text","text":"Match this design"}]`; a `Read` tool_use whose result again contains `PNG_A`.
- `midnight.jsonl` — sessionId `44444444-…`, cwd `/Users/dev/sites/acme-shop`; prompt `Before midnight` at `2026-12-01T15:50:00.000Z` with a reply at `15:51:00`; prompt `After midnight` at `2026-12-01T16:10:00.000Z` with a reply at `16:11:00`.

- [ ] **Step 1: Write `test/transcript.test.js`** asserting:
  - basic: does not throw; `turns.length === 2`; `turns[0].prompt === 'Build the hero section from the Figma file'`; `turns[0].reply === 'Hero section is built and passes theme check.'`; `turns[0].tools` deep-equals `{Write:1,Bash:1}`; `turns[0].files` deep-equals `['sections/hero.liquid']`; `turns[1].prompt` contains `<script>alert(1)</script>` verbatim; `turns[1].tools` deep-equals `{Edit:1}`; `projectName === 'acme-shop'`; `title === 'Build the hero section from the Figma file'`; `models` deep-equals `['claude-opus-5-5']`; `startedAt === '2026-12-01T01:00:00.000Z'`; `endedAt === '2026-12-01T01:21:00.000Z'`; `activeMs === 120000`; `stats` deep-equals `{prompts:2,toolCalls:3,filesTouched:1,tasksTotal:0,tasksDone:0,shots:0}`; `id === '11111111-1111-4111-8111-111111111111'`.
  - tasks: `projectName === 'bez-agency'`; `title === 'Bez Agency nav and footer'`; `tasks` has ids `['1','2']`, task 1 `status === 'completed'` and `completedAt === '2026-12-01T02:30:00.000Z'`, task 2 `status === 'pending'` and `completedAt === null`; prompts are exactly `['Build the nav and footer','/worklog:today']`; `stats.tasksDone === 1`.
  - todos: `tasks.map(t=>t.id)` deep-equals `['todo-1','todo-2']`; statuses `['completed','in_progress']`; `tasks[0].completedAt` is the second TodoWrite's timestamp.
  - images (with a `saveShot` stub that records calls and returns `{id: sha, file:'d/'+sha+'.png', mime, ts, source, label}`): `shots.length === 2`; the `PNG_A` shot has `source === 'transcript'`, `label === 'mcp__claude-in-chrome__computer'`, `turn === 0`; the `PNG_B` shot has `source === 'pasted'`, `turn === 1`; `turns[1].prompt === 'Match this design'`; `turns[1].shots` contains both ids; `turns[0].shots.length === 1`.
  - `cleanPrompt('<system-reminder>x</system-reminder>') === null`; `cleanPrompt('<bash-input>ls</bash-input>') === '! ls'`; `cleanPrompt('a'.repeat(3000)).length === 2000`.
  - real sample, only `if (existsSync('/home/claude/ref/real-transcript-sample.jsonl'))`: `turns.length === 1`, `turns[0].prompt === 'Reply with the single word: ok'`, `turns[0].error === true`, `models.length === 0`, `projectName === 'cc-probe'`.
  - a file containing only `queue-operation` lines → `null`; an empty file → `null`; a nonexistent path → rejects (the caller handles it).
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run — PASS. **Step 5:** Commit `feat: transcript parser`.

### Task 4: Scan and ingest

**Files:** Create `plugin/app/lib/scan.js`, `test/scan.test.js`.

**Interfaces — Consumes:** `parseTranscript`, `saveShot`, `writeSession`, `readSession`, `claudeDir()`.
**Produces:**
- `ingestTranscript(filePath: string, opts?: {force?: boolean}): Promise<SessionSummary|null>` — skips (returning the stored summary) when the stored summary's `transcript.size` and `transcript.mtimeMs` match the file and `force` is not set; otherwise parses with the real `saveShot` (unless `config.screenshots.fromTranscripts === false`), sets `transcript`, writes it. Never throws; returns `null` on failure.
- `scanAll(opts?: {force?: boolean}): Promise<{ total, parsed, skipped, failed }>` — every `*.jsonl` directly inside each directory of `<claudeDir>/projects/`. Missing `projects` dir → all zeros.

- [ ] **Step 1: Write `test/scan.test.js`**: copy `basic.jsonl` and `images.jsonl` into `<claude>/projects/-Users-dev-sites-acme-shop/` and `tasks.jsonl` into another project dir; `scanAll()` → `{total:3, parsed:3, skipped:0, failed:0}`; `listSessions().length === 3`; two shot files exist; second `scanAll()` → `parsed:0, skipped:3`; append a new prompt+reply to the copied `basic.jsonl`, `scanAll()` → `parsed:1` and that session now has 3 turns; delete the transcript file, `scanAll()` → the session is still returned by `readSession`; with no `projects` dir → all zeros; `ingestTranscript('/nope.jsonl') === null`.
- [ ] **Steps 2–5:** FAIL → implement → PASS → commit `feat: scan and ingest`.

### Task 5: Day builder and lists

**Files:** Create `plugin/app/lib/day.js`, `test/day.test.js`.

**Interfaces — Consumes:** `listSessions`, `readEvents`, `readNotes`, `localDate`, `loadConfig`.
**Produces:** `buildDay(date: string): DayView`; `listDays(): [{ date, sessions, prompts, tasksDone, shots }]` (newest first, only days with activity); `listProjects(): [{ name, path, sessions, prompts, tasksDone, shots, firstAt, lastAt }]`; `sessionRows(): [rows shaped like DayView.sessions, all-time counts, newest first]`; `sessionDetail(id): { session: SessionSummary, hookShots: ShotRecord[] } | null`.

Rules: a turn belongs to `localDate(turn.startedAt)`. A task appears on the day of `completedAt` when completed, otherwise the day of `createdAt`. A transcript shot belongs to its turn's entry. A hook `shot` event attaches to the task entry whose subject equals `event.taskSubject` in that session when `trigger === 'task'` and one exists that day, otherwise to the latest turn of that session with `startedAt <= event.ts` that day; if neither exists it appears only in `shots`. Totals count only what is on that day. A turn's `endedAt` is the timestamp of its last line. Per-day `activeMs` for a session is the sum of that day's turn durations (`endedAt - startedAt`), each capped at 30 minutes. `model` = last of `models` or `null`.

- [ ] **Step 1: Write `test/day.test.js`**: ingest all fixtures, then: `buildDay('2026-12-01')` — `timeline` contains turn `Before midnight` and not `After midnight`; `buildDay('2026-12-02')` contains `After midnight` and not `Before midnight`; session `44444444-…` is in `sessions` for both days; on `2026-12-01`, `totals.tasksDone === 2` (task `1` from tasks.jsonl + `Set up theme` from todos.jsonl); `timeline` is sorted ascending by `ts`; the `acme-shop` project row has `sessions === 3`; `append` a hook event `{event:'shot', trigger:'task', taskSubject:'Build nav', sessionId:'22222222-…', ts:'2026-12-01T02:30:05.000Z', shot:<saved PNG_B record with source 'desktop'>}` → the `Build nav` task entry's `shots.length === 1`; a note added at `2026-12-01T03:00:00Z` appears as `kind:'note'`; `buildDay('2020-01-01')` has `totals.sessions === 0` and empty arrays; `listDays()[0].date === '2026-12-02'`; `sessionDetail('nope') === null`.
- [ ] **Steps 2–5:** FAIL → implement → PASS → commit `feat: day builder`.

### Task 6: Desktop screenshots

**Files:** Create `plugin/app/lib/screenshot.js`, `test/screenshot.test.js`.

**Produces:**
- `desktopCommand(platform: string, outFile: string, env: object, has: (bin: string) => boolean): { cmd: string, args: string[] } | null`
  - `darwin` → `{cmd:'screencapture', args:['-x','-t','png',outFile]}`
  - `win32` → `{cmd:'powershell.exe', args:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command', script]}` where `script` loads `System.Windows.Forms` and `System.Drawing`, copies `[System.Windows.Forms.SystemInformation]::VirtualScreen` with `CopyFromScreen`, and saves PNG to `outFile` (single-quoted, with `'` doubled).
  - `linux` → `null` unless `env.DISPLAY` or `env.WAYLAND_DISPLAY`; then the first available of `grim [outFile]`, `gnome-screenshot -f outFile`, `scrot -o outFile`, `import -window root outFile`; none → `null`.
  - anything else → `null`.
- `shouldCapture(event: 'TaskCompleted'|'Stop', config, lastStopShotMs: number|undefined, nowMs: number, env: object): boolean` — false when `env.CLAUDE_CODE_REMOTE === 'true'` or `env.CLAUDEHOUSE_NO_SHOTS`; `desktop:'off'` → false; `TaskCompleted` → true for `'auto'` and `'task'`; `Stop` → true only for `'auto'` and when `lastStopShotMs` is undefined or at least `stopIntervalMinutes` ago.
- `captureDesktop({ ts: string, label: string }): Promise<ShotRecord|null>` — runs the command with an 8000 ms timeout writing to a temp file, then `saveShot(bytes,'image/png',ts,'desktop',label)`; any failure or empty file → `null`; temp file removed.

- [ ] **Step 1: Write `test/screenshot.test.js`** asserting each `desktopCommand` branch above (win32: `args.at(-1)` includes `CopyFromScreen` and the out path with a `'` in it doubled; linux with no display → `null`; linux with `DISPLAY` and `has` true only for `scrot` → `cmd === 'scrot'`), each `shouldCapture` row (Stop at 9 minutes → false, at 10 → true), and that `captureDesktop` resolves `null` when `PATH` is empty.
- [ ] **Steps 2–5:** FAIL → implement → PASS → commit `feat: desktop screenshot capture`.

### Task 7: Hook handler

**Files:** Create `plugin/app/lib/hook-handler.js`, `plugin/app/hook.js`, `test/hook.test.js`.

**Interfaces — Consumes:** `appendEvent`, `readState`, `writeState`, `shouldCapture`, `captureDesktop`, `ingestTranscript`, `loadConfig`, `paths`.
**Produces:** `handleHook(input: object, deps?: { capture?, ingest?, now?: () => Date }): Promise<void>`; `hook.js` reads all of stdin (gives up after 3 s), `JSON.parse`s it, calls `handleHook`, and exits 0 in every case.

Behaviour: ignore inputs without a recognised `hook_event_name` (`SessionStart`, `TaskCreated`, `TaskCompleted`, `Stop`, `SessionEnd`). Append an `EventRecord` mapping `session_id→sessionId`, `transcript_path→transcriptPath`, `task_id→taskId`, `task_subject→taskSubject`, `task_description→taskDescription`, `source`, `reason`. `TaskCompleted`: if `shouldCapture`, capture with label `task_subject` and append a `shot` event with `trigger:'task'` and the task fields. `Stop`: if `shouldCapture` (per-session last time kept in state `stop-shots`), capture with label `'End of turn'`, append a `shot` event with `trigger:'stop'`, record the time; then `ingest(transcript_path)` when present. `SessionEnd`: `ingest(transcript_path)`. Every step is wrapped so one failure does not stop the next; failures append `ISO-time event message` to `errorLog`.

- [ ] **Step 1: Write `test/hook.test.js`**: with stubbed `capture` returning a fake record and stubbed `ingest`: a `TaskCompleted` input writes two events for today (`TaskCompleted`, then `shot` with `trigger:'task'` and `taskSubject`); `Stop` twice within a minute captures once and calls `ingest` twice; with config `desktop:'off'` nothing is captured; `capture` throwing still writes the `TaskCompleted` event and a line in `hook-errors.log`; `handleHook({})` and `handleHook({hook_event_name:'Nope'})` write nothing. Spawning `node plugin/app/hook.js` as a child: with empty stdin, with `not json`, with a valid `SessionStart`, and with `CLAUDEHOUSE_HOME` pointing at a path under a regular file (unwritable) → exit code 0 and `stdout === ''` every time.
- [ ] **Steps 2–5:** FAIL → implement → PASS → commit `feat: hook handler`.

### Task 8: Server and API

**Files:** Create `plugin/app/lib/server.js`, `test/server.test.js`.

**Interfaces — Consumes:** `buildDay`, `listDays`, `listProjects`, `sessionRows`, `sessionDetail`, `scanAll`, `addNote`, `shotPath`, `loadConfig`, `localDate`.
**Produces:** `createServer(opts?: { host?, port? }): http.Server`; `startServer(opts?): Promise<{ server, url, port }>` (port `0` allowed for tests); `APP_VERSION` read from `plugin/.claude-plugin/plugin.json`, `'0.0.0'` if unreadable.

Routes (all JSON responses `content-type: application/json; charset=utf-8`, `cache-control: no-store`):
- `GET /api/health` → `{ ok: true, app: 'claudehouse', version }`
- `GET /api/days` · `GET /api/day/:date` (`:date` = `today` or `YYYY-MM-DD`; anything else → 400) · `GET /api/projects` · `GET /api/sessions` · `GET /api/sessions/:id` (404 when unknown)
- `POST /api/rescan` → result of `scanAll()` · `POST /api/notes` body `{ text }` (≤ 5000 chars, non-empty, else 400) → `{ ok: true }`
- `GET /shots/<file>` → bytes via `shotPath`; 404 when `null` or missing; headers `x-content-type-options: nosniff` and, for svg, `content-security-policy: sandbox`
- `GET /`, `/app.js`, `/styles.css` → files from `web/`; anything else → 404.
- Before `GET /api/day/*`, `/api/days`, `/api/projects`, `/api/sessions` run `scanAll()` at most once every 5 s (await it).
- Reject with 403 any request whose `Host` header (without port) is not `127.0.0.1`, `localhost`, `[::1]`, or the configured host. Reject non-GET/POST with 405. POST requires `content-type: application/json` (else 415).

- [ ] **Step 1: Write `test/server.test.js`** (ingest fixtures, `startServer({port:0})`, use `fetch` and raw `http.request` where a custom Host or path is needed): health ok; `/api/day/2026-12-01` returns `totals.sessions >= 3`; `/api/day/today` is 200; `/api/day/abc` is 400; `/api/sessions/nope` is 404; a real shot URL returns 200 with `content-type: image/png`; raw requests for `/shots/../config.json` and `/shots/%2e%2e/config.json` are 4xx and the body does not contain the config; `Host: evil.example` → 403; `POST /api/notes {"text":"hi"}` → 200 and the note shows in today's day view; `POST /api/notes` with `text/plain` → 415; `PUT /api/notes` → 405; `GET /` returns HTML containing `<div id="app"`.
- [ ] **Steps 2–5:** FAIL → implement → PASS → commit `feat: local server and API`.

### Task 9: Dashboard front end

**Files:** Create `plugin/app/web/index.html`, `plugin/app/web/app.js`, `plugin/app/web/styles.css`, `test/web.test.js`.

**Interfaces — Consumes:** the API above, or `window.__CLAUDEHOUSE_STATIC__ = { days: { [date]: DayView }, defaultDate }` when present (export mode: no fetches, no polling, only the Day view and its date switcher among the embedded dates, shot base `shots/` instead of `/shots/`).

Requirements:
- Hash routes: `#/day/<date>` (default: today), `#/projects`, `#/sessions`, `#/session/<id>`.
- Day view, top to bottom: header with the date, previous/next/today controls; a stat row (sessions, prompts, tasks done `x/y`, files, screenshots, active time as `2h 10m`); a project strip (one chip per project with its counts; clicking filters the timeline to that project, clicking again clears); the timeline (time on a left rail in local `HH:mm`; turn cards show project, prompt, reply collapsed to 3 lines with expand, tool chips, file list, thumbnails; task cards show a check state and subject; note cards); a gallery grid of the day's screenshots. A text box "Add a note" posts to `/api/notes` (hidden in export mode).
- Clicking a thumbnail opens a lightbox (Esc and click-outside close, arrow keys move within the day's shots).
- Projects view: a card per project with all-time counts and last-active date. Sessions view: a table/list (title, project, started, duration, prompts, tasks); a row opens the session view listing its turns, tasks and shots.
- Empty state for a day with nothing: one line saying no Claude activity was recorded that day, and how to check setup (`/worklog:dashboard`, or `node plugin/app/cli.js doctor`).
- A visible "Demo data" badge when `day.demo` is true.
- Polls the current view every 15 s while `document.visibilityState === 'visible'` and the view is today; re-renders only if the JSON changed; keeps scroll position and expanded cards.
- Responsive: single column under 720 px, timeline rail collapses above each card; no horizontal scroll at 360 px. Light and dark via `prefers-color-scheme` plus a toggle remembered in `localStorage` (wrapped in try/catch).
- No external fonts, scripts, images or requests. System font stack. Design direction: warm paper background, strong ink text, one accent colour, screenshots as the visual focus, generous spacing; it should look deliberately designed, not like a default admin template. If you have the `anthropic-skills:frontend-design` skill, load it before styling.
- All dynamic text set with `textContent` (or one `esc()` helper used for every interpolation). `app.js` exposes nothing global except reading `__CLAUDEHOUSE_STATIC__`.

- [ ] **Step 1: Write `test/web.test.js`**: `index.html` contains `<div id="app"`, references `app.js` and `styles.css`, and contains no `http://` or `https://` URL; `app.js` contains no `innerHTML =` assignment whose right-hand side is not passed through `esc(` (assert with a regex over each `innerHTML` occurrence), no `eval(`, no `document.write`; `styles.css` contains `prefers-color-scheme` and a `max-width: 720px` (or `719px`) media query.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement the three files.
- [ ] **Step 4:** Run — PASS. Then verify in a real browser: ingest fixtures into a temp home, `startServer`, and with Playwright (globally installed: `NODE_PATH=$(npm root -g)`, Chrome at `/usr/bin/google-chrome`) load `#/day/2026-12-01` at 1280×900 and 390×844; assert `document.querySelectorAll('#app script, #app b').length === 0` and `document.body.textContent.includes('<script>alert(1)</script>')` (the markup prompt is shown as text, not turned into elements); assert `document.documentElement.scrollWidth <= window.innerWidth` at 390 px; save both screenshots to `/home/claude/ref/`. Keep this check as `test/e2e/browser-check.mjs` (not run by `npm test`).
- [ ] **Step 5:** Commit `feat: dashboard UI`.

### Task 10: CLI and markdown report

**Files:** Create `plugin/app/cli.js`, `plugin/app/lib/report.js`, `test/cli.test.js`.

**Produces:** `dayMarkdown(day: DayView): string` (heading with the weekday and date; one totals line; a `##` section per project listing its turns as `- HH:mm prompt (first 120 chars)`; a `### Tasks` list with `- [x]` / `- [ ]`; a line with the screenshot count; for an empty day a single line `No Claude activity recorded for <date>.`).

CLI (`node plugin/app/cli.js <command>`); unknown command or `--help` prints usage and exits 0 / 1 respectively:
- `serve [--port N] [--host H] [--open]` — scan, start, print the URL, keep running. `--host` other than loopback prints a one-line warning that the dashboard is then reachable from the network.
- `up [--open]` — if `GET /api/health` on the configured port answers with `app: 'claudehouse'`, print the URL; otherwise spawn `process.execPath cli.js serve` detached with stdio ignored, wait up to 5 s for health, print the URL; exit 0. If the port is taken by something else, say so and exit 1.
- `scan [--force]` — print the counts. `today [--date D] [--json]` — scan, then print `dayMarkdown` (default) or the DayView JSON.
- `note <text…> [--shot <image path>] [--project <name>]` — store the note (image saved with source `manual`).
- `export [--date D] [--out DIR]`, `import <path>`, `demo [--home DIR]` — Tasks 11–12 (wire them here).
- `doctor` — print: Node version, data dir, Claude dir, number of transcripts found, sessions stored, events recorded today, time of the last hook event (or "no hook events yet — is the worklog plugin installed and enabled?"), the desktop capture command for this platform or why there is none, and whether the server is up.

- [ ] **Step 1: Write `test/cli.test.js`** (spawn the CLI with a temp home holding the fixtures): `today --date 2026-12-01` stdout contains `acme-shop`, `- [x] Build nav`, `- [ ] Build footer`; `today --date 2020-01-01` prints `No Claude activity recorded for 2020-01-01.`; `today --date 2026-12-01 --json` parses and has `totals`; `scan` prints the total; `note hello world` then `today --json` (today) shows a note `hello world`; `doctor` exits 0 and mentions the data dir; `bogus` exits 1; `--help` exits 0. `dayMarkdown` unit assertions for the same strings.
- [ ] **Steps 2–5:** FAIL → implement → PASS → commit `feat: CLI and markdown report`.

### Task 11: Export and demo

**Files:** Create `plugin/app/lib/export.js`, `plugin/app/lib/demo.js`, `test/export.test.js`.

**Produces:**
- `exportDay(date: string, outDir: string): { indexPath: string, shots: number }` — writes `outDir/index.html` with `styles.css` and `app.js` inlined and `window.__CLAUDEHOUSE_STATIC__ = { days: { [date]: DayView }, defaultDate: date }` embedded as JSON with `<` escaped as `\u003c`; copies each referenced shot to `outDir/shots/<file>`. Default `outDir`: `./claudehouse-<date>`.
- `writeDemo(home: string): { sessions: number, shots: number }` — refuses (throws) if `home/sessions` already has files; writes `config.json` with `demo: true`, and for **today**: 3 projects (`acme-shop`, `bez-agency`, `spring-sale-email`), 4 sessions, at least 12 turns spread from 09:00 to now-ish local, at least 6 tasks (some open), and at least 8 SVG mock screenshots (simple wireframes of a hero section, product grid, nav, footer, email layout; different colours; saved with source `demo`). Realistic web-dev prompts. CLI `demo` defaults `--home` to a new temp dir and prints the command to view it: `CLAUDEHOUSE_HOME=<dir> node plugin/app/cli.js serve --open`.

- [ ] **Step 1: Write `test/export.test.js`**: after ingesting fixtures, `exportDay('2026-12-01', tmp)` → `index.html` exists, contains `__CLAUDEHOUSE_STATIC__`, contains no `<script src` and no `<link rel="stylesheet"`, does not contain the literal `<script>alert(1)</script>` (it is `\u003cscript>`-escaped inside the JSON), and every shot of that day exists under `tmp/shots/`; `writeDemo(tmp2)` → `buildDay(localDate(new Date()))` has `demo === true`, `totals.sessions === 4`, `totals.shots >= 8`, `projects.length === 3`; calling `writeDemo` again on the same home throws.
- [ ] **Step 2–4:** FAIL → implement → PASS; open the exported `index.html` with Playwright from `file://` and assert the timeline renders and `document.querySelectorAll('#app script').length === 0` (add to `test/e2e/browser-check.mjs`).
- [ ] **Step 5:** Commit `feat: static export and demo data`.

### Task 12: claude.ai export import (experimental)

**Files:** Create `plugin/app/lib/import-claude-ai.js`, `test/import.test.js`, `test/fixtures/claude-ai-export/{conversations.json,projects.json}`.

**Produces:** `importClaudeAiExport(inputPath: string): { imported: number, skipped: number }` — `inputPath` is a directory holding `conversations.json` or that file itself; a `.zip` path throws `Error('Unzip the export first, then pass the folder.')`. The export format is **not verified**; parse defensively. Assumed shape: `conversations.json` = array of `{ uuid, name, created_at, updated_at, project_uuid?, chat_messages: [{ uuid, sender: 'human'|'assistant', text?, content?: [{type:'text', text}], created_at }] }`; `projects.json` = array of `{ uuid, name }`. Each conversation with at least one human message becomes a SessionSummary: `id: 'claude-ai-' + uuid`, `source: 'claude-ai'`, `projectName` = the matching project's name or `'Claude chats'`, `projectPath: ''`, `title: name || first prompt (80 chars) || 'Untitled chat'`, one turn per human message (`prompt` from `text` or joined text blocks; `reply` from the following assistant message), empty `tools`/`files`/`tasks`/`shots`, `transcript: null`. Entries that are not objects or lack `chat_messages` arrays are counted in `skipped`.

- [ ] **Step 1: Write the fixture** (2 conversations: one in project `Client emails` with 2 human messages, one with no project; plus one malformed entry `42` and one with `chat_messages: []`) **and `test/import.test.js`**: result `{imported: 2, skipped: 2}`; the stored sessions have `source === 'claude-ai'`, project names `'Client emails'` and `'Claude chats'`, the first has 2 turns with the right prompt and reply; they appear in `buildDay` of their dates; a `.zip` path throws the message above; a missing path throws.
- [ ] **Steps 2–5:** FAIL → implement → PASS → commit `feat: import claude.ai export (experimental)`.

### Task 13: Plugin packaging, skills, README

**Files:** Create `plugin/.claude-plugin/plugin.json`, `plugin/hooks/hooks.json`, `plugin/skills/{today,dashboard,note}/SKILL.md`, `.claude-plugin/marketplace.json`, `README.md`, `test/plugin.test.js`.

- `plugin.json`: `{ "name": "worklog", "displayName": "ClaudeHouse Worklog", "version": "0.1.0", "description": "Automatically records the tasks you do with Claude Code, with screenshots, and shows them on a local daily dashboard.", "author": { "name": "Radiacee" }, "repository": "https://github.com/Radiacee/claudehouse", "keywords": ["worklog", "dashboard", "screenshots"] }`
- `hooks.json`: top-level `"hooks"` key; for each of `SessionStart`, `TaskCreated`, `TaskCompleted`, `Stop`, `SessionEnd` one group `{ "hooks": [ { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/app/hook.js"], "async": true, "timeout": 30 } ] }`. If `claude plugin validate` rejects `args` together with `async`, fall back to shell form `"command": "node \"${CLAUDE_PLUGIN_ROOT}/app/hook.js\""` and note it in the README.
- `marketplace.json`: `{ "name": "radiacee", "owner": { "name": "Radiacee" }, "description": "Radiacee's Claude Code plugins.", "plugins": [ { "name": "worklog", "source": "./plugin", "description": <same as plugin.json> } ] }`
- Skills (frontmatter `name`, `description`; body tells Claude exactly which command to run with the Bash tool, using `${CLAUDE_PLUGIN_ROOT}`):
  - `today` — description: use when the user asks what they did today, for their progress, task list, daily summary or work log. Runs `node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" today` (accepts a date argument → `--date`), shows the markdown as is, then mentions `/worklog:dashboard`.
  - `dashboard` — use when the user wants to open or see the ClaudeHouse dashboard. Runs `node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" up --open` and gives the printed URL.
  - `note` — use when the user wants to add a manual entry or screenshot to today's work log. Runs `node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" note <text> [--shot <path>]`.
- `README.md` for the owner (a web developer, not a Node expert), in this order: what it is (3 lines); install (the two `/plugin` commands, then `/worklog:dashboard`); what gets recorded and from where; screenshots — the three sources, the macOS Screen Recording permission note, and how to turn desktop capture off in `~/.claudehouse/config.json`; commands table; viewing on a phone with `export`; importing claude.ai chats (marked experimental, with the Settings → Privacy → Export data path); privacy (everything local, nothing sent anywhere; the dashboard shows prompts and screenshots, so share exports deliberately); limits (no live claude.ai chat sync; mods not included; Claude Code deletes transcripts after 30 days by default, summaries are kept); uninstall and where the data lives; running tests.

- [ ] **Step 1: Write `test/plugin.test.js`**: all three JSON files parse; `plugin.json.name === 'worklog'`; no name contains `claude` or `anthropic`; `hooks.json.hooks` has exactly the five events, each hook `async === true` and referencing `${CLAUDE_PLUGIN_ROOT}/app/hook.js`; `marketplace.json.plugins[0].source === './plugin'`; no `plugin/bin` directory; each `SKILL.md` starts with `---` frontmatter holding `name:` and `description:`; no file under `plugin/app` imports a path containing `../../` that leaves `plugin/` (regex over `import … from '…'`); root `package.json` has no `dependencies`/`devDependencies` keys or they are empty.
- [ ] **Step 2–4:** FAIL → implement → PASS. Then run `claude plugin validate ./plugin` and `claude plugin validate .` — both must print `Validation passed` (warnings are acceptable only if you cannot remove them; list any that remain).
- [ ] **Step 5:** Commit `feat: plugin packaging, skills and README`.

### Task 14: End-to-end check

- [ ] **Step 1:** `npm test` — all green. Record the count.
- [ ] **Step 2:** Copy `plugin/` alone to a temp dir and run `node <tmp>/plugin/app/cli.js doctor` and `… today` with a temp home — both exit 0 (proves the plugin is self-contained).
- [ ] **Step 3:** Real hook firing: `mkdir /tmp/e2e-proj && cd /tmp/e2e-proj && CLAUDEHOUSE_HOME=/tmp/e2e-home timeout 120 claude -p "hi" --plugin-dir /home/claude/claudehouse/plugin`. This machine is not signed in, so the reply will be an authentication error; that is expected. Wait 3 s, then check `/tmp/e2e-home/events/` for a `SessionStart` (and possibly `SessionEnd`) event and that `/tmp/e2e-home/hook-errors.log` is absent or empty. Report exactly what fired. Do not fake this if nothing fires — report it.
- [ ] **Step 4:** `CLAUDEHOUSE_HOME=/tmp/e2e-home node plugin/app/cli.js scan` with `CLAUDE_CONFIG_DIR` unset, then `today` — the `hi` session from Step 3 should be listed (as an errored turn).
- [ ] **Step 5:** `node plugin/app/cli.js demo --home /tmp/demo-home`, serve it on a free port, and take Playwright screenshots of the Day, Projects, Sessions and one Session view at 1280×900, plus the Day view at 390×844 and in dark mode; save to `/home/claude/ref/shots/`. Look at them; fix anything broken or ugly. Also `export` the demo day to `/home/claude/ref/demo-export/`.
- [ ] **Step 6:** Commit any fixes. Do not push. Report: test count, validate output, which hooks fired in Step 3, screenshot paths, anything you could not verify, any deviation from this plan and why.
