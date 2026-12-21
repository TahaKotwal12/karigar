/**
 * The restore points of a chat: the full ones where the project allows them, and
 * otherwise copies of just the files Karigar edits.
 */
import type { ApprovalPort, FileSystemPort } from '../ports';
import { JOURNAL_ID, Journal } from './journal';
import type { RestoreResult } from './restore';
import { isCheckpointFailure, type ShadowGit, type SnapshotResult } from './shadowGit';

export const PARTIAL =
  'Undo covers only the files Karigar edits here, not what commands or plug-ins change.';

/** After these, files nobody kept a copy of may differ. */
const OUTSIDE = /^before (execute_command|mcp__)/;

type Full = Pick<ShadowGit, 'snapshot' | 'changedSince' | 'restore'>;

export class ChatCheckpoints {
  private partial = false;
  private why = '';
  private told = false;
  /** Whether a full point was ever handed out. */
  private hadFull = false;

  constructor(
    private readonly full: Full,
    private readonly journal: Journal,
  ) {}

  /** A new chat has not heard the warning yet. */
  remind(): void {
    this.told = false;
  }

  async snapshot(label: string, signal?: AbortSignal): Promise<SnapshotResult> {
    let switched = false;
    if (!this.partial) {
      const made = await this.full.snapshot(label, signal);
      // Off (now or already) is for good; a single failed try is not.
      const off =
        !made.id &&
        (made.warning === undefined ||
          (isCheckpointFailure(made.warning) &&
            !made.warning.startsWith('This checkpoint')));
      if (!off) {
        this.hadFull ||= made.id !== undefined;
        return made;
      }
      this.partial = true;
      this.why = made.warning ?? 'Checkpoints are off for this project.';
      switched = this.hadFull;
    }
    const id = this.journal.mark(OUTSIDE.test(label));
    if (this.told) return { id };
    this.told = true;
    // After full points, begin with their words: this reply then offers no Undo,
    // as an older full point can no longer be used.
    const warning = switched ? `${this.why} ${PARTIAL}` : `${PARTIAL} ${this.why}`;
    return { id, warning };
  }

  /** Call before changing a file. */
  async keep(path: string): Promise<void> {
    if (this.partial) await this.journal.keep(path);
  }

  /**
   * 'unknown': a command or plug-in ran and no edited file differs, so nobody can
   * tell. With edited files, Undo is offered for those and says so.
   */
  async changedSince(id: string, signal?: AbortSignal): Promise<boolean | 'unknown'> {
    if (!JOURNAL_ID.test(id)) return this.full.changedSince(id, signal);
    if (await this.journal.changedSince(id)) return true;
    return this.journal.outsideSince(id) ? 'unknown' : false;
  }

  restore(
    id: string,
    context: { approval: ApprovalPort; signal?: AbortSignal },
  ): Promise<RestoreResult> {
    return JOURNAL_ID.test(id)
      ? this.journal.restore(id, context)
      : this.full.restore(id, context);
  }
}

/** One per folder: copies of edited files stay while the window is open. */
export function chatCheckpointsFor(
  full: (root: string) => Full,
  files: { fs: FileSystemPort; platform?: NodeJS.Platform },
) {
  const made = new Map<string, ChatCheckpoints>();
  return (root: string): ChatCheckpoints => {
    const points =
      made.get(root) ?? new ChatCheckpoints(full(root), new Journal({ ...files, root }));
    made.set(root, points);
    return points;
  };
}
