import type { PipelineView } from '../state/pipelineView';

/** What the screen shows about each phase of a run. */
export const BANNER: Partial<Record<PipelineView['phase'], string>> = {
  planning: 'The Planner is reading your project and writing a plan…',
  running: 'Running. Click a step to see what it is doing.',
  paused: 'Paused: the run is waiting for your answer below.',
  interrupted:
    'This run stopped partway (the editor was closed or crashed). Nothing is working on it now.',
  completed: '✓ Completed.',
  stopped: '■ Stopped. Work already done stays where it is.',
  failed: '✗ Failed.',
};

/** Short sentences of their own: the banner beside them is longer. */
const SPOKEN: Partial<Record<PipelineView['phase'], string>> = {
  planning: 'The Planner is writing a plan.',
  running: 'The run is working.',
  interrupted: 'The run was interrupted.',
  completed: 'The run completed.',
  stopped: 'The run stopped.',
  failed: 'The run failed.',
};

const pending = (view: PipelineView) =>
  [view.planner, ...view.tasks.flatMap((t) => Object.values(t.lanes)), view.final]
    .flatMap((lane) => lane.items)
    .flatMap((item) =>
      item.kind === 'approval' && item.status === 'pending' ? [item] : [],
    );

function warningNews(before: PipelineView, now: PipelineView): string | undefined {
  const old = new Set(before.warnings.map((w) => w.message));
  const warned = now.warnings.filter((w) => !old.has(w.message));
  // Opening a run brings its old warnings with it: those are not news.
  if (!warned.length || before.runId !== now.runId) return undefined;
  return `Warning: ${warned.map((w) => w.message).join(' ')}`;
}

function runNews(before: PipelineView, now: PipelineView): string | undefined {
  const known = new Set(pending(before).map((item) => item.id));
  const asked = pending(now).filter((item) => !known.has(item.id));
  if (asked.length) {
    return `Approval needed: ${asked.map((item) => item.title).join('. ')}.`;
  }
  const waits = now.phase === 'paused' && now.gate !== undefined;
  if (waits && (before.phase !== 'paused' || before.gate?.kind !== now.gate?.kind)) {
    return 'The run is waiting for your answer.';
  }
  if (before.phase === now.phase) return undefined;
  const over = !['planning', 'running'].includes(now.phase);
  // Opening an old run is not news: an end is told only if it was seen working.
  if (over && !['loading', 'planning', 'running', 'paused'].includes(before.phase)) {
    return undefined;
  }
  return SPOKEN[now.phase];
}

export function pipelineNews(
  before: PipelineView,
  now: PipelineView,
): string | undefined {
  if (before === now) return undefined;
  const said = [warningNews(before, now), runNews(before, now)].filter(Boolean);
  return said.join(' ') || undefined;
}
