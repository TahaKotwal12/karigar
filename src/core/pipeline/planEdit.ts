/**
 * What the person can do to a plan at the approval gate. Every helper returns a
 * new plan and never changes the one it was given; a change that would break the
 * rules (no tasks, more than 8, no checks) is refused with a reason.
 */
import { newId } from '../ids';
import { taskInput, toTask, type TaskInput } from './planSchema';
import { MAX_TASKS, type Plan } from './types';

export type Edit = { ok: true; plan: Plan } | { ok: false; message: string };

const fail = (message: string): Edit => ({ ok: false, message });
const NO_TASK = 'That task is not in the plan.';

const indexOf = (plan: Plan, id: string) => plan.tasks.findIndex((t) => t.id === id);

function checkInput(
  input: unknown,
): { ok: true; value: TaskInput } | { ok: false; message: string } {
  const parsed = taskInput.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  const first = parsed.error.issues[0];
  const where = first?.path.join('.') || 'task';
  const message = `${where}: ${first?.message ?? 'not valid'}`;
  return {
    ok: false,
    message: `That task is not valid (${message}). Every task needs a title and at least one check.`,
  };
}

/** Moves a task so it ends up at `toIndex` (0 is first). */
export function reorderTask(plan: Plan, id: string, toIndex: number): Edit {
  const from = indexOf(plan, id);
  if (from < 0) return fail(NO_TASK);
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= plan.tasks.length) {
    return fail('That position is not in the plan.');
  }
  const tasks = [...plan.tasks];
  const [moved] = tasks.splice(from, 1);
  if (!moved) return fail(NO_TASK);
  tasks.splice(toIndex, 0, moved);
  return { ok: true, plan: { ...plan, tasks } };
}

/** Changes some fields of a task, keeping its id and progress. */
export function editTask(plan: Plan, id: string, changes: Partial<TaskInput>): Edit {
  const at = indexOf(plan, id);
  const old = plan.tasks[at];
  if (!old) return fail(NO_TASK);
  const merged = checkInput({
    title: old.title,
    description: old.description,
    done_when: old.doneWhen,
    files_hint: old.filesHint,
    ...Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    ),
  });
  if (!merged.ok) return fail(merged.message);
  const tasks = [...plan.tasks];
  tasks[at] = {
    ...toTask(merged.value, old.id),
    status: old.status,
    attempts: old.attempts,
  };
  return { ok: true, plan: { ...plan, tasks } };
}

export function deleteTask(plan: Plan, id: string): Edit {
  if (indexOf(plan, id) < 0) return fail(NO_TASK);
  if (plan.tasks.length === 1)
    return fail('A plan needs at least one task. Edit it instead.');
  return { ok: true, plan: { ...plan, tasks: plan.tasks.filter((t) => t.id !== id) } };
}

/** Adds a task at `atIndex`, or at the end. */
export function addTask(plan: Plan, input: unknown, atIndex?: number): Edit {
  if (plan.tasks.length >= MAX_TASKS) {
    return fail(`A plan has at most ${MAX_TASKS} tasks. Delete one first.`);
  }
  const checked = checkInput(input);
  if (!checked.ok) return fail(checked.message);
  const at = atIndex ?? plan.tasks.length;
  if (!Number.isInteger(at) || at < 0 || at > plan.tasks.length) {
    return fail('That position is not in the plan.');
  }
  const tasks = [...plan.tasks];
  tasks.splice(at, 0, toTask(checked.value, newId()));
  return { ok: true, plan: { ...plan, tasks } };
}
