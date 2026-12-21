/**
 * The microphone button. A panel in VS Code is not given the microphone, so this
 * presses Windows+H, which opens Windows' own voice typing; Windows then types
 * into whatever box has the cursor. Karigar never hears or sends the sound.
 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';

type Run = (file: string, args: string[]) => Promise<unknown>;

/** Fixed text: nothing from a project, a model or the screen goes into it. */
const SCRIPT = [
  "$keys = Add-Type -Namespace Karigar -Name Keys -PassThru -MemberDefinition '",
  '[DllImport("user32.dll")] public static extern void ',
  "keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);';",
  // Windows down, H down, H up, Windows up.
  '$none = [System.UIntPtr]::Zero;',
  '$keys::keybd_event(0x5B,0,0,$none);',
  '$keys::keybd_event(0x48,0,0,$none);',
  '$keys::keybd_event(0x48,0,2,$none);',
  '$keys::keybd_event(0x5B,0,2,$none)',
].join('');

const run: Run = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (error) =>
      error ? reject(error) : resolve(undefined),
    );
  });

/** False when it could not be opened, so the user can be told the keys. */
export async function startVoiceTyping(
  platform: NodeJS.Platform = process.platform,
  start: Run = run,
): Promise<boolean> {
  if (platform !== 'win32') return false;
  // The full path: a program of the same name in the project must not be run.
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  try {
    await start(powershell, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT]);
    return true;
  } catch {
    return false;
  }
}
