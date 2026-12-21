import { describe, expect, it } from 'vitest';
import { parseDecision } from '../../../src/core/pipeline/gateDecisions';
import { task } from './taskHarness';

describe('parseDecision', () => {
  it('accepts each valid answer for its gate', () => {
    expect(parseDecision('plan_approval', { action: 'cancel' })).toEqual({
      action: 'cancel',
    });
    expect(parseDecision('task_failed', { action: 'skip' })).toEqual({ action: 'skip' });
    expect(parseDecision('budget', { action: 'continue' })).toEqual({
      action: 'continue',
    });
    expect(parseDecision('need_test_command', { action: 'unverified' })).toEqual({
      action: 'unverified',
    });
    expect(parseDecision('accept_result', { action: 'restore' })).toEqual({
      action: 'restore',
    });
  });

  it('accepts an edited plan with the approval', () => {
    const plan = { testCommand: null, language: 'TS', tasks: [task], risks: [] };
    expect(parseDecision('plan_approval', { action: 'approve', plan })).toEqual({
      action: 'approve',
      plan,
    });
  });

  it('accepts a typed test command and task changes', () => {
    expect(
      parseDecision('need_test_command', { action: 'command', command: 'npm test' }),
    ).toEqual({ action: 'command', command: 'npm test' });
    expect(
      parseDecision('task_failed', { action: 'edit', changes: { title: 'New' } }),
    ).toEqual({ action: 'edit', changes: { title: 'New' } });
  });

  it('refuses an answer that belongs to another gate', () => {
    expect(parseDecision('plan_approval', { action: 'retry' })).toBeUndefined();
    expect(parseDecision('accept_result', { action: 'skip' })).toBeUndefined();
    expect(parseDecision('budget', { action: 'accept' })).toBeUndefined();
  });

  it('refuses extra fields, wrong types and non-objects', () => {
    expect(parseDecision('budget', { action: 'stop', extra: 1 })).toBeUndefined();
    expect(parseDecision('need_test_command', { action: 'command' })).toBeUndefined();
    expect(
      parseDecision('need_test_command', { action: 'command', command: 5 }),
    ).toBeUndefined();
    expect(
      parseDecision('plan_approval', { action: 'approve', plan: { tasks: 'x' } }),
    ).toBeUndefined();
    expect(parseDecision('budget', 'stop')).toBeUndefined();
    expect(parseDecision('budget', null)).toBeUndefined();
  });
});

describe('parseDecision: editing a task', () => {
  it('does not fill in fields the person did not change', () => {
    expect(
      parseDecision('task_failed', { action: 'edit', changes: { title: 'T' } }),
    ).toEqual({
      action: 'edit',
      changes: { title: 'T' },
    });
  });

  it('refuses an empty title or an unknown field', () => {
    expect(
      parseDecision('task_failed', { action: 'edit', changes: { title: ' ' } }),
    ).toBeUndefined();
    expect(
      parseDecision('task_failed', { action: 'edit', changes: { id: 'x' } }),
    ).toBeUndefined();
  });
});
