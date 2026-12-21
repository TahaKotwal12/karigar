/** The ENVIRONMENT lines of the system prompt. */

const NAMES: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux',
};

export function environmentDetails(input: {
  platform: NodeJS.Platform;
  root: string;
  /** From the clock port. */
  now: number;
}) {
  const { platform, root, now } = input;
  return {
    os: NAMES[platform] ?? platform,
    // What the terminal adapter really uses.
    shell: platform === 'win32' ? 'cmd.exe' : 'sh',
    date: new Date(now).toISOString().slice(0, 10),
    workspace_root: root,
  };
}
