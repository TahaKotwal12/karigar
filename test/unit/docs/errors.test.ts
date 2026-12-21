import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as errors from '../../../src/core/errors';
import notErrors from './notErrors.json';
import { allSentences, sentencesIn } from './sentences';

const guide = readFileSync(join(__dirname, '../../../docs/ERRORS.md'), 'utf8');

/** The table rows of the guide: message, why, what to do. */
const rows = guide
  .split(/\r?\n/)
  .filter((line) => line.startsWith('| ') && !line.startsWith('| What you see'))
  .map((line) =>
    line
      .slice(1, -1)
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim().replaceAll('\\|', '|')),
  );

const listed = new Set(rows.map(([message]) => message ?? ''));
const other = new Set<string>(notErrors);
const written = allSentences();

describe('sentencesIn', () => {
  it('finds strings, filled-in templates and screen text', () => {
    const code = `
      const a = 'It broke badly.';
      const b = \`The file \${name} is gone.\`;
      const c = 'Could not read: ' + why;
      const d = <p>
        Nothing was
        saved.
      </p>;
      const e = 'oneword.';
      const f = <p className="Two Words">{'<div>Page markup here.</div>'}</p>;`;

    expect(sentencesIn(code, 'x.tsx')).toEqual([
      'It broke badly.',
      'The file … is gone.',
      'Could not read: …',
      'Nothing was saved.',
    ]);
  });
});

describe('sentencesIn: the awkward ones', () => {
  it('finds short and unpunctuated messages', () => {
    const code = `
      const a = 'Not allowed.';
      const b = 'Could not copy';
      const c = \`Stopped: \${why}.\`;
      const d = \`the limit of \${n} tokens was reached\`;
      const e = 'lane selected';`;

    expect(sentencesIn(code)).toEqual([
      'Not allowed.',
      'Could not copy',
      'Stopped: ….',
      'the limit of … tokens was reached',
    ]);
  });

  it('looks inside the filled-in parts too', () => {
    const code = `
      const a = \`Karigar said: \${x ? 'Saving failed badly.' : ''}\`;
      const b = 'Karigar: ' + (x ? 'The first failed.' : 'The second failed.');`;

    expect(sentencesIn(code)).toEqual([
      'Karigar said: …',
      'Saving failed badly.',
      'Karigar: …',
      'The first failed.',
      'The second failed.',
    ]);
  });
});

describe('docs/ERRORS.md', () => {
  it('covers every sentence in the code, or marks it as not an error', () => {
    const missing = [...written]
      .filter(([text]) => !listed.has(text) && !other.has(text))
      .map(([text, file]) => `${file}: ${text}`);

    // New message? Add it to docs/ERRORS.md, or to notErrors.json if it is not one.
    expect(missing).toEqual([]);
  });

  it('holds no message that the code no longer has', () => {
    expect([...listed].filter((text) => !written.has(text))).toEqual([]);
    expect([...other].filter((text) => !written.has(text))).toEqual([]);
  });

  it('puts no message in both places, or twice', () => {
    expect([...listed].filter((text) => other.has(text))).toEqual([]);
    expect(rows.length).toBe(listed.size);
  });

  it('says why and what to do for every message', () => {
    expect(rows.length).toBeGreaterThan(200);
    expect(rows.filter((row) => row.length !== 3 || row.some((c) => !c))).toEqual([]);
  });
});

/** One of every typed error, with each of its variants. */
function everyError(): errors.KarigarError[] {
  const secretless = (text: string) => text;
  const codes = <T extends string>(...all: T[]) => all;
  return [
    new errors.AuthError(),
    new errors.RateLimitError(),
    new errors.RateLimitError({ retryAfterMs: 2000 }),
    new errors.ContextLengthError(),
    new errors.TimeoutError(),
    new errors.NetworkError(),
    new errors.ProviderError(500, '', secretless),
    new errors.StreamError(),
    new errors.ReplyTooLongError(),
    new errors.ContentBlockedError('SAFETY'),
    new errors.ToolCallError('malformed', ''),
    new errors.ConfigError(),
    ...codes<'kind' | 'size'>('kind', 'size').map((code) => new errors.ImageError(code)),
    ...codes<ConstructorParameters<typeof errors.DocumentError>[0]>(
      'damaged',
      'old',
      'large',
      'pdf',
      'nopdf',
      'empty',
      'kind',
    ).map((code) => new errors.DocumentError(code)),
    ...codes<ConstructorParameters<typeof errors.McpError>[0]>(
      'address',
      'auth',
      'connect',
      'reply',
      'command',
    ).map((code) => new errors.McpError(code)),
    new errors.PolicyDeniedError('', secretless),
    ...codes<errors.FileSystemErrorCode>(
      'not_found',
      'is_directory',
      'not_directory',
      'not_empty',
      'invalid_move',
      'unavailable',
    ).map((code) => new errors.FileSystemError(code, 'x')),
    ...codes<errors.CheckpointProblem>(
      'disabled',
      'failed',
      'unknown_snapshot',
      'partial',
    ).map((code) => new errors.CheckpointError(code)),
    ...codes<errors.PipelineStateProblem>(
      'illegal_move',
      'damaged_run',
      'unknown_run',
      'invalid_run',
    ).map((code) => new errors.PipelineStateError(code)),
  ];
}

describe('typed errors', () => {
  const NEXT_STEP =
    /\b(try|check|start|pick|open|wait|ask|reword|do it|empty|close|undo)\b/i;

  it('each tell the person what to do next', () => {
    const silent = everyError()
      .map((error) => error.userMessage)
      .filter((message) => !NEXT_STEP.test(message));

    expect(silent).toEqual([]);
  });

  it('are all covered by the check above', () => {
    const classes = Object.entries(errors)
      .filter(([name]) => name.endsWith('Error') && name !== 'KarigarError')
      .map(([name]) => name);
    const seen = new Set(everyError().map((error) => error.name));
    // Stopping is the person's own choice, and a setup problem brings its own words.
    const apart = ['AbortedError', 'PipelineSetupError'];

    expect(classes.filter((n) => !seen.has(n) && !apart.includes(n))).toEqual([]);
  });
});
