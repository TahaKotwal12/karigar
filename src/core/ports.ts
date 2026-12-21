/**
 * Ports: the only way core talks to the outside world. Think of them as wall
 * sockets; src/host plugs VS Code into them and tests plug in fakes.
 * All paths are absolute. Core must confine them to the workspace before calling.
 */
import type { WriteImpact } from './types';

/** 'missing' is a symlink whose target does not exist. */
export type EntryType = 'file' | 'directory' | 'missing';

export interface FileStat {
  /** Type of the target when the path is a symlink. */
  type: EntryType;
  size: number;
  isSymlink: boolean;
}

export interface DirectoryEntry {
  name: string;
  type: EntryType;
  /** Check this before walking into a folder: links can loop or leave the workspace. */
  isSymlink: boolean;
}

/** File access. Failures are thrown as FileSystemError. */
export interface FileSystemPort {
  readFile(path: string): Promise<Uint8Array>;
  /** Creates missing parent folders. */
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /** Adds to the end, creating the file and folders if needed. For JSONL logs. */
  appendFile(path: string, data: Uint8Array): Promise<void>;
  /** Replaces `to` if it exists, keeping its permissions. Used for atomic writes. */
  rename(from: string, to: string): Promise<void>;
  /** undefined when nothing is there. A broken symlink is NOT nothing. */
  stat(path: string): Promise<FileStat | undefined>;
  readDirectory(path: string): Promise<DirectoryEntry[]>;
  createDirectory(path: string): Promise<void>;
  delete(path: string, options?: { recursive?: boolean }): Promise<void>;
  /** The path with every symlink followed. */
  realPath(path: string): Promise<string>;
}

export interface TerminalRequest {
  command: string;
  cwd: string;
  timeoutMs: number;
  /** The complete environment for the child: never merge in process.env. Callers remove secrets first. */
  env: Record<string, string>;
  signal?: AbortSignal;
  /** Raw pieces: redact before showing, and mind secrets split between two. */
  onOutput?: (chunk: string) => void;
}

export interface TerminalResult {
  /** null when the process was killed. */
  exitCode: number | null;
  /** stdout and stderr in the order they arrived. */
  output: string;
  timedOut: boolean;
  aborted: boolean;
}

/** Runs shell commands. It does not apply policy: check that before calling. */
export interface TerminalPort {
  run(request: TerminalRequest): Promise<TerminalResult>;
}

export type ApprovalRequest = {
  /** Ties the approval card to its tool_requested event. */
  toolUseId?: string;
} & (
  | {
      kind: 'write';
      path: string;
      before: string | null;
      after: string;
      diff: string;
      /** Changes what runs later: never approve this one automatically. */
      sensitive?: boolean;
      /** Who uses what changes. Asked for only when a card is shown; it must not fail. */
      impact?: (signal?: AbortSignal) => Promise<WriteImpact | undefined>;
    }
  | { kind: 'delete'; paths: string[]; reason: string }
  | { kind: 'exec'; command: string; cwd: string; reason: string }
  | { kind: 'read'; path: string; reason: string }
  /** A call to a plug-in server's tool. */
  | { kind: 'tool'; server: string; tool: string; args: string }
);

export type ApprovalDecision =
  /** `editedContent` is set when the human changed a write before approving. */
  { approved: true; editedContent?: string } | { approved: false; reason?: string };

/** Asks the human. Rejects with AbortedError when the signal aborts. */
export interface ApprovalPort {
  request(request: ApprovalRequest, signal?: AbortSignal): Promise<ApprovalDecision>;
}

/** Shows a proposed change side by side. Nothing is opened until `show` is called. */
export interface DiffViewerPort {
  show(id: string, doc: { path: string; before: string; after: string }): Promise<void>;
  /** Drops what `show` kept for this request. */
  forget(id: string): void;
}

/** API keys. Implemented with VS Code SecretStorage; never log the values. */
export interface SecretsPort {
  get(key: string): Promise<string | undefined>;
  store(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Non-secret settings. Values are unvalidated: parse them before use. */
export interface SettingsPort {
  get(key: string): unknown;
  update(key: string, value: unknown): Promise<void>;
}

export interface ClockPort {
  /** Milliseconds since 1970. */
  now(): number;
  /** Rejects with AbortedError when the signal aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export interface GitResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs git against a separate git folder, never the user's own repository. */
export interface GitPort {
  isAvailable(): Promise<boolean>;
  /**
   * `args` are passed as a list, never through a shell.
   * Rejects with AbortedError when the signal aborts.
   */
  run(
    args: readonly string[],
    options: { gitDir: string; workTree: string; signal?: AbortSignal },
  ): Promise<GitResult>;
}

/** PDF work. It is a large library, so the host loads it only when first needed. */
export interface PdfPort {
  /** The words of every page. */
  text(data: Uint8Array): Promise<string>;
  /** A new PDF from simple Markdown. `replaced` counts letters its font lacks. */
  make(markdown: string): Promise<{ data: Uint8Array; replaced: number }>;
}

/** One error or warning from the editor. Lines and columns start at 1. */
export interface Problem {
  /** Absolute. */
  path: string;
  line: number;
  column: number;
  severity: 'error' | 'warning';
  message: string;
  source?: string;
}

export interface ProblemsPort {
  list(signal?: AbortSignal): Promise<Problem[]>;
}

/** A named thing in code. Lines and columns start at 1. */
export interface CodeSymbol {
  name: string;
  kind: string;
  /** Absolute. */
  path: string;
  line: number;
  column: number;
  /** How deep inside other symbols of the same file. */
  depth: number;
  /** The last line of what it covers, when the engine says. */
  endLine?: number;
}

export interface Place {
  /** Absolute. */
  path: string;
  line: number;
}

/** What the editor knows about the code. Empty answers when it knows nothing. */
export interface CodeIndexPort {
  /** `mayLoad` says which files may be opened to wake a sleeping engine. */
  symbols(
    query: string,
    mayLoad: (path: string) => Promise<boolean>,
    signal?: AbortSignal,
  ): Promise<CodeSymbol[]>;
  /** Nothing at all when the engine did not answer: that is not "no symbols". */
  fileSymbols(path: string, signal?: AbortSignal): Promise<CodeSymbol[] | undefined>;
  /** Whether the editor holds changes to this file that are not saved. */
  unsaved?(path: string): boolean;
  /** Nothing at all when the engine did not answer: that is not "no uses". */
  references(symbol: CodeSymbol, signal?: AbortSignal): Promise<Place[] | undefined>;
  /** Paths relative to the workspace, at most `limit`. */
  files(limit: number, signal?: AbortSignal): Promise<string[]>;
}
