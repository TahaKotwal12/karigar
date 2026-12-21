/**
 * Where "Undo last changes" goes back to: the restore point taken just before the
 * first change of the newest reply that really changed a file.
 */
export class ChatUndo {
  point: string | undefined;
  /** The first restore point of the reply that is running. */
  private candidate: string | undefined;
  private broken = false;

  startReply(): void {
    this.candidate = undefined;
    this.broken = false;
  }

  saw(checkpointId: string): void {
    this.candidate ??= checkpointId;
  }

  /** A change has no restore point: going back to an older one would undo too much. */
  failed(): void {
    this.broken = true;
  }

  /**
   * After a reply. A restore point is also taken before a command, so it only counts
   * if a file differs; otherwise the older point still marks the last changes.
   */
  async settle(
    changedSince?: (id: string) => Promise<boolean | 'unknown'>,
  ): Promise<void> {
    if (this.broken) return void (this.point = undefined);
    const mine = this.candidate;
    if (mine === undefined) return;
    let changed: boolean | 'unknown';
    try {
      changed = await (changedSince?.(mine) ?? true);
    } catch (error) {
      // Not knowing what changed, an older point might undo too much.
      this.point = undefined;
      throw error;
    }
    // Cleared while git was looking (a new chat).
    if (this.candidate !== mine) return;
    // Nobody can tell what changed: an older point might undo too much.
    if (changed === 'unknown') this.point = undefined;
    else if (changed) this.point = mine;
  }

  clear(): void {
    this.point = undefined;
    this.startReply();
  }
}

/** What to say once the files are back. */
export function undoneText(kept: string[], point = ''): string {
  // A journal point holds only the files the edit tools touched.
  const text = point.startsWith('journal-')
    ? 'The files I edited are back to how they were before my last changes. Anything changed by commands or plug-ins was not reverted.'
    : 'The files are back to how they were before my last changes.';
  if (kept.length === 0) return text;
  const names = kept.slice(0, 5).join(', ');
  const more = kept.length > 5 ? ` and ${kept.length - 5} more` : '';
  return `${text} I left these as they are: ${names}${more}.`;
}
