import type { Done, GeneralState, Role } from './useSettings';
import { useAnswer } from './useAnswer';

const LABELS: Record<string, string> = {
  default: 'Everything else (default)',
  planner: 'Planner',
  architect: 'Architect',
  tester: 'Tester',
  developer: 'Developer',
  reviewer: 'Reviewer',
  summarizer: 'Summarizer',
};

/** The default row first, then the helpers in the order they work. */
const ORDER: Role[] = [
  'default',
  'planner',
  'architect',
  'tester',
  'developer',
  'reviewer',
  'summarizer',
];

export function RolesTable({
  general,
  done,
  onSave,
}: {
  general: GeneralState | undefined;
  done: Done | undefined;
  onSave: (role: Role, choice: string) => number;
}) {
  const answer = useAnswer(done);
  if (!general) return <p role="status">Loading roles…</p>;
  if (general.choices.length === 0) {
    return (
      <p className="hint">
        Add a provider first, then choose which model each role uses.
      </p>
    );
  }
  return (
    <>
      <p className="hint">
        Each role can use its own model. A role with no choice uses the default.
      </p>
      <table>
        <caption className="sr-only">Which model each role uses</caption>
        <thead>
          <tr>
            <th scope="col">Role</th>
            <th scope="col">Model</th>
          </tr>
        </thead>
        <tbody>
          {ORDER.map((role) => (
            <tr key={role}>
              <th scope="row">{LABELS[role]}</th>
              <td>
                <select
                  aria-label={`Model for ${LABELS[role]}`}
                  value={general.roles[role] ?? ''}
                  onChange={(e) => {
                    answer.edited();
                    answer.remember(onSave(role, e.target.value));
                  }}
                >
                  <option value="">
                    {role === 'default' ? 'First provider’s model' : 'Use the default'}
                  </option>
                  {general.choices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {answer.saved && (
        <p className="ok" role="status">
          Saved.
        </p>
      )}
      {answer.error && (
        <p className="error" role="alert">
          {answer.error}
        </p>
      )}
    </>
  );
}
