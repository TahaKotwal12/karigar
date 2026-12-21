import { useEffect, useId, useState } from 'react';
import type { BudgetInput } from '../settingsProtocol';
import { useAnswer } from './useAnswer';
import { checkDollars, checkLimit, checkRange } from './validate';
import type { Done } from './useSettings';

export function BudgetForm({
  budget,
  done,
  onSave,
}: {
  budget: BudgetInput;
  done: Done | undefined;
  onSave: (budget: BudgetInput) => number;
}) {
  const uid = useId();
  // Compared by content: a new object with the same values must not wipe typed edits.
  const saved = JSON.stringify(budget);
  const answer = useAnswer(done);
  const [tokens, setTokens] = useState(String(budget.maxTokensPerRun));
  const [cost, setCost] = useState(String(budget.maxCostUsdPerRun));
  const [steps, setSteps] = useState(String(budget.maxIterations));
  const [retries, setRetries] = useState(String(budget.maxRetriesPerTask));
  const [shown, setShown] = useState(false);

  useEffect(() => {
    setTokens(String(budget.maxTokensPerRun));
    setCost(String(budget.maxCostUsdPerRun));
    setSteps(String(budget.maxIterations));
    setRetries(String(budget.maxRetriesPerTask));
  }, [saved]);

  const errors = {
    tokens: checkLimit(tokens, 1_000_000_000),
    cost: checkDollars(cost),
    steps: checkRange(steps, 1, 1000),
    retries: checkRange(retries, 0, 20),
  };
  const fields = [
    {
      key: 'tokens',
      label: 'Most tokens per run',
      value: tokens,
      set: setTokens,
      help: '0 means no limit.',
    },
    {
      key: 'cost',
      label: 'Most money per run (US dollars)',
      value: cost,
      set: setCost,
      help: '0 means no limit. Only works for models whose price is known.',
    },
    {
      key: 'steps',
      label: 'Most steps per run',
      value: steps,
      set: setSteps,
      help: 'A step is one round of thinking and acting.',
    },
    {
      key: 'retries',
      label: 'Retries per task',
      value: retries,
      set: setRetries,
      help: 'How many times the Pipeline may try to build a task. With 0 no task is built.',
    },
  ] as const;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setShown(true);
    if (Object.values(errors).some(Boolean)) return;
    answer.remember(
      onSave({
        maxTokensPerRun: Number(tokens || 0),
        maxCostUsdPerRun: Number(cost || 0),
        maxIterations: Number(steps),
        maxRetriesPerTask: Number(retries),
      }),
    );
  };

  return (
    <form className="card" onSubmit={submit} aria-label="Budget limits" noValidate>
      {fields.map((f) => (
        <div className="field" key={f.key}>
          <label htmlFor={`${uid}-${f.key}`}>{f.label}</label>
          <input
            id={`${uid}-${f.key}`}
            inputMode="decimal"
            value={f.value}
            aria-invalid={Boolean(shown && errors[f.key])}
            onChange={(e) => {
              answer.edited();
              f.set(e.target.value);
            }}
          />
          <p className="hint">{f.help}</p>
          {shown && errors[f.key] && (
            <p className="error" role="alert">
              {errors[f.key]}
            </p>
          )}
        </div>
      ))}
      {answer.error && (
        <p className="error" role="alert">
          {answer.error}
        </p>
      )}
      <div className="row">
        <button type="submit">Save budget</button>
        {answer.saved && (
          <span className="ok" role="status">
            Saved.
          </span>
        )}
      </div>
    </form>
  );
}
