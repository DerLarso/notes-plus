import { commands } from "#lib/tauri/bindings.ts";
import { Store } from "#lib/util/store.svelte.ts";

class JotStore extends Store<string[]> {
  #loaded = false;
  #loading?: Promise<void>;

  constructor() {
    super([]);
  }

  /** Loads jot notes from disk once (or reloads when `force` is true). */
  async load(force = false) {
    if (this.#loaded && !force) return;
    if (this.#loading) return this.#loading;
    this.#loading = (async () => {
      this.store = await commands.listJotNotes();
      this.#loaded = true;
    })().finally(() => {
      this.#loading = undefined;
    });
    return this.#loading;
  }

  async save() {
    if (!this.#loaded) return;
    await commands.setJotNotes(
      this.store.map((j) => j.trim()).filter((j) => j.length > 0),
    );
  }
}

export const jotStore = new JotStore();
