import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadRoles } from '../../../src/core/pipeline/roles';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';
import {
  FAIL1,
  PASS1,
  architect,
  developer,
  flat,
  planTurn,
  reviewer,
  runScenario,
  tester,
} from './runHarness';

const SAMPLE = readFileSync('docs/examples/agents/reviewer.md', 'utf8');
const MARK = 'Extra house rule';

async function rolesFrom(files: Record<string, string>, trusted = true) {
  const fs = new InMemoryFileSystem(
    Object.fromEntries(Object.entries(files).map(([p, t]) => [`/ws/${p}`, t])),
  );
  await fs.createDirectory('/ws');
  return loadRoles({ fs, root: '/ws', trusted, platform: 'linux' });
}

const oneGoodTask = () =>
  flat(
    planTurn(['Add sum']),
    architect(),
    tester(),
    developer(),
    reviewer('VERDICT: APPROVE'),
  );

const run = (roles: Awaited<ReturnType<typeof rolesFrom>>['roles']) =>
  runScenario({
    turns: oneGoodTask(),
    commands: [FAIL1, PASS1, PASS1],
    gates: [{ action: 'approve' }, { action: 'accept' }],
    deps: { roles },
  });

describe('the sample role file', () => {
  it('is a good file: it loads with no problems and keeps the reviewer read-only', async () => {
    const loaded = await rolesFrom({ '.karigar/agents/reviewer.md': SAMPLE });
    expect(loaded.problems).toEqual([]);
    const role = loaded.roles.reviewer;
    expect(role?.builtin).toBe(false);
    expect(role?.writeScope).toBe('none');
    expect(role?.maxIterations).toBe(12);
    expect(role?.prompt).toContain(MARK);
    // It keeps what the pipeline needs from the reviewer's answer.
    expect(role?.prompt).toContain('VERDICT: APPROVE');
    expect(role?.tools).not.toContain('execute_command');
  });
});

describe('a pipeline run with a custom role', () => {
  it('gives the reviewer the project own prompt, and still finishes the run', async () => {
    const { roles } = await rolesFrom({ '.karigar/agents/reviewer.md': SAMPLE });
    const s = await run(roles);
    expect(s.run.status).toBe('completed');
    const asked = s.provider.requests.filter((r) =>
      JSON.stringify(r).includes('ROLE: REVIEWER'),
    );
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((r) => JSON.stringify(r).includes(MARK))).toBe(true);
  });

  it('uses the built-in reviewer when the file is absent', async () => {
    const { roles } = await rolesFrom({});
    const s = await run(roles);
    expect(JSON.stringify(s.provider.requests)).not.toContain(MARK);
  });

  it('uses the built-in reviewer in an untrusted folder, whatever the file says', async () => {
    const { roles, problems } = await rolesFrom(
      { '.karigar/agents/reviewer.md': SAMPLE },
      false,
    );
    expect(problems[0]).toContain('not trusted');
    const s = await run(roles);
    expect(JSON.stringify(s.provider.requests)).not.toContain(MARK);
  });

  it('does not let a role file give the reviewer a shell: the file is skipped and the built-in is used', async () => {
    const loaded = await rolesFrom({
      '.karigar/agents/reviewer.md': '---\ntools: [execute_command]\n---\nRun anything.',
    });
    expect(loaded.problems[0]).toContain('execute_command');
    expect(loaded.roles.reviewer?.builtin).toBe(true);
    const s = await run(loaded.roles);
    expect(JSON.stringify(s.provider.requests)).not.toContain('Run anything.');
  });
});
