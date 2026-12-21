import { describe, expect, it } from 'vitest';
import { createFolderWarning } from '../../../src/host/folders';

function watch() {
  const shown: string[] = [];
  return { shown, check: createFolderWarning((text) => shown.push(text)) };
}

describe('folders', () => {
  it('says nothing for no folder or one folder', () => {
    const { shown, check } = watch();

    check([]);
    check(['app']);

    expect(shown).toEqual([]);
  });

  it('names the folder in use when there are several', () => {
    const { shown, check } = watch();

    check(['app', 'server']);

    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain('"app"');
  });

  it('warns again only when the folder in use changes', () => {
    const { shown, check } = watch();

    check(['app', 'server']);
    check(['app', 'server', 'docs']);
    check(['server', 'app']);

    expect(shown).toHaveLength(2);
    expect(shown[1]).toContain('"server"');
  });

  it('warns again after going back to one folder', () => {
    const { shown, check } = watch();

    check(['app', 'server']);
    check(['app']);
    check(['app', 'server']);

    expect(shown).toHaveLength(2);
  });
});
