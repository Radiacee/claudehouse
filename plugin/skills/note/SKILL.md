---
name: note
description: Use when the user wants to add a manual entry, a note, or a screenshot or image to today's ClaudeHouse work log.
---

# Add a note to the work log

Run this with the Bash tool, putting the user's note text in quotes:

```bash
node "${CLAUDE_PLUGIN_ROOT}/app/cli.js" note "<text>"
```

Options:

- `--shot <path>` attaches an image file (png, jpg, webp, gif or svg) that is on this computer.
- `--project <name>` files the note under a project, for example the current folder's name.

Confirm in one line what was added. The note shows on today's dashboard (`/worklog:dashboard`).
