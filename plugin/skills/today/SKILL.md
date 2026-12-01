---
name: today
description: Use when the user asks what they did today, on another day or this week, for their progress, task list, daily or weekly summary or work log across Claude Code sessions and projects, or to find when they worked on something.
---

# What did I do today

Run this with the Bash tool. If the user named a day, add `--date YYYY-MM-DD` (work out the date from what they said, in their local time).

```bash
node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" today
```

Show the Markdown it prints as is, without rewriting or shortening it. If it prints `No Claude activity recorded for ...`, say so plainly and suggest running `node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" doctor` to check the setup.

If they asked about a week ("this week", "last week"), run `week` instead; `--date` can be any day in that week:

```bash
node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" week
```

If they asked when or where they worked on something, search all history (every word must match):

```bash
node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" search hero mobile
```

Then mention that `/worklog:dashboard` opens the same view with screenshots, filters and search in the browser.
