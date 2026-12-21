import { describe, expect, it } from 'vitest';
import { StreamedText } from '../../../src/host/streamedText';

describe('streamedText', () => {
  it('gives the whole text after every piece of a short reply', () => {
    const streamed = new StreamedText();

    expect(streamed.add('m', 'Hel')).toBe('Hel');
    expect(streamed.add('m', 'lo')).toBe('Hello');
    expect([...streamed.waiting()]).toEqual([]);
  });

  it('gives a very long reply out far less often than it arrives', () => {
    const streamed = new StreamedText();
    const pieces = 100_000;
    let given = 0;
    for (let i = 0; i < pieces; i++) {
      if (streamed.add('m', 'twenty letters here ') !== undefined) given++;
    }

    expect(given).toBeLessThan(1_000);
  });

  it('hands over what is still waiting, once', () => {
    const streamed = new StreamedText();
    streamed.add('m', 'x'.repeat(1_000));
    streamed.add('m', 'end');

    const [first] = [...streamed.waiting()];

    expect(first).toEqual(['m', `${'x'.repeat(1_000)}end`]);
    expect([...streamed.waiting()]).toEqual([]);
  });
});
