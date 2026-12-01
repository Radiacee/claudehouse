# ClaudeHouse — design

Date: 2026-12-01 · Status: written while the owner was away; every line marked **(my call)** is a decision made on their behalf and is theirs to overrule.

## Intent

The owner builds client websites and emails with Claude all day, across several projects and sessions. At the end of the day there is no single place that shows what got made. ClaudeHouse records that automatically — every task, with screenshots — and shows it on a dashboard: today's progress, by session and by project.

Their words: "automatically list all the task made with screenshot", "an application so i can see my progress within the day", "connect my claude so all my sessions and projects will be visible there too and have a dashboard to see what am i making".

## Goals

1. Zero-effort capture: once installed, work is recorded without the owner doing anything.
2. Screenshots attached to the work they belong to.
3. A dashboard for "today", plus any past day, grouped by project and session.
4. All Claude Code sessions and projects on the machine visible, including ones from before install.
5. History outlives Claude Code's own transcript cleanup (30 days by default).

## Non-goals (v1)

- A mod (live side panel inside Claude). Mods only load in Claude Code / the desktop Code tab and could not be built or tried from the chat this was planned in.
- A hosted, phone-reachable dashboard with cloud sync. Designed for, not built (see Later).
- Time tracking or billing accuracy. "Active time" is an estimate.
- Editing or replaying sessions.

## Anti-goals

- A hook that slows Claude down, prints into Claude's context, or breaks a session when it fails.
- Anything leaving the machine without the owner asking. No telemetry, no external requests.
- A dashboard that needs manual logging to be useful.

## What is and is not capturable (verified 2026-12-01)

- **Claude Code sessions** (terminal, IDE, desktop Code tab) are written as JSONL transcripts at `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`. They hold prompts, replies, tool calls, task-list changes, image tool results, cwd, git branch, model, timestamps. Reading them needs no cooperation from Claude. Verified against a real v2.1.333 transcript.
- **Hooks** fire for `SessionStart`, `TaskCreated`, `TaskCompleted`, `Stop`, `SessionEnd` (and more) with `session_id`, `transcript_path`, `cwd` on stdin; `TaskCreated/Completed` add `task_id`, `task_subject`, `task_description`. Plugins ship hooks in `hooks/hooks.json`. Source: code.claude.com/docs/en/hooks.
- **claude.ai chats and Projects** (web/mobile chat) have **no live API** an app can read. The only official route is Settings → Privacy → Export data, which emails a download link. So chats can be imported, not followed live. The export's JSON shape is from memory, not verified.

## Approaches considered

**A. Local app that reads transcripts, plus a thin hooks plugin (chosen, my call).** A zero-dependency Node app reads Claude Code's transcripts for everything (tasks, prompts, files, images) and serves a local dashboard. A small plugin adds hooks for the two things transcripts can't give: a desktop screenshot at the moment a task completes, and saving a session summary before Claude Code deletes the transcript. Trade-off: the dashboard lives on the computer, not the phone. Wins because it is automatic, sees past sessions, keeps client work on the machine, and could be built and tested end to end unattended.

**B. Hooks post every event to a hosted dashboard (Vercel + database + image storage).** Reachable from the phone. Needs accounts and secrets set up, uploads client screenshots to the cloud, sees nothing from before install. Not something to provision without the owner. Natural phase 2 on top of A's store.

**C. A skill only ("log each task as you finish it", end-of-day report).** Depends on Claude remembering; no screenshots unless asked; no dashboard. The owner's existing `daily-dev-report` skill already covers the report half.

**D. A mod.** Ruled out above.

## Design

One repo, `Radiacee/claudehouse`, private **(my call)**. It is both a Claude Code plugin marketplace and the app.

### Parts

- **Plugin `worklog`** (in `plugin/`). Named without "claude" because plugin names that read as Anthropic's are refused or warned. Marketplace name `radiacee`. Install: `/plugin marketplace add Radiacee/claudehouse`, then `/plugin install worklog@radiacee`.
  - Hooks: `SessionStart`, `TaskCreated`, `TaskCompleted`, `Stop`, `SessionEnd`, all `async`, all running `node app/hook.js`.
  - Skills: `/worklog:today` (what did I do today), `/worklog:dashboard` (start and open the dashboard), `/worklog:note` (add a manual entry).
- **App** (in `plugin/app/`, so the installed plugin is self-contained). Node ≥ 18, ES modules, **zero npm dependencies (my call)** — nothing to install, works the same on Windows, macOS, Linux. CLI entry `cli.js`.
- **Dashboard**: plain HTML/CSS/JS served by the app at `http://127.0.0.1:4777` **(my call: port)**.

### Data

Everything lives in `~/.claudehouse/` (override: `CLAUDEHOUSE_HOME`): `config.json`, `sessions/<id>.json` (one summary per session), `events/<date>.jsonl` (hook events), `shots/<date>/<hash>.<ext>`, `notes.jsonl`, `state/`.

A **session summary** is built by streaming a transcript once: project (from cwd), title, model, start/end, turns, tasks, files touched, images. A **turn** is one real user prompt and everything until the next. A **task** is an item from Claude's task list (`TaskCreate`/`TaskUpdate`, and legacy `TodoWrite`). Summaries are rebuilt when the transcript's size or mtime changes and kept when the transcript is gone.

### Screenshots — three sources

1. **From transcripts (automatic).** Every image Claude saw in a session — browser screenshots, Figma screenshots, images read from disk, images the owner pasted — is extracted, de-duplicated by hash, and attached to its turn.
2. **Desktop capture (automatic, my call on defaults).** On `TaskCompleted`, and at the end of a turn at most once every 10 minutes per session, the hook captures the screen with the OS's own tool (macOS `screencapture`, Windows PowerShell, Linux `grim`/`gnome-screenshot`/`scrot`/`import`). Stored locally only. `config.json` → `screenshots.desktop`: `"auto"` (default), `"task"`, `"off"`. Skipped in cloud sessions and when no capture tool exists. Could not be tested on a real screen — the build machine has none.
3. **Manual.** `/worklog:note "text" --shot path`.

### Dashboard

- **Day view** (default: today): totals (sessions, prompts, tasks done, files touched, screenshots, active time); a per-project strip; a timeline of turns, tasks and notes with their screenshots; a gallery of the day's screenshots. Previous/next day, jump to today. Refreshes itself.
- **Projects**: every project seen, with all-time and today counts.
- **Sessions**: every session; opening one shows its turns, tasks, screenshots.
- Responsive down to phone width. Light and dark. All user text rendered as text, never as HTML.

### Other commands

`scan`, `today --md|--json`, `export` (one self-contained HTML folder for a day — the way to view on a phone or share until hosting exists), `import <claude.ai export>` (experimental), `demo`, `doctor`, `up`/`serve`.

### Safety rules for the hook

Never writes to stdout. Always exits 0. Every failure goes to `~/.claudehouse/hook-errors.log`. Screenshot commands are killed after 8 seconds. Server binds to `127.0.0.1` unless told otherwise, rejects unknown `Host` headers and path traversal.

## Constraints

- Node ≥ 18, no dependencies, no build step.
- Must not depend on undocumented transcript fields being present; unknown line types are skipped.
- Works when the plugin directory is copied alone into Claude Code's plugin cache.
- No `bin/` directory in the plugin (plugins with one can't be installed from claude.ai).

## Calls made for the owner (please check)

1. Private repo named `claudehouse` under `Radiacee`.
2. Local-first; phone access via `export` for now.
3. Desktop screenshots on by default, as described.
4. Skill + app now; mod later, from Claude Code.
5. Chats from claude.ai only via export import.
6. Plugin name `worklog`, port 4777, data in `~/.claudehouse`.

## Later

- Phase 2: `sync` to a hosted dashboard on Vercel (owner already uses Vercel) for phone access.
- Page screenshots of a dev URL at task completion (headless Chrome) instead of, or beside, the desktop capture.
- A mod panel showing today's list inside Claude Code.
- Feeding `/worklog:today` into the existing `daily-dev-report` skill.

## Left to the builder

File-internal structure, exact CSS, wording of empty states, markdown layout of `today`, demo content.

## Version 0.2 (2026-12-01, evening)

Asked for: "add some features that is most helpful like filters, research what users needs and implement it, and also add a loading state".

What comparable tools lead with, and what people ask of them: every Claude Code history viewer puts **full-text search** and **filters by project and date** first; work-log and standup tools centre on a **paste-ready daily and weekly summary**; several offer **resuming a session**; usage tools centre on tokens and cost.

Built:

- **Loading state.** A progress bar across the top on every view switch; the old view dims while its replacement loads; a skeleton takes over if a different kind of view takes longer than 150 ms. `aria-busy` is set for screen readers.
- **Day filters.** Text filter (prompts, replies, files, tasks, notes) with highlighted matches; All / Prompts / Tasks / Open tasks / Notes; With screenshots; project. Filters persist from day to day and work in the exported page.
- **Search** across all history (`/api/search`, `cli.js search`), results grouped by day, each opening its day at that entry.
- **Week view** (`/api/range/:from/:to`, `cli.js week`): active time per day, per-project totals, done and still-open tasks.
- **Copy summary** on Day (follows the filters) and Week, as Markdown.
- **Sessions filters**: text, project, time window, sort. Project cards open that project's sessions.
- **Resume command** on a session's page.
- Keyboard: `/`, arrow keys, `t`. Jump-to-date field on the day view.

Left out on purpose **(my call)**: token and cost numbers. The stored summaries do not carry usage, prices change, and `ccusage` covers it; say the word if you want them here.
