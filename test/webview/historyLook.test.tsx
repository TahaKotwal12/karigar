// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HistoryList, shortTitle, when } from '../../webview/src/components/HistoryList';

afterEach(cleanup);

describe('HistoryList: a tidy list', () => {
  it('shows a chat name on one line, without the attached file names', () => {
    expect(shortTitle('build a page\n\n📎 shop-brief.docx')).toBe('build a page');
    expect(shortTitle('  fix   the\nbug ')).toBe('fix the bug');
    expect(shortTitle('📎 a.png')).toBe('📎 a.png');
    expect(shortTitle('')).toBe('Untitled chat');
  });

  it('says today and yesterday instead of a long date', () => {
    const now = new Date(2026, 11, 11, 13, 0).getTime();
    expect(when(new Date(2026, 11, 11, 9, 5).getTime(), now)).toMatch(/^Today, /);
    expect(when(new Date(2026, 11, 10, 9, 5).getTime(), now)).toMatch(/^Yesterday, /);
    expect(when(new Date(2026, 11, 1, 9, 5).getTime(), now)).not.toMatch(/day,/);
    expect(when(new Date(2025, 11, 1).getTime(), now)).toContain('2025');
  });

  it('has a heading, and a bin button that still says what it deletes', () => {
    render(
      <HistoryList
        chats={{
          status: 'ready',
          list: [{ id: '1', title: 'build a page\n\n📎 a.docx', updatedAt: 0 }],
        }}
        busy={false}
        onOpen={() => {}}
        onDelete={() => {}}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Saved chats' })).toBeTruthy();
    const bin = screen.getByRole('button', { name: 'Delete chat: build a page' });
    expect(bin.textContent).toBe('');
    expect(bin.querySelector('svg')).toBeTruthy();
  });
});
