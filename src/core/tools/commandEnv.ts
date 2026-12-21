/** The environment a command gets: the user's, minus anything secret. */
import { redact } from '../safety/redact';

const SECRET_NAME =
  /(_KEY|KEYS|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS|APIKEY|_PAT|_PWD|AUTH|AUTH_CONFIG)(_ID|S)?$/i;
const SECRET_WORD = /(^|_)(SECRET|PASSWORD|PASSPHRASE)(_|$)/i;

/** Git settings that name programs git would start by itself, or let one in. */
const GIT_GUARDS: [key: string, value: string][] = [
  ['core.fsmonitor', 'false'],
  ['log.showSignature', 'false'],
  // A folder inside the project must not pose as a repository with its own rules.
  ['safe.bareRepository', 'explicit'],
];

export function scrubEnv(source: Record<string, string | undefined>) {
  const env: Record<string, string> = {};
  const removed: string[] = [];
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    // The second test catches things like a password inside a database address.
    const named = SECRET_NAME.test(name) || SECRET_WORD.test(name);
    if (named || redact(value) !== value) removed.push(value);
    else env[name] = value;
  }
  return { env, removed };
}

export function commandEnv(source: Record<string, string | undefined>) {
  const { env, removed } = scrubEnv(source);
  // Windows: do not run a "git.exe" lying in the current folder.
  env.NoDefaultCurrentDirectoryInExePath = '1';
  // Added after any settings of this kind the user already has.
  const first = Number(env.GIT_CONFIG_COUNT) || 0;
  GIT_GUARDS.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${first + i}`] = key;
    env[`GIT_CONFIG_VALUE_${first + i}`] = value;
  });
  env.GIT_CONFIG_COUNT = String(first + GIT_GUARDS.length);
  return { env, removed };
}
