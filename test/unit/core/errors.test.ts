import { describe, expect, it } from 'vitest';
import * as errors from '../../../src/core/errors';

const SECRET = 'sk-test-SECRET123';
const cause = new Error(`request failed with ${SECRET}`);
const redact = (text: string) => text.replaceAll(SECRET, '[redacted]');

const cases: [errors.KarigarError, string, boolean][] = [
  [new errors.AuthError({ cause }), 'AuthError', false],
  [new errors.RateLimitError({ cause, retryAfterMs: 2000 }), 'RateLimitError', true],
  [new errors.ContextLengthError({ cause }), 'ContextLengthError', false],
  [new errors.TimeoutError({ cause }), 'TimeoutError', true],
  [new errors.NetworkError({ cause }), 'NetworkError', true],
  [new errors.ProviderError(500, SECRET, redact, { cause }), 'ProviderError', true],
  [new errors.StreamError({ cause }), 'StreamError', true],
  [new errors.ToolCallError('malformed', 'again', { cause }), 'ToolCallError', true],
  [new errors.ContentBlockedError('SAFETY', { cause }), 'ContentBlockedError', false],
  [new errors.AbortedError({ cause }), 'AbortedError', false],
  [new errors.ConfigError({ cause }), 'ConfigError', false],
  [new errors.PolicyDeniedError(`run ${SECRET}`, redact), 'PolicyDeniedError', false],
  [new errors.FileSystemError('not_found', `/w/${SECRET}`), 'FileSystemError', false],
];

describe('errors', () => {
  it.each(cases)('has plain words and a retry flag: %s', (error, name, retryable) => {
    expect(error).toBeInstanceOf(errors.KarigarError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe(name);
    expect(error.retryable).toBe(retryable);
    expect(error.userMessage.length).toBeGreaterThan(10);
  });

  it.each(cases)('never puts a secret in the messages: %s', (error) => {
    expect(error.userMessage).not.toContain(SECRET);
    expect(error.message).not.toContain(SECRET);
  });

  it('redacts the stored body and reason when built', () => {
    expect(new errors.ProviderError(400, `key ${SECRET}`, redact).body).toBe(
      'key [redacted]',
    );
    expect(new errors.PolicyDeniedError(SECRET, redact).reason).toBe('[redacted]');
  });

  it.each([
    [400, false],
    [404, false],
    [408, true],
    [503, true],
  ])('decides retry from status %i', (status, retryable) => {
    expect(new errors.ProviderError(status, '', redact).retryable).toBe(retryable);
  });

  it('mentions the wait when retry-after is known', () => {
    expect(new errors.RateLimitError({ retryAfterMs: 1500 }).userMessage).toContain(
      '2 seconds',
    );
  });

  it.each([
    [1000, 'in 1 second.'],
    [59_000, 'in 59 seconds.'],
    [600_000, 'in about 10 minutes.'],
    [41_053_000, 'in about 11 hours.'],
  ])('says a wait of %i ms in words people use', (retryAfterMs, words) => {
    expect(new errors.RateLimitError({ retryAfterMs }).userMessage).toContain(words);
  });

  it.each([
    [41_053_000, 'in about 11 hours'],
    [5000, 'tomorrow'],
    [undefined, 'tomorrow'],
  ])("says that the day's limit is used up (wait %s)", (retryAfterMs, words) => {
    const error = new errors.RateLimitError({ retryAfterMs, daily: true });

    expect(error.userMessage).toContain("Today's limit for this model is used up.");
    expect(error.userMessage).toContain(words);
    expect(error.userMessage).toContain('pick another model');
    expect(error.retryable).toBe(false);
  });

  it.each([undefined, -5, Number.NaN])('omits the wait when retry-after is %s', (ms) => {
    const error = new errors.RateLimitError({ retryAfterMs: ms });

    expect(error.retryAfterMs).toBeUndefined();
    expect(error.userMessage).not.toMatch(/seconds|NaN/);
  });
});
