import type { DraftTask } from './planDraft';

interface Props {
  task: DraftTask;
  /** 0 for the first task. */
  at: number;
  last: boolean;
  /** Just added: its boxes start open and its title gets the cursor. */
  fresh: boolean;
  newest: boolean;
  onChange(patch: Partial<DraftTask>): void;
  onMove(by: -1 | 1): void;
  onRemove(): void;
}

/** One planned task: read it as words, open it to change it. */
export function PlanTask({ task, at, last, fresh, newest, ...actions }: Props) {
  const n = at + 1;
  const checks = task.doneWhen.split('\n').filter((line) => line.trim());
  return (
    <li className="plan-task">
      <details open={fresh || undefined}>
        <summary>
          <strong>
            {n}. {task.title || 'New task'}
          </strong>
          {task.description && <span className="what">{task.description}</span>}
          {checks.map((line, i) => (
            <span key={`${i}:${line}`} className="check">
              • {line}
            </span>
          ))}
          <span className="hint">Open to change</span>
        </summary>
        <label>
          Task {n} title
          <input
            type="text"
            autoFocus={newest}
            value={task.title}
            onChange={(e) => actions.onChange({ title: e.target.value })}
          />
        </label>
        <label>
          Task {n} description
          <textarea
            rows={4}
            value={task.description}
            onChange={(e) => actions.onChange({ description: e.target.value })}
          />
        </label>
        <label>
          Task {n} done when (one line each)
          <textarea
            rows={4}
            value={task.doneWhen}
            onChange={(e) => actions.onChange({ doneWhen: e.target.value })}
          />
        </label>
        <div className="actions">
          <button
            type="button"
            className="secondary"
            aria-label={`Move task ${n} up`}
            disabled={at === 0}
            onClick={() => actions.onMove(-1)}
          >
            Up
          </button>
          <button
            type="button"
            className="secondary"
            aria-label={`Move task ${n} down`}
            disabled={last}
            onClick={() => actions.onMove(1)}
          >
            Down
          </button>
          <button
            type="button"
            className="secondary"
            aria-label={`Remove task ${n}`}
            onClick={actions.onRemove}
          >
            Remove
          </button>
        </div>
      </details>
    </li>
  );
}
