---
name: today
description: Use when the user asks what they did today (or on another day), for their progress, task list, daily summary or work log across Claude Code sessions and projects.
---

# What did I do today

Run this with the Bash tool. If the user named a day, add `--date YYYY-MM-DD` (work out the date from what they said, in their local time).

```bash
node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" today
```

Show the Markdown it prints as is, without rewriting or shortening it. If it prints `No Claude activity recorded for ...`, say so plainly and suggest running `node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" doctor` to check the setup.

Then mention that `/worklog:dashboard` opens the same day with screenshots in the browser.
