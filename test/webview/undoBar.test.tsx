// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UndoBar } from '../../webview/src/components/UndoBar';

afterEach(cleanup);

const button = (name: string) => screen.getByRole('button', { name });

describe('UndoBar', () => {
  it('asks before it undoes, with the safe answer focused', () => {
    const onUndo = vi.fn();
    render(<UndoBar onUndo={onUndo} />);

    fireEvent.click(button('Undo last changes'));

    expect(onUndo).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(
      /your own edits and any Pipeline changes/,
    );
    expect(document.activeElement).toBe(button('Keep changes'));
    fireEvent.click(button('Yes, undo'));
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it('does nothing when the changes are kept', () => {
    const onUndo = vi.fn();
    render(<UndoBar onUndo={onUndo} />);
    fireEvent.click(button('Undo last changes'));

    fireEvent.click(button('Keep changes'));

    expect(onUndo).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(button('Undo last changes'));
  });
});
