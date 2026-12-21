/**
 * Blacks out keys in a run before it is saved. Only free text is touched, never ids or
 * statuses. A test command that would change is not saved at all: a damaged command
 * must not be run after a resume, where it is looked for (or asked for) again.
 */
import type { Redact } from '../errors';
import type { Gate, Plan, Run } from './types';

function hidePlan(plan: Plan, hide: Redact): Plan {
  const { testCommand } = plan;
  return {
    ...plan,
    testCommand: testCommand && hide(testCommand) === testCommand ? testCommand : null,
    risks: plan.risks.map(hide),
    tasks: plan.tasks.map((task) => ({
      ...task,
      title: hide(task.title),
      description: hide(task.description),
      doneWhen: task.doneWhen.map(hide),
      filesHint: task.filesHint.map(hide),
    })),
  };
}

function hideGate(gate: Gate, hide: Redact): Gate {
  if (gate.kind === 'accept_result') return { ...gate, summary: hide(gate.summary) };
  if (gate.kind === 'task_failed' || gate.kind === 'budget') {
    return { ...gate, explanation: hide(gate.explanation) };
  }
  return gate;
}

export function hideRun(run: Run, hide: Redact): Run {
  const { testCommand, plan, gate, ...rest } = run;
  return {
    ...rest,
    requirement: hide(run.requirement),
    warnings: run.warnings.map((w) => ({ ...w, message: hide(w.message) })),
    ...(testCommand !== undefined &&
      hide(testCommand) === testCommand && { testCommand }),
    ...(plan && { plan: hidePlan(plan, hide) }),
    ...(gate && { gate: hideGate(gate, hide) }),
  };
}
