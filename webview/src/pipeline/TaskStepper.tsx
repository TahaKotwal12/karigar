import {
  LANES,
  laneMs,
  type Lane,
  type LaneName,
  type TaskView,
} from '../state/pipelineView';

export const ROLE: Record<LaneName | 'planner' | 'final', string> = {
  planner: 'Planner',
  architect: 'Architect',
  tester: 'Tester',
  developer: 'Developer',
  verify: 'Test run',
  reviewer: 'Reviewer',
  final: 'Final check',
};

// Words as well as marks, so nothing depends on colour alone.
export const LANE_STATUS = {
  idle: '· waiting',
  running: '… working',
  done: '✓ done',
  failed: '✗ failed',
  skipped: '– skipped',
  stopped: '■ stopped',
} as const;

/** The shape says the state, so nothing depends on colour alone. */
const MARK: Record<keyof typeof LANE_STATUS, string> = {
  idle: '○',
  running: '●',
  done: '✓',
  failed: '✗',
  skipped: '–',
  stopped: '■',
};

export function duration(ms: number): string {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

const TASK_STATUS: Record<string, string> = {
  pending: 'waiting',
  architecting: 'working',
  testing: 'working',
  developing: 'working',
  verifying: 'working',
  reviewing: 'working',
  passed: '✓ passed',
  failed: '✗ failed',
  skipped: '– skipped',
};

interface Props {
  tasks: TaskView[];
  now: number;
  selected?: string | undefined;
  onSelect(key: string): void;
}

export const laneKey = (taskId: string, lane: LaneName) => `${taskId}:${lane}`;

export function LaneButton({
  lane,
  now,
  label,
  selected,
  onSelect,
}: {
  lane: Lane;
  now: number;
  label: string;
  selected: boolean;
  onSelect(): void;
}) {
  const tokens = lane.tokens > 0 ? `, ${lane.tokens.toLocaleString('en-US')} tokens` : '';
  const ran = lane.runs > 0 ? `, ran ${lane.runs}×` : '';
  return (
    <button
      type="button"
      className={`lane ${lane.status}${selected ? ' selected' : ''}`}
      aria-pressed={selected}
      aria-label={`${label}: ${LANE_STATUS[lane.status]}${ran}, ${duration(laneMs(lane, now))}${tokens}`}
      onClick={onSelect}
    >
      <span className="role">
        {MARK[lane.status]} {label}
      </span>
      {lane.status === 'running' && (
        <span className="meta">{duration(laneMs(lane, now))}</span>
      )}
    </button>
  );
}

/** Tasks from top to bottom, five steps each. Click a step to read what that role did. */
export function TaskStepper({ tasks, now, selected, onSelect }: Props) {
  return (
    <ol className="stepper" aria-label="Tasks">
      {tasks.map((task, i) => (
        <li key={task.id} className={`task ${task.status}`}>
          <div className="task-head">
            <strong>
              {i + 1}. {task.title}
            </strong>
            <span className="state">{TASK_STATUS[task.status] ?? task.status}</span>
            {task.attempts > 1 && <span className="meta">attempt {task.attempts}</span>}
          </div>
          <div className="lanes">
            {LANES.map((name) => (
              <LaneButton
                key={name}
                lane={task.lanes[name]}
                now={now}
                label={ROLE[name]}
                selected={selected === laneKey(task.id, name)}
                onSelect={() => onSelect(laneKey(task.id, name))}
              />
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}
