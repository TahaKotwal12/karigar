import { describe, expect, it } from 'vitest';
import { createLogBook } from '../../../src/host/logBook';

function book(level: () => unknown = () => 'info') {
  const lines: string[] = [];
  const made = createLogBook({
    write: (line) => lines.push(line),
    level,
    redact: (text) => text.replaceAll('hunter2', '[redacted]'),
    now: () => Date.UTC(2026, 0, 2, 3, 4, 5),
  });
  return { ...made, lines };
}

describe('log book', () => {
  it('writes the time, level, message and data on one line', () => {
    const { logger, lines } = book();

    logger.warn('provider request failed', { status: 500 });

    expect(lines).toEqual([
      '2026-01-02T03:04:05.000Z [warn] provider request failed {"status":500}',
    ]);
  });

  it('follows the level setting as it changes, and reads a bad one as info', () => {
    let level: unknown = 'error';
    const { logger, lines } = book(() => level);

    logger.warn('one');
    level = 'debug';
    logger.debug('two');
    level = 'loud';
    logger.debug('three');
    logger.info('four');

    expect(lines.map((line) => line.split('] ')[1])).toEqual(['two', 'four']);
  });

  it('hides secrets in messages and data', () => {
    const { logger, lines } = book();

    logger.error('key hunter2', new Error('also hunter2'));

    expect(lines.join()).not.toContain('hunter2');
  });

  it('remembers only the newest 500 lines', () => {
    const { logger, recent } = book();

    for (let i = 0; i < 600; i++) logger.info(`line ${i}`);

    expect(recent()).toHaveLength(500);
    expect(recent().at(-1)).toContain('line 599');
  });

  it('logs a problem as its kind and place, never its words', () => {
    const { problem, lines } = book();
    const error = Object.assign(new SyntaxError('private words\n    at the cafe'), {
      body: 'private reply',
      path: '/home/dana/secret.ts',
      code: 'ENOENT',
      cause: new Error('private cause'),
    });

    problem(error);
    problem('private string');

    const text = lines.join('\n');
    expect(text).not.toMatch(/private|cafe|secret\.ts/);
    expect(text).toContain('SyntaxError');
    expect(text).toContain('ENOENT');
    expect(text).toMatch(/logBook\.test\.ts:\d+/);
  });

  it('does not take a line of the message for a place in the code', () => {
    const { problem, lines } = book();

    problem(
      new Error(
        'Could not parse:\n    at Acme payroll for John:12:5\n  at x (clients.csv:3:1)',
      ),
    );

    expect(lines.join()).not.toMatch(/Acme|clients\.csv/);
    expect(lines.join()).toMatch(/logBook\.test\.ts:\d+/);
  });

  it('gives no places when the message was changed after the error was made', () => {
    const { problem, lines } = book();
    const error = new Error('first');
    void error.stack;
    error.message = 'second';

    problem(error);

    expect(lines.join()).toContain('"at":[]');
  });

  it('names each tool only at the debug level', () => {
    let level = 'info';
    const { note, lines } = book(() => level);
    const asked = (name: string) =>
      note({ type: 'tool_requested', call: { id: '1', name, input: 'private' } });

    asked('read_file');
    level = 'debug';
    asked('read_file');
    asked('Acme billing');

    expect(lines.map((line) => line.slice(25))).toEqual([
      '[debug] Tool: read_file',
      '[debug] Tool: unknown',
    ]);
  });

  it('does not break the caller when the level cannot be read', () => {
    const { logger, lines } = book(() => {
      throw new Error('settings broke');
    });

    expect(() => logger.error('x')).not.toThrow();
    expect(lines).toHaveLength(1);
  });

  it('notes the errors, warnings and endings of a run, and nothing else', () => {
    const { note, lines } = book();

    note({ type: 'text_delta', messageId: 'm', text: 'words' });
    note({ type: 'warning', message: 'private words' });
    note({ type: 'error', userMessage: 'It broke.', retryable: false });
    note({ type: 'run_finished', status: 'failed' });

    expect(lines.map((line) => line.slice(25))).toEqual([
      '[warn] A warning was shown.',
      '[error] It broke.',
      '[info] Run finished: failed',
    ]);
  });
});
