import { SvelteSet } from 'svelte/reactivity';

/** Which people are ticked on the people page. It lives with the page, so it survives more pages loading. */
export class PeopleSelection {
  active = $state(false);
  readonly #ids = new SvelteSet<string>();
  #anchor: string | undefined;

  get ids() {
    return this.#ids;
  }

  has(id: string) {
    return this.#ids.has(id);
  }

  start() {
    this.active = true;
  }

  /** Leaves select mode and forgets the selection. */
  stop() {
    this.active = false;
    this.clear();
  }

  clear() {
    this.#ids.clear();
    this.#anchor = undefined;
  }

  toggle(id: string) {
    if (!this.#ids.delete(id)) {
      this.#ids.add(id);
    }
    this.#anchor = id;
  }

  /** Selects everything between the last clicked card and this one, both included, in the order shown. */
  selectRange(id: string, shown: string[]) {
    const from = this.#anchor === undefined ? -1 : shown.indexOf(this.#anchor);
    const to = shown.indexOf(id);
    if (from === -1 || to === -1) {
      this.toggle(id);
      return;
    }
    for (const between of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      this.#ids.add(between);
    }
    this.#anchor = id;
  }

  click(id: string, shown: string[], { shiftKey = false } = {}) {
    if (shiftKey) {
      this.selectRange(id, shown);
    } else {
      this.toggle(id);
    }
  }

  remove(ids: Iterable<string>) {
    for (const id of ids) {
      this.#ids.delete(id);
    }
  }
}
