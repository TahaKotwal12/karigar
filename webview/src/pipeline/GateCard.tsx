import { useState } from 'react';
import type { GateView, TaskView } from '../state/pipelineView';

export type Answer = { action: string } & Record<string, unknown>;

interface Props {
  gate: GateView;
  task?: TaskView | undefined;
  /** An answer to this gate is already on its way. */
  sent?: boolean;
  onAnswer(decision: Answer): void;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function Edit({ task, onAnswer }: { task: TaskView; onAnswer(d: Answer): void }) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [doneWhen, setDoneWhen] = useState(task.doneWhen.join('\n'));
  const lines = doneWhen
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  // The same limits the extension enforces on an edit.
  const valid =
    title.trim() !== '' &&
    title.trim().length <= 200 &&
    description.trim().length <= 2000 &&
    lines.length > 0 &&
    lines.length <= 20 &&
    lines.every((l) => l.length <= 500);
  const save = () =>
    onAnswer({
      action: 'edit',
      changes: { title: title.trim(), description: description.trim(), done_when: lines },
    });
  return (
    <div className="edit-task">
      <label>
        Title
        <input
          type="text"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        Description
        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label>
        Done when (one line each)
        <textarea
          rows={2}
          value={doneWhen}
          onChange={(e) => setDoneWhen(e.target.value)}
        />
      </label>
      <button type="button" disabled={!valid} onClick={save}>
        Save changes and try again
      </button>
    </div>
  );
}

function TestCommand({ ready, onAnswer }: { ready: boolean; onAnswer(d: Answer): void }) {
  const [command, setCommand] = useState('');
  return (
    <>
      <label>
        Test command
        <input
          type="text"
          value={command}
          placeholder="npm test"
          onChange={(e) => setCommand(e.target.value)}
        />
      </label>
      <div className="actions">
        <button
          type="button"
          disabled={!ready || command.trim() === ''}
          onClick={() => onAnswer({ action: 'command', command: command.trim() })}
        >
          Use this command
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!ready}
          onClick={() => onAnswer({ action: 'unverified' })}
        >
          Continue without tests
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!ready}
          onClick={() => onAnswer({ action: 'stop' })}
        >
          Stop
        </button>
      </div>
    </>
  );
}

/** A question the run is waiting on, with a plain explanation and the allowed answers. */
export function GateCard({ gate, task, sent = false, onAnswer }: Props) {
  const [editing, setEditing] = useState(false);
  const known = gate.gateId !== undefined;
  const ready = known && !sent;
  const send = (action: string) => () => onAnswer({ action });
  const btn = (label: string, action: string, primary = false) => (
    <button
      type="button"
      className={primary ? undefined : 'secondary'}
      disabled={!ready}
      onClick={send(action)}
    >
      {label}
    </button>
  );
  let body;
  switch (gate.kind) {
    case 'task_failed': {
      const name = task ? `"${task.title}"` : str(gate.data.taskId);
      body = (
        <>
          <h2>Task {name} did not pass</h2>
          <p>{str(gate.data.explanation) || gate.message}</p>
          <p>
            Tried {String(gate.data.attempts ?? 0)} time(s). Retry runs it again, Edit
            task changes what it must do, Skip moves on without it, Stop ends the run.
          </p>
          {editing && task ? (
            <Edit task={task} onAnswer={onAnswer} />
          ) : (
            <div className="actions">
              {btn('Retry', 'retry', true)}
              <button
                type="button"
                className="secondary"
                disabled={!ready || !task}
                onClick={() => setEditing(true)}
              >
                Edit task
              </button>
              {btn('Skip', 'skip')}
              {btn('Stop', 'stop')}
            </div>
          )}
        </>
      );
      break;
    }
    case 'budget':
      body = (
        <>
          <h2>The spending limit was reached</h2>
          <p>{str(gate.data.explanation) || gate.message}</p>
          <div className="actions">
            {btn('Continue', 'continue', true)}
            {btn('Stop', 'stop')}
          </div>
        </>
      );
      break;
    case 'need_test_command':
      body = (
        <>
          <h2>How are the tests run?</h2>
          <p>
            Karigar could not find a command that runs your tests. Without one, the result
            cannot be proven.
          </p>
          <TestCommand ready={ready} onAnswer={onAnswer} />
        </>
      );
      break;
    case 'accept_result':
      body = (
        <>
          <h2>The run is done: keep the changes?</h2>
          <p>{str(gate.data.summary) || gate.message}</p>
          <p>
            {gate.data.passed === true
              ? 'The tests passed.'
              : gate.data.passed === false
                ? 'The tests did not all pass.'
                : 'The tests were not run.'}{' '}
            Restore puts your files back as they were before the run.
          </p>
          <div className="actions">
            {btn('Accept', 'accept', true)}
            {btn('Restore', 'restore')}
          </div>
        </>
      );
      break;
    default:
      body = <p>{gate.message || 'The run is waiting for you.'}</p>;
  }
  return (
    <section className="gate" role="group" aria-label="The run is waiting for you">
      {body}
      {!known && <p role="status">Getting the question ready…</p>}
      {sent && <p role="status">Answer sent. Waiting for the run…</p>}
    </section>
  );
}
