// Markdown summaries of a day or a week, for /worklog:today and the CLI.

const pad = (n) => String(n).padStart(2, '0');

function hhmm(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '--:--' : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function duration(ms) {
  const m = Math.round((Number(ms) || 0) / 60000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

function oneLine(s, max) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function dayMarkdown(day) {
  const empty = !day.timeline.length && !day.shots.length;
  if (empty) return `No Claude activity recorded for ${day.date}.\n`;
  const [y, m, d] = day.date.split('-').map(Number);
  const weekday = new Date(y, m - 1, d, 12).toLocaleDateString('en-US', { weekday: 'long' });
  const t = day.totals;
  const out = [];
  out.push(`# ${weekday}, ${day.date}${day.demo ? ' (demo data)' : ''}`, '');
  out.push(`${duration(t.activeMs)} active, ${plural(t.sessions, 'session')}, ${plural(t.prompts, 'prompt')}, ${t.tasksDone}/${t.tasksTotal} tasks done, ${plural(t.filesTouched, 'file')} changed, ${plural(t.shots, 'screenshot')}.`, '');

  const names = day.projects.map((p) => p.name);
  for (const e of day.timeline) if (e.kind !== 'note' && e.projectName && !names.includes(e.projectName)) names.push(e.projectName);
  for (const name of names) {
    const turns = day.timeline.filter((e) => e.kind === 'turn' && e.projectName === name);
    const tasks = day.timeline.filter((e) => e.kind === 'task' && e.projectName === name);
    if (!turns.length && !tasks.length) continue;
    out.push(`## ${name}`, '');
    for (const e of turns) out.push(`- ${hhmm(e.ts)} ${oneLine(e.prompt, 120)}${e.error ? ' (API error)' : ''}`);
    if (tasks.length) {
      if (turns.length) out.push('');
      out.push('### Tasks', '');
      for (const e of tasks) out.push(`- [${e.status === 'completed' ? 'x' : ' '}] ${oneLine(e.subject, 160)}${e.status === 'in_progress' ? ' (in progress)' : ''}`);
    }
    out.push('');
  }
  const notes = day.timeline.filter((e) => e.kind === 'note');
  if (notes.length) {
    out.push('## Notes', '');
    for (const n of notes) out.push(`- ${hhmm(n.ts)} ${oneLine(n.text, 200)}${n.projectName ? ` (${n.projectName})` : ''}`);
    out.push('');
  }
  out.push(`Screenshots: ${t.shots}`);
  return out.join('\n') + '\n';
}

function longDay(date, opts) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('en-US', opts);
}

/** Markdown for a run of days built by buildRange(): totals, a line per day, per-project sums, tasks done and open. */
export function rangeMarkdown(range) {
  const t = range.totals;
  const title = `Week of ${longDay(range.from, { month: 'short', day: 'numeric' })} to ${longDay(range.to, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  if (!t.activeDays) return `No Claude activity recorded from ${range.from} to ${range.to}.\n`;
  const out = [];
  out.push(`# ${title}${range.demo ? ' (demo data)' : ''}`, '');
  out.push(`${duration(t.activeMs)} active on ${plural(t.activeDays, 'day')}, ${plural(t.sessions, 'session')}, ${plural(t.prompts, 'prompt')}, ${t.tasksDone}/${t.tasksTotal} tasks done, ${plural(t.filesTouched, 'file')} changed, ${plural(t.shots, 'screenshot')}.`, '');
  out.push('## Days', '');
  for (const d of range.days) {
    const label = `${longDay(d.date, { weekday: 'short' })} ${d.date}`;
    out.push(d.prompts || d.tasksTotal || d.shots
      ? `- ${label}: ${duration(d.activeMs)}, ${plural(d.prompts, 'prompt')}, ${d.tasksDone} done${d.projects.length ? ` (${d.projects.map((p) => p.name).join(', ')})` : ''}`
      : `- ${label}: no activity`);
  }
  out.push('', '## Projects', '');
  for (const p of range.projects) out.push(`- ${p.name}: ${duration(p.activeMs)}, ${plural(p.prompts, 'prompt')}, ${p.tasksDone} done, ${plural(p.days, 'day')}`);
  if (range.done.length) {
    out.push('', '## Done', '');
    for (const e of range.done) out.push(`- [x] ${oneLine(e.subject, 160)}${e.projectName ? ` (${e.projectName})` : ''}`);
  }
  if (range.open.length) {
    out.push('', '## Still open', '');
    for (const e of range.open) out.push(`- [ ] ${oneLine(e.subject, 160)}${e.status === 'in_progress' ? ' (in progress)' : ''}${e.projectName ? ` (${e.projectName})` : ''}`);
  }
  if (range.notes.length) {
    out.push('', '## Notes', '');
    for (const n of range.notes) out.push(`- ${n.date} ${oneLine(n.text, 200)}${n.projectName ? ` (${n.projectName})` : ''}`);
  }
  return out.join('\n') + '\n';
}
