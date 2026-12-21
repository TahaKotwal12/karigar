import { describe, expect, it } from 'vitest';
import {
  addTask,
  deleteTask,
  editTask,
  reorderTask,
} from '../../../src/core/pipeline/planEdit';
import type { Plan, Task } from '../../../src/core/pipeline/types';

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  title: `Task ${id}`,
  description: '',
  doneWhen: [`${id} works`],
  filesHint: [],
  status: 'pending',
  attempts: 0,
  ...extra,
});
const plan = (...ids: string[]): Plan => ({
  testCommand: 'npm test',
  language: 'TS',
  tasks: ids.map((id) => task(id)),
  risks: [],
});
const ids = (p: Plan) => p.tasks.map((t) => t.id);
const must = (edit: { ok: boolean }) => {
  expect(edit.ok).toBe(true);
  return edit as { ok: true; plan: Plan };
};

describe('reorderTask', () => {
  it.each([
    ['a', 2, ['b', 'c', 'a']],
    ['c', 0, ['c', 'a', 'b']],
    ['b', 1, ['a', 'b', 'c']],
  ])('moves %s to position %i', (id, to, expected) => {
    expect(ids(must(reorderTask(plan('a', 'b', 'c'), id, to)).plan)).toEqual(expected);
  });

  it.each([
    ['ghost', 0],
    ['a', -1],
    ['a', 3],
    ['a', 1.5],
  ])('refuses %s to %s', (id, to) => {
    expect(reorderTask(plan('a', 'b', 'c'), id, to).ok).toBe(false);
  });

  it('does not change the plan it was given', () => {
    const before = plan('a', 'b');
    reorderTask(before, 'a', 1);

    expect(ids(before)).toEqual(['a', 'b']);
  });
});

describe('editTask', () => {
  it('changes only the given fields and keeps the id and progress', () => {
    const p = {
      ...plan('a', 'b'),
      tasks: [task('a', { status: 'passed', attempts: 2 }), task('b')],
    };

    const edited = must(
      editTask(p, 'a', { title: 'New title', done_when: ['x', 'y'] }),
    ).plan;

    expect(edited.tasks[0]).toMatchObject({
      id: 'a',
      title: 'New title',
      doneWhen: ['x', 'y'],
      status: 'passed',
      attempts: 2,
    });
    expect(edited.tasks[1]).toEqual(p.tasks[1]);
  });

  it('trims text', () => {
    const edited = must(editTask(plan('a'), 'a', { title: '  Padded  ' })).plan;

    expect(edited.tasks[0]?.title).toBe('Padded');
  });

  it.each([
    ['no checks', { done_when: [] }],
    ['a blank title', { title: ' ' }],
    ['a blank check', { done_when: [' '] }],
    ['an over-long title', { title: 'x'.repeat(201) }],
  ])('refuses %s', (_name, changes) => {
    expect(editTask(plan('a'), 'a', changes).ok).toBe(false);
  });

  it('ignores a field that is explicitly undefined instead of clearing it', () => {
    const p = plan('a');
    p.tasks[0] = { ...task('a'), filesHint: ['x.ts'], description: 'keep me' };

    const edited = must(
      editTask(p, 'a', { files_hint: undefined, description: undefined }),
    ).plan;

    expect(edited.tasks[0]).toMatchObject({
      filesHint: ['x.ts'],
      description: 'keep me',
    });
  });

  it('refuses a task that is not there', () => {
    expect(editTask(plan('a'), 'ghost', { title: 'x' }).ok).toBe(false);
  });
});

describe('deleteTask', () => {
  it('removes one task and keeps the order of the rest', () => {
    expect(ids(must(deleteTask(plan('a', 'b', 'c'), 'b')).plan)).toEqual(['a', 'c']);
  });

  it('refuses to remove the last task, with a reason', () => {
    const result = deleteTask(plan('a'), 'a');

    expect(!result.ok && result.message).toMatch(/at least one/);
  });

  it('refuses a task that is not there', () => {
    expect(deleteTask(plan('a', 'b'), 'ghost').ok).toBe(false);
  });
});

describe('addTask', () => {
  const input = { title: 'New', description: 'd', done_when: ['works'] };

  it('adds at the end by default, with a new id and pending status', () => {
    const added = must(addTask(plan('a'), input)).plan;

    expect(added.tasks).toHaveLength(2);
    expect(added.tasks[1]).toMatchObject({
      title: 'New',
      status: 'pending',
      attempts: 0,
      filesHint: [],
    });
    expect(added.tasks[1]?.id).not.toBe('a');
  });

  it('adds at a position', () => {
    const added = must(addTask(plan('a', 'b'), input, 0)).plan;

    expect(added.tasks[0]?.title).toBe('New');
  });

  it('refuses a ninth task', () => {
    const full = plan('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h');

    expect(addTask(full, input).ok).toBe(false);
  });

  it.each([
    ['a task with no checks', { ...input, done_when: [] }],
    ['a task with no title', { ...input, title: '' }],
    ['nothing', undefined],
    ['text', 'do it'],
  ])('refuses %s', (_name, value) => {
    expect(addTask(plan('a'), value).ok).toBe(false);
  });

  it.each([-1, 2, 0.5])('refuses position %s', (at) => {
    expect(addTask(plan('a'), input, at).ok).toBe(false);
  });
});
