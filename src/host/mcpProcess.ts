/** A plug-in server that is a program on this computer, one JSON message per line. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { AbortedError, McpError } from '../core/errors';
import type { McpTransport } from '../core/mcp/client';
import { hideKey, isAnswer, parseLine, resultOf, type RpcMessage } from '../core/mcp/rpc';
import { redact } from '../core/safety/redact';
import { killFamily } from './runProcess';

const TIMEOUT_MS = 120_000;
const MAX_LINE = 8_000_000;
const ERRORS_KEPT = 2000;

export interface ProcessOptions {
  command: string;
  args: readonly string[];
  cwd: string;
  env: Record<string, string>;
  /** The saved key, blacked out if the program repeats it. */
  secret?: string;
  timeoutMs?: number;
}

/**
 * Windows needs its shell to start "npx" and other .cmd files, so nothing the
 * shell would read as an instruction is allowed through.
 */
export function commandLine(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform,
  systemRoot = process.env.SystemRoot ?? 'C:\\Windows',
) {
  if (platform !== 'win32' || command.toLowerCase().endsWith('.exe')) {
    return { file: command, args: [...args], verbatim: false };
  }
  const parts = [command, ...args];
  if (parts.some((part) => /["&|<>^%!\r\n]/.test(part))) throw new McpError('command');
  // A backslash before the closing quote would swallow it.
  const quote = (part: string) => `"${part.replace(/\\+$/, '$&$&')}"`;
  // A quoted bare name breaks "npx.cmd": it can no longer tell which folder it is in.
  const name = /^[A-Za-z0-9_.:\\/-]+$/.test(command) ? command : quote(command);
  const quoted = [name, ...args.map(quote)].join(' ');
  return {
    file: `${systemRoot}\\System32\\cmd.exe`,
    args: ['/d', '/s', '/c', `"${quoted}"`],
    verbatim: true,
  };
}

interface Waiting {
  answer(message: RpcMessage): void;
  fail(error: Error): void;
}

export function processTransport(options: ProcessOptions): McpTransport {
  const waiting = new Map<number, Waiting>();
  let child: ChildProcess | undefined;
  let gone = false;
  let errors = '';
  let pending = '';
  let next = 0;

  const send = (message: object) =>
    child?.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  const stopped = () =>
    new McpError('connect', {
      detail: redact(hideKey(errors.trim(), options.secret)).slice(-180),
    });

  function end(): void {
    if (gone) return;
    gone = true;
    waiting.forEach((call) => call.fail(stopped()));
    waiting.clear();
    if (child) killFamily(child);
  }

  function read(line: string): void {
    const message = parseLine(line);
    if (!message) return;
    const { id, method } = message;
    if (method !== undefined) {
      // The server asking us something: only "are you there?" is supported.
      if (id === undefined || id === null) return;
      if (method === 'ping') send({ id, result: {} });
      else send({ id, error: { code: -32601, message: 'Not supported' } });
      return;
    }
    if (typeof id === 'number' && isAnswer(message, id)) {
      waiting.get(id)?.answer(message);
    }
  }

  function start(): void {
    const { file, args, verbatim } = commandLine(
      options.command,
      options.args,
      process.platform,
      options.env.SystemRoot || undefined,
    );
    mkdirSync(options.cwd, { recursive: true });
    child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop() ?? '';
      lines.forEach(read);
      if (pending.length > MAX_LINE) end();
    });
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      errors = (errors + chunk).slice(-ERRORS_KEPT);
    });
    child.stdin?.on('error', () => end());
    child.on('error', end);
    // "close", not "exit": the last error text has arrived by then.
    child.on('close', end);
  }

  return {
    async request(method, params, signal) {
      if (signal?.aborted) throw new AbortedError();
      if (gone) throw stopped();
      if (!child) {
        try {
          start();
        } catch (error) {
          if (error instanceof McpError) throw error;
          throw new McpError('connect', { cause: error });
        }
      }
      const id = ++next;
      let timer: NodeJS.Timeout | undefined;
      let abort = () => {};
      try {
        const message = await new Promise<RpcMessage>((answer, fail) => {
          waiting.set(id, { answer, fail });
          timer = setTimeout(
            () => fail(new McpError('connect', { detail: 'no answer in time' })),
            options.timeoutMs ?? TIMEOUT_MS,
          );
          abort = () => fail(new AbortedError());
          signal?.addEventListener('abort', abort, { once: true });
          send({ id, method, params });
        });
        return resultOf(message, options.secret);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        waiting.delete(id);
      }
    },
    async notify(method) {
      send({ method });
    },
    close: end,
    alive: () => !gone,
  };
}
