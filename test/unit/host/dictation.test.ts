import { describe, expect, it } from 'vitest';
import { startVoiceTyping } from '../../../src/host/dictation';

describe('host/dictation', () => {
  it('presses Windows+H through the system PowerShell, with a fixed script', async () => {
    const ran: { file: string; args: string[] }[] = [];
    const ok = await startVoiceTyping('win32', async (file, args) => {
      ran.push({ file, args });
    });
    expect(ok).toBe(true);
    expect(ran[0]?.file).toMatch(
      /System32[\\/]WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/,
    );
    expect(ran[0]?.args.join(' ')).toContain('keybd_event(0x5B');
    expect(ran[0]?.args).toContain('-NoProfile');
  });

  it('says no on other systems without running anything', async () => {
    let ran = 0;
    expect(await startVoiceTyping('linux', async () => void ran++)).toBe(false);
    expect(ran).toBe(0);
  });

  it('says no when PowerShell cannot do it', async () => {
    const fails = () => Promise.reject(new Error('blocked'));
    expect(await startVoiceTyping('win32', fails)).toBe(false);
  });
});
