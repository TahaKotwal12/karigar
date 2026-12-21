import { describe, expect, it } from 'vitest';
import { ChatCheckpoints, PARTIAL } from '../../../src/core/checkpoints/chatCheckpoints';
import { Journal, relativeName } from '../../../src/core/checkpoints/journal';
import { isCheckpointFailure } from '../../../src/core/checkpoints/shadowGit';
import { CheckpointError } from '../../../src/core/errors';
import type { ApprovalDecision } from '../../../src/core/ports';
import { FakeApproval } from '../../fakes/fakeApproval';
import { InMemoryFileSystem } from '../../fakes/inMemoryFileSystem';

const text = (data: Uint8Array) => new TextDecoder().decode(data);
const bytes = (value: string) => new TextEncoder().encode(value);

function setup(maxBytes?: number) {
  const fs = new InMemoryFileSystem({ '/ws/a.ts': 'one', '/ws/b.ts': 'two' });
  const journal = new Journal({ fs, root: '/ws', platform: 'linux', maxBytes });
  const edit = async (name: string, value: string) => {
    await journal.keep(`/ws/${name}`);
    await fs.writeFile(`/ws/${name}`, bytes(value));
  };
  const read = async (name: string) => text(await fs.readFile(`/ws/${name}`));
  const restore = (id: string, answers: ApprovalDecision[] = []) => {
    const approval = new FakeApproval(answers);
    return journal.restore(id, { approval });
  };
  return { fs, journal, edit, read, restore };
}

describe('checkpoints/journal', () => {
  it('puts back the first copy of each file changed since the point', async () => {
    const t = setup();
    const point = t.journal.mark();
    await t.edit('a.ts', 'one!');
    t.journal.mark();
    await t.edit('a.ts', 'one!!');
    await t.edit('b.ts', 'two!');

    const result = await t.restore(point);

    expect([await t.read('a.ts'), await t.read('b.ts')]).toEqual(['one', 'two']);
    expect(result.restored.sort()).toEqual(['a.ts', 'b.ts']);
  });

  it('leaves older changes alone when going back to a later point', async () => {
    const t = setup();
    t.journal.mark();
    await t.edit('a.ts', 'first');
    const later = t.journal.mark();
    await t.edit('b.ts', 'second');

    await t.restore(later);

    expect([await t.read('a.ts'), await t.read('b.ts')]).toEqual(['first', 'two']);
  });

  it.each([
    [true, false],
    [false, true],
  ])('asks before deleting a new file (approved: %s)', async (approved, stays) => {
    const t = setup();
    const point = t.journal.mark();
    await t.edit('new.ts', 'x');

    const result = await t.restore(point, [{ approved }]);

    expect(Boolean((await t.fs.stat('/ws/new.ts'))?.type === 'file')).toBe(stays);
    expect(result.deleted).toEqual(approved ? ['new.ts'] : []);
    expect(result.kept).toEqual(approved ? [] : ['new.ts']);
  });

  it('can undo the undo with the safety point', async () => {
    const t = setup();
    const point = t.journal.mark();
    await t.edit('a.ts', 'changed');

    const { safetyId } = await t.restore(point);
    await t.restore(safetyId);

    expect(await t.read('a.ts')).toBe('changed');
  });

  it('knows whether anything differs since a point', async () => {
    const t = setup();
    const point = t.journal.mark();
    expect(await t.journal.changedSince(point)).toBe(false);
    await t.edit('a.ts', 'changed');
    expect(await t.journal.changedSince(point)).toBe(true);
    await t.fs.writeFile('/ws/a.ts', bytes('one'));
    expect(await t.journal.changedSince(point)).toBe(false);
  });

  it('forgets the oldest points when the copies get too large', async () => {
    const t = setup(5);
    const old = t.journal.mark();
    await t.edit('a.ts', 'x');
    const recent = t.journal.mark();
    await t.edit('b.ts', 'y');

    await expect(t.restore(old)).rejects.toThrow(CheckpointError);
    await t.restore(recent);
    expect(await t.read('b.ts')).toBe('two');
  });

  it('names files the same way when Windows writes the drive letter differently', () => {
    expect(relativeName('c:\\Users\\k\\ws', 'C:\\Users\\k\\ws\\src\\a.ts', 'win32')).toBe(
      'src/a.ts',
    );
  });

  it('keeps a new file that was edited while the question was open', async () => {
    const t = setup();
    const point = t.journal.mark();
    await t.edit('new.ts', 'x');

    const result = await t.journal.restore(point, {
      approval: {
        async request() {
          await t.fs.writeFile('/ws/new.ts', bytes('typed meanwhile'));
          return { approved: true };
        },
      },
    });

    expect(await t.read('new.ts')).toBe('typed meanwhile');
    expect(result.kept).toEqual(['new.ts']);
  });

  it('carries on when one file cannot be written', async () => {
    const t = setup();
    const point = t.journal.mark();
    await t.edit('a.ts', 'x');
    await t.edit('b.ts', 'y');
    const write = t.fs.writeFile.bind(t.fs);
    t.fs.writeFile = async (path, data) => {
      if (path.endsWith('a.ts')) throw new Error('read only');
      return write(path, data);
    };

    const result = await t.restore(point);

    expect(result).toMatchObject({ kept: ['a.ts'], restored: ['b.ts'] });
  });

  it('carries on when one new file cannot be deleted', async () => {
    const t = setup();
    const point = t.journal.mark();
    await t.edit('one.ts', 'x');
    await t.edit('two.ts', 'y');
    const remove = t.fs.delete.bind(t.fs);
    t.fs.delete = async (path) => {
      if (path.endsWith('one.ts')) throw new Error('locked');
      return remove(path);
    };

    const result = await t.restore(point, [{ approved: true }]);

    expect(result).toMatchObject({ kept: ['one.ts'], deleted: ['two.ts'] });
  });

  it('refuses a point it does not know', async () => {
    await expect(setup().restore('journal-9')).rejects.toThrow(CheckpointError);
  });
});

describe('checkpoints/chatCheckpoints', () => {
  type Answer = { id?: string; warning?: string };
  const BIG = 'Checkpoints are off for this project: too big.';

  function make(...answers: Answer[]) {
    const { journal, fs } = setup();
    const asked: string[] = [];
    const shadow = {
      snapshot: async () => (answers.length > 1 ? answers.shift()! : answers[0]!),
      changedSince: async (id: string) => (asked.push(id), true),
      restore: async (id: string) => {
        asked.push(id);
        return { restored: [], deleted: [], kept: [], safetyId: 's' };
      },
    };
    return { points: new ChatCheckpoints(shadow, journal), asked, fs };
  }

  it('uses the full restore points when they work', async () => {
    const { points, asked } = make({ id: 'abc1234' });
    expect(await points.snapshot('x')).toEqual({ id: 'abc1234' });
    await points.changedSince('abc1234');
    expect(asked).toEqual(['abc1234']);
  });

  it.each([{ warning: BIG }, {}])(
    'keeps copies of edited files when the full ones are off (%o)',
    async (answer) => {
      const { points, fs, asked } = make(answer);
      const first = await points.snapshot('before edit_file');
      const second = await points.snapshot('before edit_file');
      await points.keep('/ws/a.ts');
      await fs.writeFile('/ws/a.ts', bytes('changed'));

      expect(first.warning).toContain(PARTIAL);
      expect(second.warning).toBeUndefined();
      expect(isCheckpointFailure(first.warning!)).toBe(false);
      expect(await points.changedSince(first.id!)).toBe(true);
      await points.restore(first.id!, { approval: new FakeApproval([]) });
      expect(text(await fs.readFile('/ws/a.ts'))).toBe('one');
      expect(asked).toEqual([]);
    },
  );

  it('says why, and says it again in a new chat', async () => {
    const { points } = make({ warning: BIG }, {});
    expect((await points.snapshot('x')).warning).toContain('too big');
    expect((await points.snapshot('x')).warning).toBeUndefined();
    points.remind();
    expect((await points.snapshot('x')).warning).toContain('too big');
  });

  it('gives no Undo for the reply in which the full points stopped', async () => {
    const { points } = make({ id: 'abc1234' }, { warning: BIG });
    await points.snapshot('before write_file');
    const switched = await points.snapshot('before write_file');
    expect(isCheckpointFailure(switched.warning!)).toBe(true);
  });

  it.each(['before execute_command', 'before mcp__a__b'])(
    'does not know what changed after "%s"',
    async (label) => {
      const { points } = make({ warning: BIG });
      const edit = await points.snapshot('before write_file');
      const run = await points.snapshot(label);
      expect(await points.changedSince(run.id!)).toBe('unknown');
      expect(await points.changedSince(edit.id!)).toBe('unknown');
    },
  );

  it('still offers Undo for edited files when the reply also ran a command', async () => {
    const { points, fs } = make({ warning: BIG });
    const edit = await points.snapshot('before write_file');
    await points.keep('/ws/a.ts');
    await fs.writeFile('/ws/a.ts', bytes('changed'));
    await points.snapshot('before execute_command');
    expect(await points.changedSince(edit.id!)).toBe(true);
  });

  it('passes on a one-time failure as it is', async () => {
    const warning = 'This checkpoint could not be saved, so this step cannot be undone.';
    const { points } = make({ warning });
    expect(await points.snapshot('x')).toEqual({ warning });
  });
});
