import { useEffect, useRef, useState } from 'react';
import type { RunView } from '../pipelineProtocol';
import {
  MAX_TASKS,
  blankTask,
  draftFrom,
  planFrom,
  problems,
  type DraftTask,
} from './planDraft';
import { PlanTask } from './PlanTask';

type Plan = NonNullable<RunView['plan']>;

interface Props {
  plan: Plan;
  /** False until the extension has shown the gate: answering is not possible yet. */
  ready: boolean;
  /** The answer is on its way. */
  sent?: boolean;
  /** No plan means "as it is": the shown copy may have secrets blacked out. */
  onApprove(plan?: Plan): void;
  onCancel(): void;
}

/** The plan to check before anything is written: edit, add, remove, then approve. */
export function PlanGate({ plan, ready, sent = false, onApprove, onCancel }: Props) {
  const [tasks, setTasks] = useState<DraftTask[]>(() => draftFrom(plan));
  const [first] = useState(() => JSON.stringify(tasks));
  const found = problems(tasks);
  const change = (at: number, patch: Partial<DraftTask>) =>
    setTasks((all) => all.map((t, i) => (i === at ? { ...t, ...patch } : t)));
  const addButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  // Where the cursor goes once the list has been redrawn: a button that was off
  // a moment ago cannot take it any earlier.
  const focusNext = useRef<string>(undefined);
  useEffect(() => {
    const label = focusNext.current;
    focusNext.current = undefined;
    if (label === 'add') addButton.current?.focus();
    else if (label) {
      section.current?.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus();
    }
  }, [tasks]);
  /** Tasks added here stay open; the newest one gets the cursor. */
  const [added, setAdded] = useState<string[]>([]);
  const add = () => {
    const task = blankTask(tasks);
    setAdded([...added, task.id]);
    setTasks([...tasks, task]);
  };
  const remove = (at: number) => {
    focusNext.current = 'add';
    setTasks((all) => all.filter((_, i) => i !== at));
  };
  const move = (at: number, by: -1 | 1) => {
    const to = at + by;
    // At either end the pressed arrow switches off: go to the other one.
    if (to === 0) focusNext.current = `Move task 1 down`;
    if (to === tasks.length - 1) focusNext.current = `Move task ${to + 1} up`;
    setTasks((all) => {
      if (to < 0 || to >= all.length) return all;
      const next = [...all];
      [next[at], next[to]] = [next[to] as DraftTask, next[at] as DraftTask];
      return next;
    });
  };

  return (
    <section className="plan-gate" aria-labelledby="plan-title" ref={section}>
      <h2 id="plan-title">Check the plan</h2>
      <p>Nothing is written until you approve.</p>
      <div className="actions">
        <button
          type="button"
          disabled={!ready || sent || found.length > 0}
          onClick={() =>
            onApprove(JSON.stringify(tasks) === first ? undefined : planFrom(plan, tasks))
          }
        >
          Approve plan
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!ready || sent}
          onClick={onCancel}
        >
          Cancel run
        </button>
      </div>
      {!ready && <p role="status">Getting the plan ready…</p>}
      {found.length > 0 && (
        <ul className="problems" role="status">
          {found.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <ol>
        {tasks.map((t, i) => (
          <PlanTask
            key={t.id}
            task={t}
            at={i}
            last={i === tasks.length - 1}
            fresh={added.includes(t.id)}
            newest={added.at(-1) === t.id}
            onChange={(patch) => change(i, patch)}
            onMove={(by) => move(i, by)}
            onRemove={() => remove(i)}
          />
        ))}
      </ol>
      <button
        type="button"
        className="link"
        disabled={tasks.length >= MAX_TASKS}
        ref={addButton}
        onClick={add}
      >
        Add a task
      </button>
      {plan.risks.length > 0 && (
        <details className="risks">
          <summary>
            {plan.risks.length} {plan.risks.length === 1 ? 'risk' : 'risks'} the planner
            noticed
          </summary>
          <ul>
            {plan.risks.map((risk, i) => (
              <li key={`${i}:${risk}`}>{risk}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
