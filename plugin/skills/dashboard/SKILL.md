---
name: dashboard
description: Use when the user wants to open or see the ClaudeHouse dashboard, their work log in the browser, or today's screenshots.
---

# Open the ClaudeHouse dashboard

Run this with the Bash tool:

```bash
node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" up --open
```

It starts the local dashboard in the background if it is not already running, opens the browser, and prints the URL (normally `http://127.0.0.1:4777/`). Give the user that URL.

If it says the port is taken by another program, tell the user and offer to run `node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" serve --port 4778` instead. If this is a cloud or remote session, the browser cannot open on the user's computer; say that the dashboard runs locally and give the URL anyway.
