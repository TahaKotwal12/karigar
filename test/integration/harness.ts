/** A very small test runner: these few tests do not need a testing library. */
import { appendFileSync } from 'node:fs';

const TIMEOUT_MS = 60_000;

interface Case {
  name: string;
  body(): Promise<void>;
}

const cases: Case[] = [];

/** VS Code does not pass a test's output on, so it also goes to a file. */
export function say(line: string): void {
  console.log(line);
  const file = process.env.KARIGAR_ITEST_LOG;
  if (file) appendFileSync(file, `${line}\n`);
}

export const test = (name: string, body: () => Promise<void>) => {
  cases.push({ name, body });
};

/** Waits until `read` gives something, or fails saying what never happened. */
export async function waitFor<T>(
  what: string,
  read: () => T | undefined | false | Promise<T | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function timed(item: Case): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The test took too long.')), TIMEOUT_MS);
  });
  try {
    await Promise.race([item.body(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs the tests one after another, in the order they were written. */
export async function runAll(): Promise<void> {
  let failed = 0;
  for (const item of cases) {
    try {
      await timed(item);
      say(`  ok   ${item.name}`);
    } catch (error) {
      failed++;
      say(`  FAIL ${item.name}\n${(error as Error).stack ?? String(error)}`);
    }
  }
  say(`\n${cases.length - failed} of ${cases.length} integration tests passed`);
  // A run with no tests would otherwise look like success.
  if (failed || !cases.length) throw new Error(`${failed} integration tests failed`);
}
