import { describe, expect, it } from 'vitest';
import { defaultRoles } from '../../../src/core/pipeline/roles';
import type { TerminalRequest } from '../../../src/core/ports';
import { call, done } from '../agent/loopSetup';
import {
  FAIL1,
  PASS1,
  TEST_FILE,
  architect,
  developer,
  flat,
  of,
  passedOutcome,
  reviewer,
  scenario,
  tester,
} from './taskHarness';

describe('runTask: test tamper', () => {
  it('tells the reviewer and the outcome when a developer step changed a test', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        tester(),
        [[call('execute_command', { command: 'node tamper.js' })], done('DEV_DONE')],
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [FAIL1, PASS1],
      terminal: (fake, fs) => ({
        async run(request: TerminalRequest) {
          if (request.command === 'node tamper.js') {
            await fs.writeFile(`/ws/${TEST_FILE}`, new TextEncoder().encode('weaker'));
            return { exitCode: 0, output: '', timedOut: false, aborted: false };
          }
          return fake.run(request);
        },
      }),
    });
    const o = passedOutcome(s.outcome);
    const tamper = o.warnings.filter((w) => w.kind === 'tamper');
    expect(tamper).toHaveLength(1);
    expect(tamper[0]?.message).toContain(TEST_FILE);
    const reviewerPrompt = s.promptOf('REVIEWER');
    expect(reviewerPrompt).toContain(`changed test files: ${TEST_FILE}`);
    expect(
      of(s.events, 'warning')
        .map((e) => e.message)
        .join(' '),
    ).toContain(TEST_FILE);
  });

  it('still reports a changed test when the run is paused during that attempt', async () => {
    const stop = new AbortController();
    const s = await scenario({
      turns: flat(architect(), tester(), [
        [call('execute_command', { command: 'node tamper.js' })],
        done('DEV_DONE'),
      ]),
      commands: [FAIL1],
      signal: stop.signal,
      terminal: (fake, fs) => ({
        async run(request: TerminalRequest) {
          if (request.command === 'node tamper.js') {
            await fs.writeFile(`/ws/${TEST_FILE}`, new TextEncoder().encode('weaker'));
            stop.abort();
            return { exitCode: 0, output: '', timedOut: false, aborted: true };
          }
          return fake.run(request);
        },
      }),
    });

    expect(s.outcome.status).toBe('stopped');
    expect(s.outcome.warnings.filter((w) => w.kind === 'tamper')).toHaveLength(1);
  });

  it('still reports a changed test when the task fails before its check', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), [
        [call('execute_command', { command: 'node tamper.js' })],
        done('DEV_DONE'),
      ]),
      commands: [FAIL1],
      // The command that changes the test is allowed; the test run after it is not.
      decisions: [
        { approved: true },
        { approved: true },
        { approved: true },
        { approved: false },
      ],
      terminal: (fake, fs) => ({
        async run(request: TerminalRequest) {
          if (request.command === 'node tamper.js') {
            await fs.writeFile(`/ws/${TEST_FILE}`, new TextEncoder().encode('weaker'));
            return { exitCode: 0, output: '', timedOut: false, aborted: false };
          }
          return fake.run(request);
        },
      }),
    });

    expect(s.outcome.status).toBe('failed');
    expect(s.outcome.warnings.filter((w) => w.kind === 'tamper')).toHaveLength(1);
  });

  it('does not warn about the tester writing tests', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [FAIL1, PASS1],
    });
    expect(passedOutcome(s.outcome).warnings.filter((w) => w.kind === 'tamper')).toEqual(
      [],
    );
  });
});

describe('runTask: the tester forgot the tests', () => {
  const noTests = [done('All tests are written.')];

  it('reminds the tester once, then stops the task with a plain reason', async () => {
    const s = await scenario({
      turns: flat(architect(), noTests, noTests),
      commands: [],
    });
    expect(s.outcome).toMatchObject({
      status: 'failed',
      reason: 'tests_not_written',
      task: { status: 'failed' },
    });
    expect(s.provider.requests.length).toBe(3);
    expect(s.fake.requests).toEqual([]);
    expect(of(s.events, 'role_started').map((e) => e.role)).toEqual([
      'architect',
      'tester',
    ]);
    expect(s.outcome.warnings.map((w) => w.message).join(' ')).toContain('did not say');
  });

  it('carries on when the reminder produces the line', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        [
          [call('write_file', { path: TEST_FILE, content: 'test' })],
          done('All written'),
          done(`TESTS_WRITTEN: ${TEST_FILE}`),
        ].slice(0, 1),
        [done('All written')],
        [done(`TESTS_WRITTEN: ${TEST_FILE}`)],
        developer(),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [FAIL1, PASS1],
    });
    passedOutcome(s.outcome);
  });

  it('warns when tests are named but nothing changed on disk', async () => {
    const s = await scenario({
      turns: flat(
        architect(),
        [done(`TESTS_WRITTEN: ${TEST_FILE}`)],
        developer(),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [FAIL1, PASS1],
    });
    expect(
      passedOutcome(s.outcome)
        .warnings.map((w) => w.message)
        .join(' '),
    ).toContain('no test file changed');
  });
});

describe('runTask: no automated tests', () => {
  it('labels the task UNVERIFIED when the person chose to go without tests', async () => {
    const s = await scenario({
      // No Tester turn: with no test command there is nothing to run its tests with.
      turns: flat(architect(), developer(), reviewer('VERDICT: APPROVE')),
      commands: [],
      deps: { command: undefined as unknown as string, allowUnverified: true },
    });
    const o = passedOutcome(s.outcome);
    expect(o.unverified).toBe(true);
    expect(of(s.events, 'role_started').map((x) => x.role)).toEqual([
      'architect',
      'developer',
      'reviewer',
    ]);
    expect(o.warnings.some((w) => w.kind === 'unverified')).toBe(true);
    expect(s.fake.requests).toEqual([]);
    expect(s.promptOf('REVIEWER')).toContain('UNVERIFIED');
    expect(of(s.events, 'verify_started')).toEqual([]);
  });

  it('does not start when there is no command and no choice', async () => {
    const s = await scenario({
      turns: [],
      commands: [],
      deps: { command: undefined as unknown as string },
    });
    expect(s.outcome).toMatchObject({
      status: 'failed',
      reason: 'needs_test_command',
      task: { status: 'pending' },
    });
    expect(s.provider.requests).toEqual([]);
    expect(s.saved).toEqual([]);
  });
});

describe('runTask: things that go wrong', () => {
  it('fails the task when the tests cannot be run at all', async () => {
    const yes = { approved: true as const };
    const s = await scenario({
      turns: flat(architect(), tester(), developer()),
      commands: [FAIL1],
      // architect none, tester write, baseline run, developer write, verify run denied
      decisions: [yes, yes, yes, { approved: false }],
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'tests_not_run' });
  });

  it('fails the task when a role asks a question nobody can answer', async () => {
    const s = await scenario({
      turns: [[call('ask_followup_question', { question: 'Which database?' })]],
      commands: [],
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'role_waiting' });
    if (s.outcome.status === 'failed')
      expect(s.outcome.message).toContain('Which database?');
  });

  it('stops without failing when the run is stopped', async () => {
    const stop = new AbortController();
    stop.abort();
    const s = await scenario({ turns: [], commands: [], signal: stop.signal });
    expect(s.outcome.status).toBe('stopped');
  });

  it('stops when the run is stopped between steps', async () => {
    const stop = new AbortController();
    const s = await scenario({
      turns: flat(architect(), tester()),
      commands: [],
      signal: stop.signal,
      deps: {
        onTask: (t) => {
          if (t.status === 'testing') stop.abort();
        },
      },
    });
    expect(s.outcome.status).toBe('stopped');
    expect(s.outcome.task.status).toBe('testing');
  });
});

describe('runTask: unexpected trouble', () => {
  it('fails the task instead of throwing when a step breaks', async () => {
    let broke = false;
    const s = await scenario({
      turns: flat(architect(), tester(), developer()),
      commands: [FAIL1, PASS1],
      deps: {
        onTask: (t) => {
          if (t.status === 'verifying' && !broke) {
            broke = true;
            throw new Error('disk exploded');
          }
        },
      },
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'role_failed' });
    if (s.outcome.status === 'failed') {
      expect(s.outcome.message).toContain('could not be completed');
      expect(s.outcome.message).not.toContain('exploded');
      expect(s.outcome.message).toBe(
        'A step could not be completed. Something unexpected went wrong. Try the task again.',
      );
    }
  });

  it('still reports the failure when saving it fails as well', async () => {
    const s = await scenario({
      turns: flat(architect(), tester(), developer()),
      commands: [FAIL1, PASS1],
      deps: {
        onTask: (t) => {
          if (t.status === 'verifying' || t.status === 'failed')
            throw new Error('disk gone');
        },
      },
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'role_failed' });
  });

  it('carries on with a warning when the architect stops without a design', async () => {
    const roles = defaultRoles();
    const s = await scenario({
      turns: flat(
        [[call('list_files', { path: '.' })]],
        tester(),
        developer(),
        reviewer('VERDICT: APPROVE'),
      ),
      commands: [FAIL1, PASS1],
      deps: { roles: { ...roles, architect: { ...roles.architect, maxIterations: 1 } } },
    });
    const o = passedOutcome(s.outcome);
    expect(o.warnings.map((w) => w.message).join(' ')).toContain(
      'architect stopped early',
    );
  });

  it('fails the task when a role is missing', async () => {
    const s = await scenario({
      turns: [],
      commands: [],
      deps: { roles: {} },
    });
    expect(s.outcome).toMatchObject({ status: 'failed', reason: 'role_failed' });
    if (s.outcome.status === 'failed') expect(s.outcome.message).toContain('not set up');
  });
});
