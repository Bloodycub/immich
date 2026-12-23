import { PersistedLocalStorage } from '#lib/utils/persisted.ts';

// Whether the merge picker hides people who already have a name. The choice is remembered between visits.
class HideNamedPeople {
  #enabled = new PersistedLocalStorage<boolean>('hide-named-people', false);

  get enabled() {
    return this.#enabled.current;
  }

  set enabled(value: boolean) {
    this.#enabled.current = value;
  }
}

export const hideNamedPeople = new HideNamedPeople();
