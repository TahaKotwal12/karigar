/**
 * TerminalPort on child_process, with a copy of what ran in an output panel.
 */
import type { ChildProcess } from 'node:child_process';
import * as vscode from 'vscode';
import type { TerminalPort, TerminalRequest, TerminalResult } from '../core/ports';
import { redact } from '../core/safety/redact';
import { killFamily, watch } from './runProcess';

const ANSI = /\u001b(\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(\u0007|\u001b\\)|[@-_])/g;

export class VsCodeTerminal implements TerminalPort {
  private channel?: vscode.OutputChannel;
  private disposed = false;
  private readonly running = new Set<ChildProcess>();

  /**
   * A copy of what ran, for the user to read. It gets whole texts, never single
   * chunks, because a secret split between two chunks would slip past.
   */
  private show(text: string): void {
    // A command can end after the extension has closed the panel.
    if (this.disposed) return;
    this.channel ??= vscode.window.createOutputChannel('Karigar Commands');
    this.channel.append(redact(text.replace(ANSI, '')));
  }

  async run(request: TerminalRequest): Promise<TerminalResult> {
    if (request.signal?.aborted) {
      return { exitCode: null, output: '', timedOut: false, aborted: true };
    }
    this.show(`\n> ${request.command}   (in ${request.cwd})\n`);
    const result = await watch(request, this.running);
    const status = result.timedOut
      ? 'timed out'
      : result.aborted
        ? 'stopped'
        : `exit ${result.exitCode ?? 'none'}`;
    this.show(`${result.output}\n[${status}]\n`);
    return result;
  }

  /** Stops whatever is still running. */
  dispose(): void {
    this.disposed = true;
    this.running.forEach(killFamily);
    this.channel?.dispose();
  }
}
