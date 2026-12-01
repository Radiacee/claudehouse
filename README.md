# ClaudeHouse

ClaudeHouse keeps a work log of everything you do with Claude Code (every prompt, task and screenshot, across all your sessions and projects) and shows it on a dashboard on your own computer. At the end of the day you open it and see what you made.

It has two parts: the **worklog** plugin for Claude Code, and a small local app that reads Claude Code's own session files. Nothing to install from npm, nothing leaves your computer.

## Install

In Claude Code:

```
/plugin marketplace add Radiacee/claudehouse
/plugin install worklog@radiacee
```

Restart Claude Code, then open the dashboard:

```
/worklog:dashboard
```

It opens `http://127.0.0.1:4777/` in your browser. You need Node.js 18 or newer on your computer (check with `node -v`).

### Check it is recording

After one normal Claude Code session, run `node plugin/app/cli.js doctor` (or ask Claude to). "Last hook event" should show a recent time. If it says no hook events yet, the plugin is not enabled or `node` is not on the path Claude Code uses. The dashboard still shows your sessions either way, because those come from Claude Code's own session files; only desktop captures and long-term history depend on the hooks.

## Using the dashboard

- **Day** is the timeline of one day. The filter bar narrows it: type a word (it looks in prompts, replies, changed files, tasks and notes), pick Prompts, Tasks, Open tasks or Notes, switch on "With screenshots", or pick a project. Filters stay on while you step from day to day. **Copy summary** copies what is showing as Markdown, so filtering to one project gives you an update for that client.
- **Week** shows Monday to Sunday: active time per day, totals per project, what got done and what is still open. Pick a bar to open that day. **Copy summary** copies the week as Markdown.
- **Projects** lists every project; a card opens that project's sessions.
- **Sessions** can be filtered by text, project and time, and sorted. A session's page shows the command to pick it up again in Claude Code (`claude --resume …`).
- **Search** looks through everything, on every day. All the words you type must appear; a result opens its day at that entry.
- A thin bar across the top shows that a view is loading, and a placeholder layout appears if it takes a moment.

Keyboard: `/` opens search, the left and right arrow keys step through days (or weeks), `t` jumps back to today, `Esc` clears a filter box or closes a screenshot.

## What gets recorded, and from where

| What | Where it comes from |
| --- | --- |
| Sessions, prompts, Claude's replies, tools used, files changed | Claude Code's session files in `~/.claude/projects/` (read, never changed) |
| Tasks and to-do lists (done or open) | The same session files (Claude's task list) |
| Screenshots | See below |
| Session start/end, task created/completed | The plugin's hooks |
| Your own notes | `/worklog:note` or the "Add a note" box on the dashboard |

Sessions from before you installed the plugin show up too, as long as Claude Code still has their files. A **turn** is one prompt you typed and everything Claude did until your next prompt. "Active time" is an estimate (each turn's duration, capped at 30 minutes), not a timesheet.

## Screenshots

Screenshots come from three places:

1. **Images Claude saw.** Browser screenshots (Claude in Chrome, Playwright), Figma and Webflow snapshots, images Claude read from disk, and images you pasted into a prompt. They are taken out of the session files automatically and attached to the turn they belong to.
2. **Desktop captures.** When Claude completes a task, and at the end of a turn at most once every 10 minutes per session, the plugin takes a screenshot of your screen with your system's own tool (`screencapture` on macOS, PowerShell on Windows, `grim`, `gnome-screenshot`, `scrot` or `import` on Linux). These stay on your computer.
   - **macOS:** the first capture needs Screen Recording permission for your terminal app (System Settings, Privacy & Security, Screen Recording). Without it you get only the desktop wallpaper.
   - Skipped automatically in cloud sessions and when no capture tool is available.
3. **Manual.** `/worklog:note "Client approved the hero" --shot ~/Desktop/hero.png`

To change desktop captures, create or edit `~/.claudehouse/config.json`:

```json
{ "screenshots": { "desktop": "off" } }
```

`"auto"` (default) captures on task completion and at the end of turns, `"task"` only on task completion, `"off"` never. `"fromTranscripts": false` stops taking images out of session files.

## Commands

Inside Claude Code:

| Command | What it does |
| --- | --- |
| `/worklog:today` | Prints today's work as a Markdown summary (ask for another day, "this week", or to find something) |
| `/worklog:dashboard` | Starts the dashboard if needed and opens it |
| `/worklog:note` | Adds a note, optionally with an image |

In a terminal (from this repository, or the plugin's folder):

| Command | What it does |
| --- | --- |
| `node plugin/app/cli.js up --open` | Start the dashboard in the background and open it |
| `node plugin/app/cli.js serve [--port N]` | Run the dashboard in this terminal (`npm start` does the same with `--open`) |
| `node plugin/app/cli.js today [--date 2026-12-01] [--json]` | Print a day as Markdown or JSON |
| `node plugin/app/cli.js week [--date 2026-12-01] [--json]` | Print the Monday-to-Sunday week containing that day |
| `node plugin/app/cli.js search <words>  [--project name] [--json]` | Find prompts, replies, files, tasks and notes in all history |
| `node plugin/app/cli.js scan [--force]` | Re-read all Claude Code session files |
| `node plugin/app/cli.js note "text" [--shot file] [--project name]` | Add a note |
| `node plugin/app/cli.js export [--date D] [--out DIR]` | Save one day as a folder you can open anywhere |
| `node plugin/app/cli.js import <folder>` | Import a claude.ai data export (experimental) |
| `node plugin/app/cli.js demo` | Create demo data in a temporary folder and print how to view it |
| `node plugin/app/cli.js doctor` | Check the setup: folders, sessions found, last hook event, screenshot tool, dashboard |

## Viewing on your phone

The dashboard only listens on your own computer. To look at a day on your phone, export it:

```
node plugin/app/cli.js export --date 2026-12-01
```

This writes `claudehouse-2026-12-01/` with an `index.html` and a `shots/` folder. The exported page keeps the day's filter bar and Copy summary; Week, Search, Projects and Sessions need the running dashboard. Open the HTML file in any browser, or put the folder in iCloud Drive, Google Drive or Dropbox and open it on the phone. It works offline.

## Importing claude.ai chats (experimental)

Chats on claude.ai (web and mobile) are not stored on your computer and there is no live connection to them. You can import them from a data export:

1. On claude.ai, go to Settings, Privacy, Export data. You get an email with a download link.
2. Unzip the download.
3. Run `node plugin/app/cli.js import <unzipped folder>`.

Chats appear as sessions marked `claude.ai`, grouped under their Project name (or "Claude chats"). The export format is not documented, so this may break if it changes.

## Privacy

- Everything stays on your computer, in `~/.claudehouse/`. Nothing is uploaded and the app makes no network requests.
- The dashboard binds to `127.0.0.1` and refuses requests that do not come to a local address.
- The dashboard and exports show your prompts, Claude's replies and screenshots, which may include client work or anything that was on your screen. Share exports deliberately.

## Limits

- No live sync of claude.ai chats; import an export instead.
- No side panel inside Claude Code yet; the dashboard is a browser page.
- No token or cost numbers. Other tools (for example `ccusage`) already do that well from the same session files.
- Search is plain word matching over the saved summaries (prompts are kept up to 2,000 characters, replies only their final text), not a full-text index of every transcript line.
- Claude Code deletes old session files (after 30 days by default). ClaudeHouse keeps its own summary of each session, so the history stays, but sessions deleted before you installed ClaudeHouse cannot be recovered.
- Not yet tried on a real setup: the hooks firing inside a signed-in Claude Code session, desktop capture on a real screen (macOS, Windows or Linux), and Windows in general. All of it was built and tested on a Linux machine with no screen and no Claude sign-in. Run `doctor` after your first session to confirm.
- The plugin version is pinned in `plugin/.claude-plugin/plugin.json`. After changing the code, raise `version` there or Claude Code keeps using the installed copy.

## Uninstall and data

```
/plugin uninstall worklog@radiacee
```

Your log stays in `~/.claudehouse/` until you delete that folder. Set `CLAUDEHOUSE_HOME` to keep the data somewhere else, and `CLAUDE_CONFIG_DIR` if your Claude Code folder is not `~/.claude`. Hook problems are written to `~/.claudehouse/hook-errors.log`; they never interrupt Claude.

## Development

```
npm test                                                   # unit and integration tests (Node's built-in runner)
NODE_PATH=$(npm root -g) node test/e2e/browser-check.mjs   # real-browser check (needs Playwright and Chrome)
npm run demo                                               # demo data for trying the dashboard
```

No dependencies and no build step. The plugin lives in `plugin/`; everything it runs is in `plugin/app/`.
