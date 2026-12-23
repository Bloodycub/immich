import { QueryParameter } from '#lib/constants.ts';
import { handlePromiseError } from '#lib/utils.ts';
import { SvelteSet, SvelteURLSearchParams } from 'svelte/reactivity';
import { goto } from '$app/navigation';
import { page } from '$app/state';

class AccordionManager {
  // needs to be derived since `page.url.searchParams` isn't actually initialized by the time this class gets
  // instantiated.
  #searchParams = $derived(new SvelteURLSearchParams([...page.url.searchParams.entries()]));
  #state = $derived(
    new SvelteSet(
      this.#searchParams
        .get(QueryParameter.IS_OPEN)
        ?.split(' ')
        .filter((x) => x !== ''),
    ),
  );

  isOpen(key: string) {
    return this.#state.has(key);
  }

  get hasOpen() {
    return this.#state.size > 0;
  }

  #refreshSearchParams() {
    if (this.#state.size === 0) {
      this.#searchParams.delete(QueryParameter.IS_OPEN);
    } else {
      this.#searchParams.set(QueryParameter.IS_OPEN, [...this.#state].join(' '));
    }

    handlePromiseError(goto(`?${this.#searchParams.toString()}`, { replace: true, reset: false }));
  }

  open(key: string) {
    this.#state.add(key);
    this.#refreshSearchParams();
  }

  /** Opens several accordions at once, for example a section and the ones nested in it, with a single navigation. */
  openMany(keys: string[]) {
    for (const key of keys) {
      this.#state.add(key);
    }
    this.#refreshSearchParams();
  }

  /** Closes every open accordion, including nested ones, and removes the `isOpen` query parameter. */
  closeAll() {
    this.#state.clear();
    this.#refreshSearchParams();
  }

  close(key: string) {
    this.#state.delete(key);
    this.#refreshSearchParams();
  }
}

export const accordionManager = new AccordionManager();
