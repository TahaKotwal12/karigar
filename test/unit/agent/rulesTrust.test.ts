import { describe, expect, it } from 'vitest';
import { done, world } from './loopSetup';

const RULES = { 'KARIGAR.md': 'Always say PINEAPPLE.', 'CLAUDE.md': 'Also say MANGO.' };

describe('project rules files and Workspace Trust', () => {
  it('puts the rules in the prompt of a trusted folder', async () => {
    const w = world([done()], { files: RULES, options: { trusted: () => true } });
    await w.run('hi');
    expect(w.provider.requests[0]?.system).toContain('PINEAPPLE');
  });

  it('does not read the rules of a folder that is not trusted, and says so once', async () => {
    const w = world([done()], { files: RULES, options: { trusted: () => false } });
    await w.run('hi');
    const system = w.provider.requests[0]?.system ?? '';
    expect(system).not.toContain('PINEAPPLE');
    expect(system).not.toContain('MANGO');
    const warnings = w.of('warning').map((e) => e.message);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('not trusted');
    expect(warnings[0]).toContain('KARIGAR.md');
  });

  it('is quiet in an untrusted folder that has no rules files', async () => {
    const w = world([done()], {
      files: { 'a.ts': 'x' },
      options: { trusted: () => false },
    });
    await w.run('hi');
    expect(w.of('warning')).toEqual([]);
  });

  it('reads the rules once the folder is trusted, from the next message on', async () => {
    let trusted = false;
    const w = world([done('one'), done('two')], {
      files: RULES,
      options: { trusted: () => trusted },
    });
    await w.run('first');
    expect(w.provider.requests[0]?.system).not.toContain('PINEAPPLE');
    trusted = true;
    // The host calls setMode when trust changes; it writes the opening prompt again.
    w.session.setMode('act');
    await w.run('second');
    expect(w.provider.requests[1]?.system).toContain('PINEAPPLE');
  });

  it('counts a caller that says nothing about trust as not trusted', async () => {
    const w = world([done()], { files: RULES, options: { trusted: undefined } });
    await w.run('hi');
    expect(w.provider.requests[0]?.system).not.toContain('PINEAPPLE');
    expect(
      w
        .of('warning')
        .map((e) => e.message)
        .join(' '),
    ).toContain('not trusted');
  });
});
