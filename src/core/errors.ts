export type Redact = (text: string) => string;

export interface ErrorOptions {
  cause?: unknown;
}

/**
 * Base class. `userMessage` is built from fixed text and numbers only, so secrets
 * cannot reach it. `cause` may hold raw data: log it only through the logger.
 */
export abstract class KarigarError extends Error {
  abstract override readonly name: string;

  protected constructor(
    readonly userMessage: string,
    readonly retryable: boolean,
    options: ErrorOptions = {},
  ) {
    super(userMessage, { cause: options.cause });
  }
}

export class AuthError extends KarigarError {
  readonly name = 'AuthError';
  constructor(options?: ErrorOptions) {
    super(
      'The provider rejected your API key. Check the key and try again.',
      false,
      options,
    );
  }
}

/** A wait as people say it: "40 seconds", "about 10 minutes", "about 11 hours". */
export function waitInWords(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds === 1) return '1 second';
  if (seconds < 120) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes < 120
    ? `about ${minutes} minutes`
    : `about ${Math.round(minutes / 60)} hours`;
}

/** Shorter than this is not believed for a daily limit: some providers send a few seconds. */
const SHORT_WAIT_MS = 120_000;

export class RateLimitError extends KarigarError {
  readonly name = 'RateLimitError';
  readonly retryAfterMs?: number;

  /** `daily`: the allowance of the whole day is gone, so trying again soon is pointless. */
  constructor(options: ErrorOptions & { retryAfterMs?: number; daily?: boolean } = {}) {
    const { retryAfterMs, daily = false } = options;
    const wait =
      retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs >= 0
        ? retryAfterMs
        : undefined;
    if (daily) {
      const when =
        wait !== undefined && wait >= SHORT_WAIT_MS
          ? `in ${waitInWords(wait)}`
          : 'tomorrow';
      super(
        `Today's limit for this model is used up. Try again ${when}, or pick another model now.`,
        false,
        options,
      );
    } else {
      const hint =
        wait === undefined
          ? 'Wait a moment and try again.'
          : `Try again in ${waitInWords(wait)}.`;
      super(
        `The provider says you are sending too many requests. ${hint}`,
        true,
        options,
      );
    }
    this.retryAfterMs = wait;
  }
}

export class ContextLengthError extends KarigarError {
  readonly name = 'ContextLengthError';
  constructor(options?: ErrorOptions) {
    super(
      'The conversation is too long for this model. Start a new task or pick a bigger model.',
      false,
      options,
    );
  }
}

export class TimeoutError extends KarigarError {
  readonly name = 'TimeoutError';
  constructor(options?: ErrorOptions) {
    super('The request took too long and was stopped. Try again.', true, options);
  }
}

export class NetworkError extends KarigarError {
  readonly name = 'NetworkError';
  constructor(options?: ErrorOptions) {
    super(
      'Could not reach the provider. Check your connection and the base URL.',
      true,
      options,
    );
  }
}

export class ProviderError extends KarigarError {
  readonly name = 'ProviderError';
  /** Redacted response body, for logs. */
  readonly body: string;
  readonly retryAfterMs?: number;

  constructor(
    readonly status: number,
    body: string,
    redact: Redact,
    options?: ErrorOptions & { retryAfterMs?: number },
  ) {
    super(
      `The provider returned an error (status ${status}). Try again or check your settings.`,
      status === 408 || status >= 500,
      options,
    );
    this.body = redact(body);
    this.retryAfterMs = options?.retryAfterMs;
  }
}

export class StreamError extends KarigarError {
  readonly name = 'StreamError';
  constructor(options?: ErrorOptions) {
    super(
      'The reply from the provider was cut off or unreadable. Try again.',
      true,
      options,
    );
  }
}

export class ReplyTooLongError extends KarigarError {
  readonly name = 'ReplyTooLongError';
  constructor(options?: ErrorOptions) {
    super(
      "The model's reply was far too long, so Karigar stopped it. Ask for a smaller step, or pick another model.",
      false,
      options,
    );
  }
}

export class ContentBlockedError extends KarigarError {
  readonly name = 'ContentBlockedError';
  /** The provider's own short code, for logs. */
  readonly reason: string;

  constructor(reason: string, options?: ErrorOptions) {
    super(
      'The provider blocked this reply with its safety filter. Reword the request or pick another model.',
      false,
      options,
    );
    // Only a code like "SAFETY" is kept, never free text.
    this.reason = /^[A-Z_]{1,60}$/.test(reason) ? reason : 'UNKNOWN';
  }
}

export type ToolCallProblem =
  'unclosed' | 'malformed' | 'unknown_parameter' | 'missing_parameter';

export class ToolCallError extends KarigarError {
  readonly name = 'ToolCallError';

  constructor(
    readonly code: ToolCallProblem,
    /** Sent back to the model so it can try again. */
    readonly retryMessage: string,
    options?: ErrorOptions,
  ) {
    super(
      'The model wrote a tool request Karigar could not read. If it keeps happening, pick another model.',
      true,
      options,
    );
  }
}

export class AbortedError extends KarigarError {
  readonly name = 'AbortedError';
  constructor(options?: ErrorOptions) {
    super('The task was stopped.', false, options);
  }
}

export class ConfigError extends KarigarError {
  readonly name = 'ConfigError';
  constructor(options?: ErrorOptions) {
    super(
      'The provider settings are not valid. Open Karigar settings and check them.',
      false,
      options,
    );
  }
}

export class PolicyDeniedError extends KarigarError {
  readonly name = 'PolicyDeniedError';
  /** Redacted explanation of which rule blocked the action. */
  readonly reason: string;

  constructor(reason: string, redact: Redact, options?: ErrorOptions) {
    super(
      'Karigar blocked this action to keep your project safe. If you really need it, do it yourself.',
      false,
      options,
    );
    this.reason = redact(reason);
  }
}

export type FileSystemErrorCode =
  | 'not_found'
  | 'is_directory'
  | 'not_directory'
  | 'not_empty'
  | 'invalid_move'
  | 'unavailable';

const FILE_SYSTEM_MESSAGES: Record<FileSystemErrorCode, string> = {
  not_found: 'That file or folder does not exist. Check the path.',
  is_directory: 'That path is a folder, not a file. Pick a file.',
  not_directory: 'That path is a file, not a folder. Pick a folder.',
  not_empty: 'That folder is not empty. Empty it first.',
  invalid_move: 'A folder cannot be moved inside itself. Pick another place.',
  unavailable:
    'That file or folder cannot be opened (no permission, or in use). Close programs using it, check its permissions and try again.',
};

/** Thrown by FileSystemPort implementations. */
export class FileSystemError extends KarigarError {
  readonly name = 'FileSystemError';
  constructor(
    readonly code: FileSystemErrorCode,
    readonly path: string,
    options?: ErrorOptions,
  ) {
    super(FILE_SYSTEM_MESSAGES[code], false, options);
  }
}

export type CheckpointProblem = 'disabled' | 'failed' | 'unknown_snapshot' | 'partial';

const CHECKPOINT_MESSAGES: Record<CheckpointProblem, string> = {
  disabled:
    'Checkpoints are switched off for this project, so there is nothing to use. Undo with your own git, or by hand.',
  failed:
    'Karigar could not finish the checkpoint step. Your own git history is untouched. Try again.',
  unknown_snapshot: 'That checkpoint does not exist. Pick another one from the list.',
  partial:
    'The restore stopped partway. Close programs using these files, then restore the "before restore" checkpoint to undo it.',
};

export class CheckpointError extends KarigarError {
  readonly name = 'CheckpointError';
  /** Restore this one to undo a partial restore. */
  readonly safetyId?: string;

  constructor(
    readonly code: CheckpointProblem,
    options?: ErrorOptions & { safetyId?: string },
  ) {
    super(CHECKPOINT_MESSAGES[code], false, options);
    this.safetyId = options?.safetyId;
  }
}

export type PipelineStateProblem =
  'illegal_move' | 'damaged_run' | 'unknown_run' | 'invalid_run';

const PIPELINE_STATE_MESSAGES: Record<PipelineStateProblem, string> = {
  illegal_move:
    'The run tried to move to a step that does not follow from where it is. Start a new run, and please report this.',
  damaged_run: 'The saved run is damaged and cannot be opened. Start a new run.',
  unknown_run: 'That run was not found. Pick one from Earlier runs, or start a new run.',
  invalid_run:
    'The run holds something too large or not valid, so it cannot be saved. Start a new run with a smaller request.',
};

export class PipelineStateError extends KarigarError {
  readonly name = 'PipelineStateError';
  constructor(
    readonly code: PipelineStateProblem,
    options?: ErrorOptions,
  ) {
    super(PIPELINE_STATE_MESSAGES[code], false, options);
  }
}

/** The pipeline cannot start because something is not set up. The message says what to do. */
export class PipelineSetupError extends KarigarError {
  readonly name = 'PipelineSetupError';
  constructor(userMessage: string, options?: ErrorOptions) {
    super(userMessage, false, options);
  }
}

const IMAGE_MESSAGES = {
  kind: 'That file is not a picture Karigar can send. Pick a PNG, JPEG or WebP file.',
  size: 'That picture is too large. Pick one under 3.75 MB, for example a smaller screenshot.',
};

export class ImageError extends KarigarError {
  readonly name = 'ImageError';
  constructor(
    readonly code: keyof typeof IMAGE_MESSAGES,
    options?: ErrorOptions,
  ) {
    super(IMAGE_MESSAGES[code], false, options);
  }
}

const DOCUMENT_MESSAGES = {
  damaged:
    'That document could not be opened. Check that it opens in its own program, then try again.',
  old: 'That is an old Office format. Open it and save it as .docx, .xlsx or .pptx.',
  large: 'That document is too large to open safely. Try a smaller one.',
  pdf: 'The PDF could not be read. Try another PDF, or paste its words into the chat.',
  nopdf: 'PDF support is not available here. Try again after reloading the window.',
  empty:
    'No words were found in that document. It may be a scan: try attaching a screenshot of the page.',
  kind: 'That kind of file cannot be read. Pick a document, a text file or a picture.',
};

export class DocumentError extends KarigarError {
  readonly name = 'DocumentError';
  constructor(
    readonly code: keyof typeof DOCUMENT_MESSAGES,
    options?: ErrorOptions,
  ) {
    super(DOCUMENT_MESSAGES[code], false, options);
  }
}

const MCP_MESSAGES = {
  address:
    'That server address cannot be used. Try an https address; http works only on this computer.',
  auth: 'The server refused the key. Open "Karigar: Manage MCP Servers" and set the key again.',
  connect:
    'The server did not answer. Check that it is running and the address or command is right.',
  reply: 'The server sent something that is not valid. Check that it is an MCP server.',
  command:
    'That command cannot be run safely. Check it for quotes and symbols like & | < > ^ % !',
};

export class McpError extends KarigarError {
  readonly name = 'McpError';
  constructor(
    readonly code: keyof typeof MCP_MESSAGES,
    options?: ErrorOptions & { detail?: string },
  ) {
    const detail = options?.detail ? ` (${options.detail.slice(0, 200)})` : '';
    super(`${MCP_MESSAGES[code]}${detail}`, false, options);
  }
}
