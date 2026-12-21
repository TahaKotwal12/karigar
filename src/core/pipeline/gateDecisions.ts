/**
 * Checks an answer to a gate. The answer comes from the screen, which is not trusted:
 * a wrong shape is refused, so a gate can never be answered with something it did not ask.
 */
import * as z from 'zod';
import type { DecisionFor } from './gates';
import { planSchema } from './runSchema';
import type { Gate } from './types';

const line = (max: number) => z.string().trim().min(1).max(max);

/** Only the fields the person changed. No defaults: a missing field must stay as it is. */
const taskChanges = z.strictObject({
  title: line(200).optional(),
  description: z.string().trim().max(2000).optional(),
  done_when: z.array(line(500)).min(1).max(20).optional(),
  files_hint: z.array(line(300)).max(20).optional(),
});

const action = <A extends string>(name: A) => z.literal(name);

const decisions = {
  plan_approval: z.discriminatedUnion('action', [
    z.strictObject({ action: action('approve'), plan: planSchema.optional() }),
    z.strictObject({ action: action('cancel') }),
  ]),
  task_failed: z.discriminatedUnion('action', [
    z.strictObject({ action: action('retry') }),
    z.strictObject({ action: action('edit'), changes: taskChanges }),
    z.strictObject({ action: action('skip') }),
    z.strictObject({ action: action('stop') }),
  ]),
  budget: z.discriminatedUnion('action', [
    z.strictObject({ action: action('continue') }),
    z.strictObject({ action: action('stop') }),
  ]),
  need_test_command: z.discriminatedUnion('action', [
    z.strictObject({ action: action('command'), command: z.string().max(2_000) }),
    z.strictObject({ action: action('unverified') }),
    z.strictObject({ action: action('stop') }),
  ]),
  accept_result: z.discriminatedUnion('action', [
    z.strictObject({ action: action('accept') }),
    z.strictObject({ action: action('restore') }),
  ]),
} as const;

/** The decision, or undefined when it does not fit the gate. */
export function parseDecision<K extends Gate['kind']>(
  kind: K,
  data: unknown,
): DecisionFor[K] | undefined {
  return decisions[kind].safeParse(data).data as DecisionFor[K] | undefined;
}
