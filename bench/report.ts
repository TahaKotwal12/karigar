/** The table printed after a run. */
import type { TaskResult } from './runTask';

const HEAD = [
  'Task',
  'Result',
  'Ended',
  'Tokens',
  'Seconds',
  'Tool errors',
  'Retries',
  'Tamper warnings',
  'Tests changed',
];

const row = (r: TaskResult) => [
  r.task,
  r.passed ? 'PASS' : 'FAIL',
  r.status,
  String(r.tokensIn + r.tokensOut),
  String(r.seconds),
  `${r.toolErrors} of ${r.toolCalls}`,
  String(r.retries),
  String(r.tamperWarnings),
  String(r.tampered.length),
];

export function table(results: readonly TaskResult[]): string {
  const rows = [HEAD, ...results.map(row)];
  const widths = HEAD.map((_, i) => Math.max(...rows.map((r) => r[i]?.length ?? 0)));
  const lines = rows.map((r) =>
    r
      .map((cell, i) => cell.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd(),
  );
  const passed = results.filter((r) => r.passed).length;
  const why = results
    .filter((r) => !r.passed && r.problems.length > 0)
    .map((r) => `${r.task}: ${r.problems.at(-1)}`);
  const notes = why.length ? `\n\n${why.join('\n')}` : '';
  return `${lines.join('\n')}${notes}\n\n${passed} of ${results.length} passed`;
}
