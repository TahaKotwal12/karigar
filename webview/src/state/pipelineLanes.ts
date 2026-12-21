/** Small helpers for lanes. They never change what they are given. */
import type {
  Lane,
  LaneItem,
  LaneName,
  PipelineView,
  Ref,
  TaskView,
} from './pipelineTypes';
import { LANES } from './pipelineTypes';

export const emptyLane = (name: Lane['name']): Lane => ({
  name,
  status: 'idle',
  runs: 0,
  doneMs: 0,
  tokens: 0,
  costUsd: 0,
  items: [],
});

export const emptyLanes = (): Record<LaneName, Lane> =>
  Object.fromEntries(LANES.map((name) => [name, emptyLane(name)])) as Record<
    LaneName,
    Lane
  >;

export const startLane = (lane: Lane, now: number): Lane => ({
  ...lane,
  status: 'running',
  runs: lane.runs + 1,
  startedAt: now,
});

/** Closes a running lane; the time of this run is added to the lane's total. */
export function endLane(lane: Lane, now: number, status: Lane['status']): Lane {
  const { startedAt, ...rest } = lane;
  const ran = startedAt === undefined ? 0 : Math.max(0, now - startedAt);
  return { ...rest, status, doneMs: lane.doneMs + ran };
}

/** Time spent in a lane, counting a run that is still going. */
export const laneMs = (lane: Lane, now: number): number =>
  lane.doneMs + (lane.startedAt === undefined ? 0 : Math.max(0, now - lane.startedAt));

/** A lane keeps its last items only, so a long run cannot grow the screen without end. */
export const MAX_ITEMS = 400;

export const addItem = (lane: Lane, item: LaneItem): Lane => ({
  ...lane,
  items: [...lane.items, item].slice(-MAX_ITEMS),
});

/** Replaces the last item that matches, searching from the end. */
export function changeItem(
  lane: Lane,
  match: (item: LaneItem) => boolean,
  change: (item: LaneItem) => LaneItem,
): Lane {
  for (let i = lane.items.length - 1; i >= 0; i--) {
    const item = lane.items[i];
    if (item && match(item)) {
      const items = lane.items.slice();
      items[i] = change(item);
      return { ...lane, items };
    }
  }
  return lane;
}

/** A new view with one lane changed. A lane that does not exist changes nothing. */
export function updateLane(
  view: PipelineView,
  ref: Ref,
  change: (lane: Lane) => Lane,
): PipelineView {
  if (ref.kind === 'planner') return { ...view, planner: change(view.planner) };
  if (ref.kind === 'final') return { ...view, final: change(view.final) };
  const at = view.tasks.findIndex((t) => t.id === ref.taskId);
  const task = view.tasks[at];
  if (!task) return view;
  const lanes = { ...task.lanes, [ref.lane]: change(task.lanes[ref.lane]) };
  const tasks = view.tasks.slice();
  tasks[at] = { ...task, lanes, lastLane: ref.lane } satisfies TaskView;
  return { ...view, tasks };
}
