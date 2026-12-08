/*
 * Ids of local changes whose send to the session has not finished yet. A
 * remote snapshot that arrives meanwhile does not know them, so the merge
 * keeps them as they are here (`mergeContent.ts`). Counted, because queued
 * sends can name the same ids.
 */
export class PendingIds {
  #counts = new Map<string, number>();

  /** Marks `ids` as pending. The returned function releases them; calling it again does nothing. */
  hold(ids: Iterable<string>): () => void {
    const held = [...new Set(ids)];
    for (const id of held) this.#counts.set(id, (this.#counts.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const id of held) {
        const left = (this.#counts.get(id) ?? 0) - 1;
        if (left > 0) this.#counts.set(id, left);
        else this.#counts.delete(id);
      }
    };
  }

  /** The ids pending right now. */
  get ids(): ReadonlySet<string> {
    return new Set(this.#counts.keys());
  }
}
