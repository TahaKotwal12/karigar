import { describe, expect, it } from 'vitest';
import { createLogger, type LogEntry, type LogLevel } from '../../../src/core/logger';

const SECRET = 'sk-test-SECRET123';
const redact = (text: string) => text.replaceAll(SECRET, '[redacted]');

function setup(level?: LogLevel) {
  const entries: LogEntry[] = [];
  const logger = createLogger({
    sink: (entry) => entries.push(entry),
    redact,
    level,
    now: () => 42,
  });
  return { entries, logger };
}

describe('logger', () => {
  it('drops entries below the level when filtering', () => {
    const { entries, logger } = setup('warn');

    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');

    expect(entries.map((e) => e.level)).toEqual(['warn', 'error']);
  });

  it('records the time and info level by default', () => {
    const { entries, logger } = setup();

    logger.debug('hidden');
    logger.info('shown');

    expect(entries).toEqual([{ level: 'info', time: 42, message: 'shown' }]);
  });

  it('redacts the message and nested data when they hold secrets', () => {
    const { entries, logger } = setup();

    logger.info(`key ${SECRET}`, {
      list: [SECRET],
      deep: { url: `?k=${SECRET}` },
      map: new Map([[SECRET, SECRET]]),
      set: new Set([SECRET]),
      [SECRET]: 1,
    });

    expect(JSON.stringify(entries)).not.toContain(SECRET);
    expect(entries[0]?.message).toBe('key [redacted]');
  });

  it('redacts errors including their cause and extra fields', () => {
    const { entries, logger } = setup();
    const error = Object.assign(new Error(SECRET, { cause: new Error(SECRET) }), {
      body: SECRET,
    });

    logger.error('failed', error);

    const text = JSON.stringify(entries);
    expect(text).not.toContain(SECRET);
    expect(text).toContain('"body":"[redacted]"');
    expect(text).toContain('"cause"');
  });

  it('hides values under sensitive names even when the hook misses them', () => {
    const { entries, logger } = setup();

    logger.info('req', {
      Authorization: 'Bearer abc',
      apiKey: 'plain',
      'x-api-key': 'plain',
      password: ['plain'],
      inputTokens: 12,
    });

    expect(JSON.stringify(entries)).not.toContain('plain');
    expect(entries[0]?.data).toMatchObject({
      Authorization: '[redacted]',
      inputTokens: 12,
    });
  });

  it('handles circular data, throwing getters and binary data', () => {
    const { entries, logger } = setup();
    const data: Record<string, unknown> = { bytes: new Uint8Array([1]), n: 1n };
    data['self'] = data;
    Object.defineProperty(data, 'bad', {
      enumerable: true,
      get: () => {
        throw new Error('no');
      },
    });

    logger.info('x', data);

    expect(entries[0]?.data).toEqual({
      bytes: '[binary]',
      n: '1',
      self: '[circular]',
      bad: '[unreadable]',
    });
  });

  it('logs nothing raw when the redact hook throws', () => {
    const entries: LogEntry[] = [];
    const logger = createLogger({
      sink: (e) => entries.push(e),
      redact: () => {
        throw new Error('broken');
      },
    });

    logger.info(SECRET, { value: SECRET });

    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it('does not throw when the sink throws', () => {
    const logger = createLogger({
      sink: () => {
        throw new Error('disk full');
      },
      redact,
    });

    expect(() => logger.error('x')).not.toThrow();
  });
});

describe('logger sensitive names', () => {
  it.each(['tokens', 'private_key', 'privateKey', 'passwd', 'credentials'])(
    'hides a string stored under %s',
    (name) => {
      const entries: LogEntry[] = [];
      const logger = createLogger({ sink: (e) => entries.push(e), redact });

      logger.info('x', { [name]: 'plainvalue' });

      expect(JSON.stringify(entries)).not.toContain('plainvalue');
    },
  );
});
