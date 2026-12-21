/** report.md: the same facts as report.json, laid out for a person to read. */
import type { ProofReport, TestRun, Verdict } from './reportSchema';

const BADGE: Record<Verdict, string> = {
  VERIFIED: '✅ VERIFIED',
  PARTIAL: '🟡 PARTIAL',
  UNVERIFIED: '🔴 UNVERIFIED',
  FAILED: '❌ FAILED',
};

/**
 * Text from a run (a title, a model's words, a path from the repository) is data, never
 * markup: HTML, links, images, headings and code marks are all made inert.
 */
const inert = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\\`*_[\]!#|~]/g, '\\$&');

const LINE_BREAKS = new RegExp('[\r\n\u2028\u2029]+', 'g');

/** One line of plain text, e.g. a table cell. */
const cell = (text: string) => inert(text.replace(LINE_BREAKS, ' '));

/** Several lines of plain text (the summary). Line breaks stay, markup does not work. */
const block = (text: string) =>
  inert(text.replace(new RegExp('\r\n?|[\u2028\u2029]', 'g'), '\n'))
    .split('\n')
    .join('  \n');

/** Inline code that cannot be closed from inside. */
function code(text: string): string {
  const flat = text.replace(LINE_BREAKS, ' ');
  const longest = Math.max(0, ...(flat.match(/`+/g) ?? []).map((m) => m.length));
  const mark = '`'.repeat(longest + 1);
  return `${mark} ${flat} ${mark}`;
}

/** A fence longer than any run of backticks inside, so the content cannot close it early. */
function fenced(text: string, lang = ''): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${lang}\n${text}\n${fence}`;
}

const money = (usd: number | null) =>
  usd === null ? 'price unknown' : `$${usd.toFixed(4)}`;
const result = (run?: TestRun) =>
  run
    ? `${run.passed ? 'passed' : 'failed'} (exit ${run.exitCode ?? 'none'}) — ${code(run.command)}`
    : 'not run';

export function renderMarkdown(r: ProofReport): string {
  const out: string[] = [];
  out.push(
    `# Proof report`,
    '',
    `## Verdict: ${BADGE[r.verdict]}`,
    '',
    block(r.verdictReason),
    '',
  );
  out.push('## Summary', '', block(r.summary), '');
  out.push('## Requirement', '', fenced(r.requirement, 'text'), '');
  out.push('## Plan and tasks', '');
  out.push(
    '| # | Task | Result | Attempts | Reviewer |',
    '|---|------|--------|----------|----------|',
  );
  r.tasks.forEach((t, i) =>
    out.push(
      `| ${i + 1} | ${cell(t.title)} | ${cell(t.status)} | ${t.attempts} | ${t.reviewer ?? 'n/a'} |`,
    ),
  );
  out.push('');
  for (const t of r.tasks) {
    out.push(`### ${cell(t.title)}`, '');
    out.push(
      `Done when: ${t.doneWhen.length ? t.doneWhen.map(cell).join('; ') : 'n/a'}`,
      '',
    );
    out.push(`- Test run before the code: ${result(t.before)}`);
    out.push(`- Test run after: ${result(t.after)}`);
    for (const x of t.retries) out.push(`- Retry ${x.attempt}: ${cell(x.reason)}`);
    const last = t.after ?? t.before;
    if (last?.outputTail)
      out.push(
        '',
        '<details><summary>Test output (end)</summary>',
        '',
        fenced(last.outputTail),
        '',
        '</details>',
      );
    out.push('');
  }
  out.push('## Files changed', '');
  if (r.files.length === 0) out.push('No file changes were recorded.', '');
  else {
    out.push('| File | Added | Removed |', '|------|-------|---------|');
    for (const f of r.files)
      out.push(`| ${cell(f.path)} | +${f.added} | -${f.removed} |`);
    out.push('');
  }
  out.push('## Test results', '');
  out.push(`- Before (first run): ${result(r.tests.before)}`);
  out.push(`- After (final check of the whole project): ${result(r.tests.after)}`, '');
  out.push('## Warnings', '');
  if (r.warnings.length === 0) out.push('No warnings.');
  for (const w of r.warnings) out.push(`- **${cell(w.kind)}**: ${cell(w.message)}`);
  out.push('', '## Tokens and cost', '');
  out.push('| Role | Model | Tokens | Cost |', '|------|-------|--------|------|');
  for (const u of r.usage.roles)
    out.push(`| ${u.role} | ${cell(u.model)} | ${u.tokens} | ${money(u.costUsd)} |`);
  out.push(
    `| **Total** | | ${r.usage.tokens} | ${money(r.usage.costUsd)}${r.usage.estimated ? ' (estimated)' : ''} |`,
    '',
  );
  out.push('## Timeline', '');
  r.timeline.forEach((line, i) => out.push(`${i + 1}. ${cell(line)}`));
  out.push('', '## Checkpoints and how to restore', '');
  if (r.checkpoints.start)
    out.push(`- Before the run started: ${code(r.checkpoints.start)}`);
  for (const id of r.checkpoints.ids) out.push(`- ${code(id)}`);
  out.push('', block(r.restore), '');
  out.push('## Full diff', '');
  out.push('<details><summary>Show the full diff</summary>', '');
  out.push(r.diff ? fenced(r.diff, 'diff') : 'No diff was available.');
  if (r.diffTruncated) out.push('', '_The diff was cut because it is very long._');
  out.push('', '</details>', '');
  return out.join('\n');
}
