import {
  PEOPLE_VIEW_FILTER_KEY,
  PeopleViewFilterSettings,
  migratePeopleViewFilter,
} from '#lib/managers/people-view-filter.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NAMED_ONLY = 'people-named-only';
const MANAGE = 'people-manage-visibility';
const keys = [PEOPLE_VIEW_FILTER_KEY, NAMED_ONLY, MANAGE];

describe('PeopleViewFilterSettings', () => {
  const forget = () => {
    for (const key of keys) {
      localStorage.removeItem(key);
    }
  };
  beforeEach(forget);
  afterEach(forget);

  const stored = () => JSON.parse(localStorage.getItem(PEOPLE_VIEW_FILTER_KEY) ?? 'null');

  it('starts with nothing left out', () => {
    const filter = new PeopleViewFilterSettings();

    expect([filter.hideUnnamed, filter.hideNamed, filter.active, filter.everything]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(filter.matches({ name: 'Alice' })).toBe(true);
    expect(filter.matches({ name: '' })).toBe(true);
  });

  it('keeps what is set, and leaves out what it says', () => {
    const filter = new PeopleViewFilterSettings();

    filter.set({ hideUnnamed: true, hideNamed: false });
    expect(stored()).toEqual({ hideUnnamed: true, hideNamed: false });
    expect(filter.matches({ name: 'Alice' })).toBe(true);
    // A name made only of spaces counts as no name.
    expect(filter.matches({ name: '  ' })).toBe(false);
    expect(filter.active).toBe(true);
    expect(filter.everything).toBe(false);

    filter.set({ hideUnnamed: false, hideNamed: true });
    expect(filter.matches({ name: 'Alice' })).toBe(false);
    expect(filter.matches({ name: '' })).toBe(true);

    filter.set({ hideUnnamed: true, hideNamed: true });
    expect(filter.everything).toBe(true);
    expect(new PeopleViewFilterSettings().everything).toBe(true);
  });

  describe('moves the older settings over, once', () => {
    it('named only becomes hide unnamed', () => {
      localStorage.setItem(NAMED_ONLY, 'true');

      const filter = new PeopleViewFilterSettings();

      expect([filter.hideUnnamed, filter.hideNamed]).toEqual([true, false]);
      expect(localStorage.getItem(NAMED_ONLY)).toBeNull();
    });

    it('the picks of the manage page become the filter, and the older keys are gone', () => {
      localStorage.setItem(MANAGE, JSON.stringify({ hideUnnamed: true, hideNamed: true }));
      localStorage.setItem(NAMED_ONLY, 'false');

      const filter = new PeopleViewFilterSettings();

      expect(stored()).toEqual({ hideUnnamed: true, hideNamed: true });
      expect(filter.everything).toBe(true);
      expect(localStorage.getItem(MANAGE)).toBeNull();
      expect(localStorage.getItem(NAMED_ONLY)).toBeNull();
    });

    it('a pick that was never made (null) leaves the group in view', () => {
      localStorage.setItem(MANAGE, JSON.stringify({ hideUnnamed: null, hideNamed: true }));

      const filter = new PeopleViewFilterSettings();

      expect([filter.hideUnnamed, filter.hideNamed]).toEqual([false, true]);
    });

    it('both older settings are combined', () => {
      localStorage.setItem(NAMED_ONLY, 'true');
      localStorage.setItem(MANAGE, JSON.stringify({ hideUnnamed: false, hideNamed: true }));

      const filter = new PeopleViewFilterSettings();

      expect([filter.hideUnnamed, filter.hideNamed]).toEqual([true, true]);
    });

    it('a filter that exists already wins, and the older keys are still removed', () => {
      localStorage.setItem(PEOPLE_VIEW_FILTER_KEY, JSON.stringify({ hideUnnamed: false, hideNamed: true }));
      localStorage.setItem(NAMED_ONLY, 'true');

      const filter = new PeopleViewFilterSettings();

      expect([filter.hideUnnamed, filter.hideNamed]).toEqual([false, true]);
      expect(localStorage.getItem(NAMED_ONLY)).toBeNull();
    });

    it('is done once: the second time there is nothing to move', () => {
      localStorage.setItem(NAMED_ONLY, 'true');
      migratePeopleViewFilter();
      localStorage.setItem(NAMED_ONLY, 'false');
      migratePeopleViewFilter();

      expect(stored()).toEqual({ hideUnnamed: true, hideNamed: false });
    });

    it('older values that are not what they were written as change nothing', () => {
      localStorage.setItem(NAMED_ONLY, '{broken');
      localStorage.setItem(MANAGE, '"all"');

      const filter = new PeopleViewFilterSettings();

      expect([filter.hideUnnamed, filter.hideNamed]).toEqual([false, false]);
      expect(localStorage.getItem(NAMED_ONLY)).toBeNull();
      expect(localStorage.getItem(MANAGE)).toBeNull();
    });
  });

  it('uses nothing left out when the stored filter is not valid', () => {
    localStorage.setItem(PEOPLE_VIEW_FILTER_KEY, JSON.stringify({ hideUnnamed: 'yes' }));

    expect(new PeopleViewFilterSettings().active).toBe(false);
  });

  it('works when the storage is blocked', () => {
    const read = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const filter = new PeopleViewFilterSettings();
      filter.set({ hideUnnamed: true, hideNamed: false });

      expect(filter.hideUnnamed).toBe(true);
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });
});
