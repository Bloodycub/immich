import { PersistedLocalStorage } from '#lib/utils/persisted.ts';

// remembered between visits to the merge picker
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
