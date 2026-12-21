/**
 * The words of replies as they arrive. The screen checks the whole reply for keys
 * each time it shows more, so a long one is handed out in steps of 1% of its
 * length: checking every piece would grow with the square of the length.
 */
export class StreamedText {
  private readonly replies = new Map<string, { raw: string; given: number }>();

  /** Adds a piece. Returns the whole reply when it is time to show it. */
  add(id: string, piece: string): string | undefined {
    const reply = this.replies.get(id) ?? { raw: '', given: 0 };
    this.replies.set(id, reply);
    reply.raw += piece;
    if (reply.raw.length - reply.given < Math.floor(reply.given / 100)) return undefined;
    reply.given = reply.raw.length;
    return reply.raw;
  }

  /** The replies with words not handed out yet, which count as handed out now. */
  *waiting(): Generator<[id: string, raw: string]> {
    for (const [id, reply] of this.replies) {
      if (reply.given === reply.raw.length) continue;
      reply.given = reply.raw.length;
      yield [id, reply.raw];
    }
  }

  clear(): void {
    this.replies.clear();
  }
}
