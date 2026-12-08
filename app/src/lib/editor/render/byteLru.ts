/**
 * A least-recently-used map with a byte budget instead of an entry count.
 * `get` and `set` make an entry the most recent; when the total of `set`'s
 * byte sizes goes over the budget the oldest entries leave, and `onEvict`
 * gets each one (a decoded bitmap is closed there). The entry just set is
 * never evicted, so one value larger than the budget is still kept.
 */
export class ByteLru<V> {
  readonly #entries = new Map<string, { value: V; bytes: number }>();
  #used = 0;

  constructor(
    readonly budget: number,
    readonly onEvict: (value: V) => void,
  ) {}

  get bytes(): number {
    return this.#used;
  }

  get size(): number {
    return this.#entries.size;
  }

  get(key: string): V | undefined {
    const e = this.#entries.get(key);
    if (!e) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, e);
    return e.value;
  }

  set(key: string, value: V, bytes: number): void {
    const old = this.#entries.get(key);
    if (old) {
      this.#entries.delete(key);
      this.#used -= old.bytes;
      if (old.value !== value) this.onEvict(old.value);
    }
    this.#entries.set(key, { value, bytes });
    this.#used += bytes;

    while (this.#used > this.budget && this.#entries.size > 1) {
      const [oldestKey, oldest] = this.#entries.entries().next().value!;
      this.#entries.delete(oldestKey);
      this.#used -= oldest.bytes;
      this.onEvict(oldest.value);
    }
  }
}
