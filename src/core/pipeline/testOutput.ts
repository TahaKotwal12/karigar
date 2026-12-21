/**
 * Reads the summary line of common test runners. Best effort only: a report is
 * never trusted over the exit code (see verify.ts), it is extra detail for people.
 */

export interface TestCounts {
  format: 'vitest/jest' | 'pytest' | 'go test' | 'cargo test' | 'node:test' | 'unittest';
  passed: number;
  failed: number;
  skipped: number;
  total: number;
}

// Colour and cursor codes sit inside summary lines on some terminals.
const ANSI = /\u001b(\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(\u0007|\u001b\\)|[@-_])/g;
/** Summaries are at the end; looking further back only invites noise and cost. */
const WINDOW = 100_000;
/** Longer lines are data dumps, not summaries; skipping them also keeps matching fast. */
const MAX_LINE = 500;

function numbers(text: string): Map<string, number> {
  const found = new Map<string, number>();
  for (const match of text.matchAll(/(\d{1,9})\s+([a-z]+)/gi)) {
    const word = (match[2] ?? '').toLowerCase();
    found.set(word, Number(match[1]));
  }
  return found;
}

function counts(
  format: TestCounts['format'],
  parts: { passed: number; failed: number; skipped: number; total?: number },
): TestCounts {
  const sum = parts.passed + parts.failed + parts.skipped;
  return { format, ...parts, total: parts.total ?? sum };
}

function vitestOrJest(text: string): TestCounts | undefined {
  // The last one counts: a test may print its own look-alike line earlier.
  const line = [...text.matchAll(/^[ \t]*Tests:?[ \t]+(\S[^\n]*)$/gm)].at(-1)?.[1];
  if (!line) return undefined;
  const found = numbers(line);
  const passed = found.get('passed') ?? 0;
  const failed = found.get('failed') ?? 0;
  const skipped = (found.get('skipped') ?? 0) + (found.get('todo') ?? 0);
  const named = ['passed', 'failed', 'skipped', 'todo', 'total'];
  if (!named.some((word) => found.has(word))) return undefined;
  // vitest ends with "(8)", jest says "8 total".
  const bracket = /\((\d{1,9})\)\s*$/.exec(line)?.[1];
  const total = found.get('total') ?? (bracket ? Number(bracket) : undefined);
  return counts('vitest/jest', { passed, failed, skipped, total });
}

function pytest(text: string): TestCounts | undefined {
  const lines = text
    .split('\n')
    .filter((l) => /\b\d{1,9}\s+(passed|failed|error|skipped)/.test(l));
  const line = lines.filter((l) => /\bin\s+[\d.]+\s*s/.test(l)).at(-1);
  if (!line) return undefined;
  const found = numbers(line);
  const passed = found.get('passed') ?? 0;
  const failed =
    (found.get('failed') ?? 0) + (found.get('error') ?? 0) + (found.get('errors') ?? 0);
  const skipped = found.get('skipped') ?? 0;
  if (passed + failed + skipped === 0) return undefined;
  return counts('pytest', { passed, failed, skipped });
}

function goTest(text: string): TestCounts | undefined {
  const matches = [...text.matchAll(/^--- (PASS|FAIL|SKIP): /gm)];
  if (matches.length === 0) return undefined;
  const count = (kind: string) => matches.filter((m) => m[1] === kind).length;
  return counts('go test', {
    passed: count('PASS'),
    failed: count('FAIL'),
    skipped: count('SKIP'),
  });
}

function cargoTest(text: string): TestCounts | undefined {
  const lines = [...text.matchAll(/^test result: [^\n]*$/gm)];
  if (lines.length === 0) return undefined;
  const total = { passed: 0, failed: 0, skipped: 0 };
  for (const [line] of lines) {
    const found = numbers(line);
    total.passed += found.get('passed') ?? 0;
    total.failed += found.get('failed') ?? 0;
    total.skipped += found.get('ignored') ?? 0;
  }
  return counts('cargo test', total);
}

/**
 * A test file that could not be loaded, or a setup that crashed, is not a failing
 * test. When nothing else failed there are no honest numbers to give, and the run
 * counts as broken.
 */
const onlyLoading = (failed: number, loadFailures: number) =>
  loadFailures > 0 && failed <= loadFailures;

/**
 * Node lists a file that did not load as a failed test. Only what it prints under
 * the name tells it apart: a group or test may well be called "utils.js".
 */
const NODE_LOAD_FAILURE = [
  /^✖ (.+) \([\d.]+ms\)\n {2}'test failed'$/gm,
  /^not ok \d+ - (.+)\n {2}---\n(?: {2}(?!\.\.\.).*\n)*? {2}exitCode: /gm,
];

/** Node's runner, in its "spec" (ℹ) or "tap" (#) form. */
function nodeTest(text: string): TestCounts | undefined {
  // The last one counts: what a test prints comes before the summary.
  const last = (word: string) => {
    const lines = [...text.matchAll(new RegExp(`^(?:#|ℹ) ${word} (\\d{1,9})$`, 'gm'))];
    const found = lines.at(-1)?.[1];
    return found === undefined ? undefined : Number(found);
  };
  const [total, passed, fail] = [last('tests'), last('pass'), last('fail')];
  if (total === undefined || passed === undefined || fail === undefined) return undefined;
  const failed = fail + (last('cancelled') ?? 0);
  const skipped = (last('skipped') ?? 0) + (last('todo') ?? 0);
  const unloaded = NODE_LOAD_FAILURE.flatMap((shape) => [...text.matchAll(shape)]);
  if (onlyLoading(failed, new Set(unloaded.map((m) => m[1])).size)) return undefined;
  return counts('node:test', { passed, failed, skipped, total });
}

function unittest(text: string): TestCounts | undefined {
  // pytest shows what its tests printed, which may be a unittest run of their own.
  if (/^=+ .*\bin [\d.]+s.*=+$/m.test(text)) return undefined;
  const run = [...text.matchAll(/^Ran (\d{1,9}) tests? in [\d.]+s$/gm)].at(-1);
  if (!run) return undefined;
  const after = text.slice(run.index + run[0].length);
  const verdict = /^(?:OK|FAILED|NO TESTS RAN)(?: \(([^)\n]*)\))?$/m.exec(after);
  if (!verdict) return undefined;
  const detail = verdict[1] ?? '';
  const of = (name: string) =>
    Number(new RegExp(`(?:^|, )${name}=(\\d{1,9})`).exec(detail)?.[1] ?? 0);
  const failed = of('failures') + of('errors') + of('unexpected successes');
  const skipped = of('skipped');
  const loading = text.match(
    /^ERROR: (?:.*\(unittest\.loader\._FailedTest|setUp(?:Class|Module) \()/gm,
  );
  if (onlyLoading(failed, loading?.length ?? 0)) return undefined;
  // Subtests can fail more often than the number of tests that ran.
  const total = Math.max(Number(run[1]), failed + skipped);
  return counts('unittest', {
    passed: total - failed - skipped,
    failed,
    skipped,
    total,
  });
}

export function parseTestOutput(output: string): TestCounts | undefined {
  const text = output
    .slice(-WINDOW)
    .replace(ANSI, '')
    .split(/\r?\n/)
    .filter((line) => line.length <= MAX_LINE)
    .join('\n');
  const readers = [cargoTest, goTest, vitestOrJest, nodeTest, unittest, pytest];
  for (const read of readers) {
    const found = read(text);
    if (found) return found;
  }
  return undefined;
}
