import { PersistedLocalStorage } from '#lib/utils/persisted.ts';
import { isNamed } from '#lib/utils/person.ts';
import type { PersonResponseDto } from '@immich/sdk';
import { browser } from '$app/env';

// Which people the people pages leave out of the view. Remembered in this browser and never sent to the server.
export type PeopleViewFilter = { hideUnnamed: boolean; hideNamed: boolean };

export const PEOPLE_VIEW_FILTER_KEY = 'people-view-filter';
// The keys of the two older settings that this filter replaces.
const LEGACY_NAMED_ONLY_KEY = 'people-named-only';
const LEGACY_MANAGE_KEY = 'people-manage-visibility';

const isFilter = (value: unknown): value is PeopleViewFilter =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as PeopleViewFilter).hideUnnamed === 'boolean' &&
  typeof (value as PeopleViewFilter).hideNamed === 'boolean';

const readLegacy = (key: string): unknown => {
  try {
    const text = localStorage.getItem(key);
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
};

// Turns the two older settings into this one filter and removes them. A filter that is already saved wins. It is safe
// to call more than once, because later calls find no older settings left to move.
export const migratePeopleViewFilter = () => {
  if (!browser) {
    return;
  }

  try {
    const namedOnly = readLegacy(LEGACY_NAMED_ONLY_KEY);
    const manage = readLegacy(LEGACY_MANAGE_KEY);
    if (localStorage.getItem(PEOPLE_VIEW_FILTER_KEY) === null && (namedOnly !== undefined || manage !== undefined)) {
      const picked = (typeof manage === 'object' && manage !== null ? manage : {}) as Partial<
        Record<keyof PeopleViewFilter, unknown>
      >;
      const filter: PeopleViewFilter = {
        hideUnnamed: namedOnly === true || picked.hideUnnamed === true,
        hideNamed: picked.hideNamed === true,
      };
      localStorage.setItem(PEOPLE_VIEW_FILTER_KEY, JSON.stringify(filter));
    }
    localStorage.removeItem(LEGACY_NAMED_ONLY_KEY);
    localStorage.removeItem(LEGACY_MANAGE_KEY);
  } catch {
    // Storage is blocked, so there is nothing to migrate.
  }
};

export class PeopleViewFilterSettings {
  #filter: PersistedLocalStorage<PeopleViewFilter>;

  constructor() {
    migratePeopleViewFilter();
    this.#filter = new PersistedLocalStorage<PeopleViewFilter>(
      PEOPLE_VIEW_FILTER_KEY,
      { hideUnnamed: false, hideNamed: false },
      { valid: isFilter },
    );
  }

  get hideUnnamed() {
    return this.#filter.current.hideUnnamed;
  }

  get hideNamed() {
    return this.#filter.current.hideNamed;
  }

  // True when any group of people is left out of the view.
  get active() {
    return this.hideUnnamed || this.hideNamed;
  }

  // True when both named and unnamed people are left out, so nobody is shown.
  get everything() {
    return this.hideUnnamed && this.hideNamed;
  }

  set(filter: PeopleViewFilter) {
    this.#filter.current = { hideUnnamed: filter.hideUnnamed, hideNamed: filter.hideNamed };
  }

  // Whether the view shows this person.
  matches = (person: Pick<PersonResponseDto, 'name'>) => (isNamed(person) ? !this.hideNamed : !this.hideUnnamed);
}

export const peopleViewFilter = new PeopleViewFilterSettings();
