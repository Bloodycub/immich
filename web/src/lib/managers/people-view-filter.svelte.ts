import { PersistedLocalStorage } from '#lib/utils/persisted.ts';
import { isNamed } from '#lib/utils/person.ts';
import type { PersonResponseDto } from '@immich/sdk';
import { browser } from '$app/env';

// which people the people pages leave out of the view: remembered in this browser, never sent to the server
export type PeopleViewFilter = { hideUnnamed: boolean; hideNamed: boolean };

export const PEOPLE_VIEW_FILTER_KEY = 'people-view-filter';
// the two settings the filter replaces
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

// Once: the older settings become the one filter, and are removed. A filter that exists already wins.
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
    // storage is blocked: there is nothing to migrate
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

  // anything is left out of the view
  get active() {
    return this.hideUnnamed || this.hideNamed;
  }

  // everything is left out of the view
  get everything() {
    return this.hideUnnamed && this.hideNamed;
  }

  set(filter: PeopleViewFilter) {
    this.#filter.current = { hideUnnamed: filter.hideUnnamed, hideNamed: filter.hideNamed };
  }

  // whether the view leaves the person in
  matches = (person: Pick<PersonResponseDto, 'name'>) => (isNamed(person) ? !this.hideNamed : !this.hideUnnamed);
}

export const peopleViewFilter = new PeopleViewFilterSettings();
