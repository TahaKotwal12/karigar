/**
 * The plan the person edits at the plan gate. The rules match the extension's check
 * (1 to 8 tasks, a title and at least one "done when" line each), so a plan that
 * passes here is not refused there.
 */
import type { RunView } from '../pipelineProtocol';

export const MAX_TASKS = 8;
const LIMIT_TITLE = 2000;
const LIMIT_LINE = 2000;

export interface DraftTask {
  id: string;
  title: string;
  description: string;
  /** One line per item, as typed. */
  doneWhen: string;
  filesHint: string[];
}

type Plan = NonNullable<RunView['plan']>;

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export const draftFrom = (plan: Plan): DraftTask[] =>
  plan.tasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    doneWhen: t.doneWhen.join('\n'),
    filesHint: t.filesHint,
  }));

/** What is wrong with the draft, in plain words. Empty when it can be approved. */
export function problems(tasks: DraftTask[]): string[] {
  const found: string[] = [];
  if (tasks.length === 0) found.push('The plan needs at least one task.');
  if (tasks.length > MAX_TASKS) found.push(`A plan can have at most ${MAX_TASKS} tasks.`);
  tasks.forEach((t, i) => {
    if (!t.title.trim()) found.push(`Task ${i + 1} needs a title.`);
    const done = lines(t.doneWhen);
    if (done.length === 0)
      found.push(`Task ${i + 1} needs at least one "done when" line.`);
    if (done.length > 50) found.push(`Task ${i + 1} has more than 50 "done when" lines.`);
    if (t.title.trim().length > LIMIT_TITLE || done.some((l) => l.length > LIMIT_LINE))
      found.push(`Task ${i + 1} has a title or line that is too long.`);
  });
  return found;
}

/** A fresh id that no task has used. */
export function newId(tasks: DraftTask[]): string {
  let n = tasks.length + 1;
  while (tasks.some((t) => t.id === `t${n}`)) n++;
  return `t${n}`;
}

export const blankTask = (tasks: DraftTask[]): DraftTask => ({
  id: newId(tasks),
  title: '',
  description: '',
  doneWhen: '',
  filesHint: [],
});

/** The plan to send back; the extension marks every task as not started. */
export function planFrom(plan: Plan, tasks: DraftTask[]): Plan {
  return {
    ...plan,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title.trim(),
      description: t.description.trim(),
      doneWhen: lines(t.doneWhen),
      filesHint: t.filesHint,
      status: 'pending',
      attempts: 0,
    })),
  };
}
