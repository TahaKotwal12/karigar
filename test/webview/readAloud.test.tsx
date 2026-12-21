// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadAloud, spoken } from '../../webview/src/components/ReadAloud';

interface Utterance {
  text: string;
  voice?: unknown;
  onend?: () => void;
}

let said: Utterance[];
let cancelled: number;
let voices: { lang: string; localService: boolean; name: string }[];

beforeEach(() => {
  said = [];
  cancelled = 0;
  voices = [{ lang: 'en-IN', localService: true, name: 'local' }];
  vi.stubGlobal('speechSynthesis', {
    speak: (u: Utterance) => said.push(u),
    cancel: () => cancelled++,
    getVoices: () => voices,
  });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(readonly text: string) {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });

describe('ReadAloud', () => {
  it('reads the reply without its Markdown marks, then can be stopped', () => {
    render(<ReadAloud text={'# Done\nI made **two** files. See `a.ts`.'} />);
    fireEvent.click(button('Read the last reply aloud'));
    expect(said.map((u) => u.text).join(' ')).toBe('Done I made two files. See a.ts.');
    const before = cancelled;
    fireEvent.click(button('Stop reading'));
    expect(cancelled).toBeGreaterThan(before);
    expect(button('Read the last reply aloud')).toBeTruthy();
  });

  it('goes back to the speaker when the reading ends', () => {
    render(<ReadAloud text="Hello." />);
    fireEvent.click(button('Read the last reply aloud'));
    act(() => said.at(-1)?.onend?.());
    expect(button('Read the last reply aloud')).toBeTruthy();
  });

  it('goes back to the speaker when the voice fails', () => {
    render(<ReadAloud text="Hello." />);
    fireEvent.click(button('Read the last reply aloud'));
    act(() => (said.at(-1) as { onerror?: () => void }).onerror?.());
    expect(button('Read the last reply aloud')).toBeTruthy();
  });

  it('keeps file names whole and skips table lines', () => {
    expect(spoken('| a |\n|---|\nSee my_file.py.')).toBe('a See my_file.py.');
  });

  it('only uses a voice that works on this computer', () => {
    voices = [{ lang: 'en-US', localService: false, name: 'online' }];
    render(<ReadAloud text="Hello." />);
    fireEvent.click(button('Read the last reply aloud'));
    expect(said).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toContain('voice');
  });

  it('cannot be pressed before there is a reply', () => {
    render(<ReadAloud />);
    expect(button('Read the last reply aloud')).toHaveProperty('disabled', true);
  });

  it('is not shown where the computer cannot speak', () => {
    vi.unstubAllGlobals();
    render(<ReadAloud text="Hello." />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says "code" instead of reading code blocks out', () => {
    expect(spoken('Before\n```ts\nconst a = 1;\n```\nAfter [link](http://x)')).toBe(
      'Before (code) After link',
    );
  });
});
