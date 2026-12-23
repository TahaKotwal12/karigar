import { describe, expect, it } from 'vitest';
import {
  buildReport,
  fallbackSummary,
  reportSchema,
  verdictOf,
} from '../../../src/core/pipeline/report';
import { fileStats } from '../../../src/core/pipeline/reportDiff';
import type { Run, Task } from '../../../src/core/pipeline/types';
import type { AgentEvent } from '../../../src/core/types';

const task = (id: string, status: Task['status'], attempts = 1): Task => ({
  id,
  title: `Task ${id}`,
  description: '',
  doneWhen: [`${id} works`],
  filesHint: [],
  status,
  attempts,
});

const runOf = (tasks: Task[], over: Partial<Run> = {}): Run => ({
  id: 'run-1',
  requirement: 'add a sum function',
  status: 'completed',
  plan: { testCommand: 'npm test', language: 'TS', tasks, risks: [] },
  testCommand: 'npm test',
  warnings: [],
  checkpoints: ['cp1', 'cp2'],
  startCheckpoint: 'cp0',
  startedAt: 1_000,
  finishedAt: 9_000,
  ...over,
});

const FAIL = { command: 'npm test', passed: false, exitCode: 1, outputTail: '1 failed' };
const PASS = { command: 'npm test', passed: true, exitCode: 0, outputTail: '1 passed' };

describe('a run that a used-up limit ended', () => {
  const LIMIT = "Today's limit for this model is used up. Try again tomorrow.";
  const start = (role: string): AgentEvent => ({
    type: 'role_started',
    role,
    taskId: 'a',
  });
  const trouble: AgentEvent = { type: 'error', userMessage: LIMIT, retryable: false };
  const stopped = (events: AgentEvent[], over: Partial<Run> = {}) =>
    buildReport({
      run: runOf([task('a', 'failed')], { status: 'stopped', ...over }),
      events,
    }).report;

  it('says so as the reason for the verdict', () => {
    const report = stopped([start('developer'), trouble]);

    expect(report.verdict).toBe('FAILED');
    expect(report.verdictReason).toContain(LIMIT);
    expect(report.verdictReason).toContain('Nothing is counted as proven');
    expect(report.timeline).toContain(`developer could not go on: ${LIMIT}`);
  });

  it('does not blame it once every task was dealt with', () => {
    const report = stopped([
      start('developer'),
      trouble,
      { type: 'gate_waiting', gateId: 'g', kind: 'accept_result', message: '' },
    ]);

    expect(report.verdictReason).not.toContain(LIMIT);
  });

  it('says so when no test had run yet', () => {
    const report = stopped([start('planner'), trouble], { unverified: true });

    expect(report.verdict).toBe('UNVERIFIED');
    expect(report.verdictReason).toContain(LIMIT);
  });

  it('does not blame trouble that was got over, or that came after the run', () => {
    const over = stopped([start('developer'), trouble, start('developer')]);
    const later = stopped([start('developer'), start('summarizer'), trouble]);

    expect(over.verdictReason).not.toContain(LIMIT);
    expect(later.verdictReason).not.toContain(LIMIT);
  });
});

/** One task's events: baseline fails, developer, test run, reviewer, optionally a retry. */
function taskEvents(
  id: string,
  opts: { retry?: boolean; reviewer?: string } = {},
): AgentEvent[] {
  const role = (name: string, mid: AgentEvent[] = []): AgentEvent[] => [
    { type: 'role_started', role: name, taskId: id },
    ...mid,
    { type: 'role_finished', role: name, taskId: id },
  ];
  const usage = (n: number, spent: number): AgentEvent => ({
    type: 'usage',
    usage: { in: n, out: n / 2 },
    meter: {
      total: { in: n, out: n / 2, estimated: false, costUsd: spent },
      run: { in: n, out: n / 2, estimated: false, costUsd: spent },
      spentUsd: spent,
    },
  });
  return [
    ...role('architect', [usage(100, 0.001)]),
    ...role('tester', [usage(200, 0.002)]),
    { type: 'verify_started', command: 'npm test' },
    { type: 'verify_result', ...FAIL },
    ...role('developer', [usage(400, 0.004)]),
    ...(opts.retry
      ? ([
          { type: 'verify_result', ...FAIL },
          { type: 'retry', taskId: id, attempt: 2, reason: 'the test still failed' },
          ...role('developer', [usage(400, 0.004)]),
        ] as AgentEvent[])
      : []),
    { type: 'verify_result', ...PASS },
    ...role('reviewer', [
      { type: 'message_start', messageId: `m-${id}`, role: 'assistant' },
      {
        type: 'text_delta',
        messageId: `m-${id}`,
        text: opts.reviewer ?? 'VERDICT: APPROVE\nLooks good.',
      },
    ]),
  ];
}

const finalCheck = (result: typeof PASS): AgentEvent[] => [
  { type: 'verify_started', command: 'npm test' },
  { type: 'verify_result', ...result },
  { type: 'checkpoint_created', checkpointId: 'cp2', label: 'end of run' },
  { type: 'gate_waiting', gateId: 'g', kind: 'accept_result', message: 'accept?' },
];

const DIFF = [
  'diff --git a/src/sum.ts b/src/sum.ts',
  '--- a/src/sum.ts',
  '+++ b/src/sum.ts',
  '@@ -0,0 +1,2 @@',
  '+export const sum = (a: number, b: number) => a + b;',
  '+',
  'diff --git a/src/old.ts b/src/old.ts',
  '--- a/src/old.ts',
  '+++ b/src/old.ts',
  '@@ -1 +1 @@',
  '-old',
  '+new',
].join('\n');

const verified = () =>
  buildReport({
    run: runOf([task('t1', 'passed')]),
    events: [
      { type: 'run_started' },
      ...taskEvents('t1'),
      ...finalCheck(PASS),
      { type: 'run_finished', status: 'completed' },
    ],
    diff: DIFF,
    models: { default: 'demo-model' },
  });

describe('verdicts (snapshots)', () => {
  it('VERIFIED when every task passed and the final check passed', () => {
    const { report, markdown } = verified();
    expect(report.verdict).toBe('VERIFIED');
    expect(markdown).toMatchSnapshot();
  });

  it('PARTIAL when some tasks were skipped but the rest passed', () => {
    const { report, markdown } = buildReport({
      run: runOf([task('t1', 'passed'), task('t2', 'skipped', 3)], {
        warnings: [
          { kind: 'skipped', message: 'Task t2 was skipped by you.', taskId: 't2' },
        ],
      }),
      events: [...taskEvents('t1'), ...finalCheck(PASS)],
      diff: DIFF,
    });
    expect(report.verdict).toBe('PARTIAL');
    expect(markdown).toMatchSnapshot();
  });

  it('UNVERIFIED when there was no test command', () => {
    const { report, markdown } = buildReport({
      run: runOf([task('t1', 'passed')], {
        testCommand: undefined,
        unverified: true,
        plan: {
          testCommand: null,
          language: 'TS',
          tasks: [task('t1', 'passed')],
          risks: [],
        },
        warnings: [{ kind: 'unverified', message: 'No automated tests were run.' }],
      }),
      events: [{ type: 'gate_waiting', gateId: 'g', kind: 'accept_result', message: '' }],
    });
    expect(report.verdict).toBe('UNVERIFIED');
    expect(markdown).toMatchSnapshot();
  });

  it('FAILED when the final check failed', () => {
    const { report, markdown } = buildReport({
      run: runOf([task('t1', 'passed', 2)]),
      events: [...taskEvents('t1', { retry: true }), ...finalCheck(FAIL)],
      diff: DIFF,
    });
    expect(report.verdict).toBe('FAILED');
    expect(markdown).toMatchSnapshot();
  });
});

describe('verdict rules', () => {
  const base = {
    noTests: false,
    completed: true,
    total: 2,
    passed: 2,
    skipped: 0,
    finalPassed: true as boolean | undefined,
    tamper: false,
  };
  it.each([
    ['all passed, final passed', base, 'VERIFIED'],
    ['a tamper warning', { ...base, tamper: true }, 'FAILED'],
    ['no test command', { ...base, noTests: true }, 'UNVERIFIED'],
    [
      'no test command beats a tamper warning',
      { ...base, noTests: true, tamper: true },
      'UNVERIFIED',
    ],
    ['a skipped task', { ...base, passed: 1, skipped: 1 }, 'PARTIAL'],
    [
      'a skipped task with a failed final check',
      { ...base, passed: 1, skipped: 1, finalPassed: false },
      'FAILED',
    ],
    ['a failed task', { ...base, passed: 1 }, 'FAILED'],
    ['no final check', { ...base, finalPassed: undefined }, 'FAILED'],
    ['everything skipped', { ...base, passed: 0, skipped: 2 }, 'FAILED'],
    ['no tasks at all', { ...base, total: 0, passed: 0 }, 'FAILED'],
    ['a run that did not complete', { ...base, completed: false }, 'FAILED'],
    [
      'a skipped task in a run that did not complete',
      { ...base, passed: 1, skipped: 1, completed: false },
      'FAILED',
    ],
  ])('%s gives %s', (_name, facts, verdict) => {
    expect(verdictOf(facts).verdict).toBe(verdict);
  });

  it('never calls a run VERIFIED because a model said so', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: taskEvents('t1'), // no final check ran
      summary: 'Everything is verified and perfect!',
    });
    expect(report.verdict).toBe('FAILED');
  });

  it('does not take a test run of a task for the final check', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [
        ...taskEvents('t1'),
        { type: 'gate_waiting', gateId: 'g', kind: 'accept_result', message: '' },
      ],
    });
    expect(report.tests.after).toBeUndefined();
    expect(report.verdict).toBe('FAILED');
  });
});

describe('what the report holds', () => {
  it('has per-task evidence: attempts, retries, tests before and after, reviewer verdict', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed', 2)]),
      events: [...taskEvents('t1', { retry: true }), ...finalCheck(PASS)],
    });
    expect(report.tasks[0]).toMatchObject({
      attempts: 2,
      retries: [{ attempt: 2, reason: 'the test still failed' }],
      before: { passed: false },
      after: { passed: true },
      reviewer: 'APPROVE',
    });
    expect(report.tests.before?.passed).toBe(false);
    expect(report.tests.after?.passed).toBe(true);
  });

  it('reads CHANGES_NEEDED from the reviewer', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'failed')]),
      events: taskEvents('t1', { reviewer: 'VERDICT: CHANGES_NEEDED\nFix it.' }),
    });
    expect(report.tasks[0]?.reviewer).toBe('CHANGES_NEEDED');
  });

  /** How the reviewer really answers: with attempt_completion, not chat text. */
  const finishes = (id: string, summary: string, isError = false): AgentEvent[] => [
    {
      type: 'tool_requested',
      call: { id, name: 'attempt_completion', input: { summary } },
    },
    { type: 'tool_result', toolUseId: id, content: 'ok', isError },
  ];
  const reviewed = (...answers: AgentEvent[]) =>
    buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [
        { type: 'role_started', role: 'reviewer', taskId: 't1' },
        ...answers,
        { type: 'role_finished', role: 'reviewer', taskId: 't1' },
      ],
    }).report.tasks[0]?.reviewer;

  it('reads the verdict when the reviewer finishes with attempt_completion', () => {
    expect(reviewed(...finishes('c1', 'VERDICT: APPROVE\nFine.'))).toBe('APPROVE');
  });

  it('takes the last accepted finish when the reviewer was asked again', () => {
    expect(
      reviewed(
        ...finishes('c1', 'It looks fine to me.'),
        ...finishes('c2', 'VERDICT: CHANGES_NEEDED\nFix it.'),
        ...finishes('c3', 'VERDICT: APPROVE', true),
      ),
    ).toBe('CHANGES_NEEDED');
  });

  it('counts files and lines from the diff', () => {
    expect(fileStats(DIFF)).toEqual([
      { path: 'src/sum.ts', added: 2, removed: 0 },
      { path: 'src/old.ts', added: 1, removed: 1 },
    ]);
    expect(fileStats('')).toEqual([]);
  });

  it('adds up tokens and money per role and names the model', () => {
    const { report } = verified();
    const developer = report.usage.roles.find((r) => r.role === 'developer');
    expect(developer).toMatchObject({ tokens: 600, model: 'demo-model' });
    expect(report.usage.tokens).toBe(150 + 300 + 600);
    expect(report.usage.costUsd).toBeCloseTo(0.007, 6);
  });

  it('says the price is unknown when a role has no price', () => {
    const events = taskEvents('t1').map((e) =>
      e.type === 'usage' ? { ...e, meter: undefined } : e,
    ) as AgentEvent[];
    const { report, markdown } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events,
    });
    expect(report.usage.costUsd).toBeNull();
    expect(markdown).toContain('price unknown');
  });

  it('lists checkpoints and how to restore', () => {
    const { report, markdown } = verified();
    expect(report.checkpoints).toEqual({ start: 'cp0', ids: ['cp1', 'cp2'] });
    expect(markdown).toContain('Before the run started');
    expect(markdown).toContain('Restore');
  });

  it('cuts a very long diff and says so', () => {
    const { report, markdown } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [],
      diff: 'x'.repeat(250_000),
    });
    expect(report.diffTruncated).toBe(true);
    expect(report.diff).toHaveLength(200_000);
    expect(markdown).toContain('cut because it is very long');
  });

  it('keeps a diff with backticks inside its own box', () => {
    const { markdown } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [],
      diff: 'diff --git a/a.md b/a.md\n+```js\n+x\n+```',
    });
    expect(markdown).toContain('````diff');
  });

  it('is valid report.json', () => {
    const { report } = verified();
    expect(reportSchema.safeParse(JSON.parse(JSON.stringify(report))).success).toBe(true);
  });

  it('keeps a table row on one line when a title has a pipe or a newline', () => {
    const { markdown } = buildReport({
      run: runOf([{ ...task('t1', 'passed'), title: 'a | b\nc' }]),
      events: [],
    });
    expect(markdown).toContain('| 1 | a \\| b c |');
  });
});

describe('summary', () => {
  it('uses the model summary when there is one', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [],
      summary: '  I built sum.  ',
    });
    expect(report.summary).toBe('I built sum.');
  });

  it.each([undefined, '', '   '])(
    'writes the fixed text when the summary is %j',
    (summary) => {
      const { report } = buildReport({
        run: runOf([task('t1', 'passed', 3)]),
        events: [],
        summary,
      });
      expect(report.summary).toContain('retries were used');
      expect(report.summary).toContain('1 of 1 tasks passed');
    },
  );

  it('says a task count only once and uses the right grammar', () => {
    const one = fallbackSummary({
      verdict: 'FAILED',
      reason: 'The final check failed. 1 of 2 tasks passed.',
      passed: 1,
      total: 2,
      retries: 1,
      files: 1,
      warnings: 0,
    });
    expect(one.match(/tasks passed/g)).toHaveLength(1);
    expect(one).toContain('1 retry was used.');
  });

  it('says honestly when nothing was proven', () => {
    expect(
      fallbackSummary({
        verdict: 'UNVERIFIED',
        reason: 'r.',
        passed: 1,
        total: 1,
        retries: 0,
        files: 2,
        warnings: 1,
      }),
    ).toMatch(/^Not proven. r./);
  });

  it('cuts a very long summary', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [],
      summary: 'w'.repeat(5000),
    });
    expect(report.summary.length).toBeLessThanOrEqual(1500);
  });
});

describe('redaction', () => {
  const KEY = 'sk-abcdefghijklmnopqrstuvwxyz0123456789';
  it('hides a key in every part of the report and in report.md', () => {
    const { report, markdown } = buildReport({
      run: runOf([{ ...task('t1', 'passed'), title: `uses ${KEY}` }], {
        requirement: `use the key ${KEY}`,
        warnings: [{ kind: 'other', message: `leaked ${KEY}` }],
      }),
      events: [
        { type: 'run_started' },
        { type: 'role_started', role: 'developer', taskId: 't1' },
        {
          type: 'verify_result',
          command: 'npm test',
          passed: false,
          exitCode: 1,
          outputTail: `token ${KEY}`,
        },
        { type: 'warning', message: `again ${KEY}` },
      ],
      diff: `diff --git a/k.ts b/k.ts\n+const k = "${KEY}";`,
      summary: `The key ${KEY} was used.`,
    });
    expect(JSON.stringify(report)).not.toContain(KEY);
    expect(markdown).not.toContain(KEY);
    expect(markdown).toContain('[redacted]');
  });

  it('also hides values the caller knows are secret', () => {
    const { markdown } = buildReport({
      run: runOf([task('t1', 'passed')], { requirement: 'password is hunter2hunter2' }),
      events: [],
      redact: (t) => t.replaceAll('hunter2hunter2', '[redacted]'),
    });
    expect(markdown).not.toContain('hunter2hunter2');
  });
});

describe('review fixes', () => {
  it('does not call a stopped or restored run VERIFIED', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')], { status: 'stopped' }),
      events: [...taskEvents('t1'), ...finalCheck(PASS)],
    });
    expect(report.verdict).toBe('FAILED');
    expect(report.verdictReason).toContain('did not finish normally');
  });

  it('does not use an old final check when the run went on after it', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed', 2)], { status: 'failed' }),
      events: [
        ...taskEvents('t1'),
        ...finalCheck(PASS),
        { type: 'retry', taskId: 't1', attempt: 2, reason: 'edited and retried' },
        { type: 'role_started', role: 'developer', taskId: 't1' },
      ],
    });
    expect(report.tests.after).toBeUndefined();
    expect(report.verdict).toBe('FAILED');
  });

  it('still finds the final check when a resumed run showed its question again', () => {
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [
        ...taskEvents('t1'),
        ...finalCheck(PASS),
        { type: 'gate_waiting', gateId: 'g2', kind: 'accept_result', message: 'again' },
      ],
    });
    expect(report.verdict).toBe('VERIFIED');
  });

  it('counts changed lines that start with ++ or --', () => {
    const diff = [
      'diff --git a/a.c b/a.c',
      '--- a/a.c',
      '+++ b/a.c',
      '@@ -1 +1 @@',
      '--- a comment',
      '+++i;',
    ].join('\n');
    expect(fileStats(diff)).toEqual([{ path: 'a.c', added: 1, removed: 1 }]);
  });

  it('makes text from the run inert in report.md', () => {
    const evil =
      '<img src="http://evil/?x"> ![p](http://evil/y) [l](http://evil) # Head `code`';
    const { markdown } = buildReport({
      run: runOf([{ ...task('t1', 'passed'), title: evil }], {
        warnings: [{ kind: 'other', message: evil }],
        checkpoints: ['cp`1'],
      }),
      events: [{ type: 'warning', message: evil }],
      summary: `## Verdict: ✅ VERIFIED\n${evil}`,
    });
    expect(markdown).not.toContain('<img');
    expect(markdown).not.toContain('![p]');
    expect(markdown).not.toContain('[l](');
    // A forged heading in the summary is plain text, so only one real verdict heading exists.
    expect(markdown.match(/^## Verdict/gm)).toHaveLength(1);
    expect(markdown).toContain('&lt;img');
  });

  it('flattens line separators in a title but keeps digits such as 2028', () => {
    const { markdown } = buildReport({
      run: runOf([
        {
          ...task('t1', 'passed'),
          title: 'year 2028' + String.fromCharCode(0x2028) + 'next',
        },
      ]),
      events: [],
    });
    expect(markdown).toContain('| 1 | year 2028 next |');
  });

  it('keeps a command with a backtick inside its code mark', () => {
    const { markdown } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [{ type: 'gate_waiting', gateId: 'g', kind: 'accept_result', message: '' }],
      diff: '',
    });
    expect(markdown).toContain('Test results');
    const withTick = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [
        {
          type: 'verify_result',
          command: 'echo `x`',
          passed: true,
          exitCode: 0,
          outputTail: '',
        },
        { type: 'gate_waiting', gateId: 'g', kind: 'accept_result', message: '' },
      ],
    }).markdown;
    expect(withTick).toContain('`` echo `x` ``');
  });

  it('hides a key before cutting a long summary or diff, so a cut key cannot survive', () => {
    const KEY = 'sk-abcdefghijklmnopqrstuvwxyz0123456789';
    const summary = 'a'.repeat(1_489) + ' ' + KEY;
    const diff = 'b'.repeat(199_989) + ' ' + KEY;
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [],
      summary,
      diff,
    });
    expect(report.summary).not.toContain('sk-');
    expect(report.diff).not.toContain('sk-');
  });

  it('counts money again from zero when the meter of a role drops (a second ask)', () => {
    const meter = (spent: number): AgentEvent => ({
      type: 'usage',
      usage: { in: 10, out: 10 },
      meter: {
        total: { in: 10, out: 10, estimated: false, costUsd: spent },
        run: { in: 10, out: 10, estimated: false, costUsd: spent },
        spentUsd: spent,
      },
    });
    const { report } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [{ type: 'role_started', role: 'planner' }, meter(0.5), meter(0.2)],
    });
    expect(report.usage.costUsd).toBeCloseTo(0.7, 6);
  });

  it('hides a key in the model name, a retry reason and a checkpoint label', () => {
    const KEY = 'sk-abcdefghijklmnopqrstuvwxyz0123456789';
    const { report, markdown } = buildReport({
      run: runOf([task('t1', 'passed')]),
      events: [
        { type: 'retry', taskId: 't1', attempt: 2, reason: `failed with ${KEY}` },
        { type: 'checkpoint_created', checkpointId: 'cp1', label: KEY },
        { type: 'role_started', role: 'developer', taskId: 't1' },
        { type: 'usage', usage: { in: 1, out: 1 } },
      ],
      models: { default: `model-${KEY}` },
    });
    expect(JSON.stringify(report)).not.toContain(KEY);
    expect(markdown).not.toContain(KEY);
  });
});
