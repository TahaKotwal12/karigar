import { vi } from 'vitest';

/** Just enough of the `vscode` module for the host adapters. */
export function fakeVscode() {
  const config = {
    inspect: vi.fn(),
    update: vi.fn(async () => {}),
  };
  return {
    config,
    ConfigurationTarget: { Global: 1 },
    ProgressLocation: { Notification: 15 },
    workspace: { getConfiguration: vi.fn(() => config) },
    commands: {
      registerCommand: vi.fn(() => ({ dispose: () => {} })),
    },
    window: {
      showQuickPick: vi.fn(),
      showInputBox: vi.fn(),
      showInformationMessage: vi.fn(),
      showWarningMessage: vi.fn(),
      showErrorMessage: vi.fn(),
      withProgress: vi.fn(
        (_options: unknown, task: (p: unknown, token: unknown) => unknown) =>
          task({}, { onCancellationRequested: () => ({ dispose: () => {} }) }),
      ),
    },
  };
}
