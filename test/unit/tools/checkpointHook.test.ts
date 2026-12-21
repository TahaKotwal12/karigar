import { describe, expect, it } from 'vitest';
import { FakeTerminal } from '../../fakes/fakeTerminal';
import { setup } from './setup';

function hooked(files: Record<string, string> = { 'a.txt': 'one' }, approved = true) {
  const world = setup(files, [{ approved }]);
  const seen: string[] = [];
  world.context.checkpoints = {
    async snapshot(label) {
      const data = await world.fs.readFile('/ws/a.txt');
      seen.push(`${label}: ${new TextDecoder().decode(data)}`);
      return { id: 'abc1234', warning: 'note' };
    },
  };
  return { ...world, seen };
}

describe('registry checkpoints', () => {
  it('snapshots before a write changes the file', async () => {
    const { run, seen } = hooked();
    const outcome = await run('write_file', { path: 'a.txt', content: 'two' });
    expect(seen).toEqual(['before write_file: one']);
    expect(outcome).toMatchObject({ ok: true, checkpoint: 'abc1234', warning: 'note' });
  });

  it('snapshots before a command runs', async () => {
    const world = hooked();
    const terminal = new FakeTerminal([{ exitCode: 0 }]);
    world.context.terminal = terminal;
    await world.run('execute_command', { command: 'npm test' });
    expect(world.seen).toEqual(['before execute_command: one']);
  });

  it('takes no snapshot when the user says no', async () => {
    const { run, seen } = hooked({ 'a.txt': 'one' }, false);
    const outcome = await run('write_file', { path: 'a.txt', content: 'two' });
    expect(outcome.ok).toBe(false);
    expect(seen).toEqual([]);
  });

  it('takes no snapshot for reading', async () => {
    const { run, seen } = hooked();
    await run('read_file', { path: 'a.txt' });
    expect(seen).toEqual([]);
  });
});
