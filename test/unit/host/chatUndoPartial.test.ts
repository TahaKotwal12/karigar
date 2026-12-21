import { describe, expect, it } from 'vitest';
import { ChatUndo, undoneText } from '../../../src/host/chatUndo';

describe('host/chatUndo with partial restore points', () => {
  it('drops the older point when what a reply changed cannot be known', async () => {
    const undo = new ChatUndo();
    undo.saw('journal-1');
    await undo.settle(async () => true);
    undo.startReply();
    undo.saw('journal-2');
    await undo.settle(async () => 'unknown');
    expect(undo.point).toBeUndefined();
  });

  it('says that only the edited files were put back', () => {
    expect(undoneText([], 'journal-2')).toContain('commands');
    expect(undoneText([], 'abc1234')).not.toContain('commands');
  });
});
