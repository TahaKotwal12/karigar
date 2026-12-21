import { useEffect, useId, useRef, useState } from 'react';
import type { SafetyInput } from '../settingsProtocol';
import { useAnswer } from './useAnswer';
import { checkGlobs, checkTimeout, globsFrom } from './validate';
import type { Done } from './useSettings';

/** Ordinary reads never ask, so `autoApproveReads` has no switch; its value is kept. */
type Switch = 'autoApproveWrites' | 'autoApproveSafeCommands';

const SWITCHES: { key: Switch; label: string; help: string; risky: boolean }[] = [
  {
    key: 'autoApproveWrites',
    label: 'Save file changes without asking',
    help: 'Karigar edits files by itself. Files that change what runs later still ask.',
    risky: true,
  },
  {
    key: 'autoApproveSafeCommands',
    label: 'Run read-only commands without asking',
    help: 'Commands such as "git status". Every other command always asks.',
    risky: true,
  },
];

/** What Karigar never lets through, whatever is set here. Shown so nothing is hidden. */
const ALWAYS = [
  'Deleting files, and reading secret files such as .env, always asks.',
  'Commands that download and run code, push to a remote, or change system folders are refused or ask.',
  'Writes to .git, .karigar and node_modules are refused.',
];

export function SafetyForm({
  safety,
  done,
  onSave,
}: {
  safety: SafetyInput;
  done: Done | undefined;
  onSave: (safety: SafetyInput) => number;
}) {
  const uid = useId();
  // Compared by content: a new object with the same values must not wipe typed edits.
  const saved = JSON.stringify(safety);
  const keepButton = useRef<HTMLButtonElement>(null);
  const switches = useRef(new Map<Switch, HTMLInputElement>());
  const answer = useAnswer(done);
  const [flags, setFlags] = useState<Record<Switch, boolean>>({
    autoApproveWrites: safety.autoApproveWrites,
    autoApproveSafeCommands: safety.autoApproveSafeCommands,
  });
  const [timeout, setTimeoutText] = useState(String(safety.commandTimeoutSec));
  const [globs, setGlobs] = useState(safety.testPathGlobs.join('\n'));
  const [asking, setAsking] = useState<Switch | undefined>(undefined);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // The safe answer: one more key press must not switch the question off.
    if (asking) keepButton.current?.focus();
  }, [asking]);
  const close = (key: Switch) => {
    switches.current.get(key)?.focus();
    setAsking(undefined);
  };

  // Take in what the extension saved (for example after an import).
  useEffect(() => {
    setFlags({
      autoApproveWrites: safety.autoApproveWrites,
      autoApproveSafeCommands: safety.autoApproveSafeCommands,
    });
    setTimeoutText(String(safety.commandTimeoutSec));
    setGlobs(safety.testPathGlobs.join('\n'));
  }, [saved]);

  const errors = { timeout: checkTimeout(timeout), globs: checkGlobs(globs) };

  const toggle = (item: (typeof SWITCHES)[number], on: boolean) => {
    answer.edited();
    // Turning on something that skips a question needs a second, deliberate click.
    if (on && item.risky) setAsking(item.key);
    else setFlags((all) => ({ ...all, [item.key]: on }));
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setShown(true);
    if (errors.timeout || errors.globs) return;
    answer.remember(
      onSave({
        ...flags,
        autoApproveReads: safety.autoApproveReads,
        commandTimeoutSec: Number(timeout),
        testPathGlobs: globsFrom(globs),
      }),
    );
  };

  const asked = SWITCHES.find((s) => s.key === asking);
  return (
    <form className="card" onSubmit={submit} aria-label="Safety settings" noValidate>
      {SWITCHES.map((item) => (
        <div className="field" key={item.key}>
          <label className="inline">
            <input
              type="checkbox"
              ref={(box) => {
                if (box) switches.current.set(item.key, box);
              }}
              checked={flags[item.key]}
              aria-describedby={`${uid}-${item.key}`}
              onChange={(e) => toggle(item, e.target.checked)}
            />
            {item.label}
          </label>
          <p className="hint" id={`${uid}-${item.key}`}>
            {item.help}
          </p>
        </div>
      ))}
      {asked && (
        <div role="alert" className="error">
          <p>Allow this without asking you each time? {asked.help}</p>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                setFlags((all) => ({ ...all, [asked.key]: true }));
                close(asked.key);
              }}
            >
              Yes, allow it
            </button>
            <button
              type="button"
              className="secondary"
              ref={keepButton}
              onClick={() => close(asked.key)}
            >
              Keep asking
            </button>
          </div>
        </div>
      )}

      <div className="field">
        <label htmlFor={`${uid}-timeout`}>Longest a command may run (seconds)</label>
        <input
          id={`${uid}-timeout`}
          inputMode="numeric"
          value={timeout}
          aria-invalid={Boolean(shown && errors.timeout)}
          onChange={(e) => {
            answer.edited();
            setTimeoutText(e.target.value);
          }}
        />
        {shown && errors.timeout && (
          <p className="error" role="alert">
            {errors.timeout}
          </p>
        )}
      </div>

      <div className="field">
        <label htmlFor={`${uid}-globs`}>Test file patterns (one per line)</label>
        <textarea
          id={`${uid}-globs`}
          rows={6}
          value={globs}
          spellCheck={false}
          aria-invalid={Boolean(shown && errors.globs)}
          onChange={(e) => {
            answer.edited();
            setGlobs(e.target.value);
          }}
        />
        <p className="hint">The Developer may not change files that match these.</p>
        {shown && errors.globs && (
          <p className="error" role="alert">
            {errors.globs}
          </p>
        )}
      </div>

      <details>
        <summary>What is always protected</summary>
        <ul>
          {ALWAYS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>

      {answer.error && (
        <p className="error" role="alert">
          {answer.error}
        </p>
      )}
      <div className="row">
        <button type="submit">Save safety settings</button>
        {answer.saved && (
          <span className="ok" role="status">
            Saved.
          </span>
        )}
      </div>
    </form>
  );
}
