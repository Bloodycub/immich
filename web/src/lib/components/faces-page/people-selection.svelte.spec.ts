import { PeopleSelection } from '#lib/components/faces-page/people-selection.svelte.ts';
import { expect } from 'vitest';

const shown = ['a', 'b', 'c', 'd', 'e'];
const selected = (selection: PeopleSelection) => shown.filter((id) => selection.has(id));

describe('PeopleSelection', () => {
  it('toggles a person', () => {
    const selection = new PeopleSelection();

    selection.click('b', shown);
    expect(selected(selection)).toEqual(['b']);

    selection.click('b', shown);
    expect(selected(selection)).toEqual([]);
  });

  it('selects the range between the last click and a shift click, in either direction', () => {
    const selection = new PeopleSelection();

    selection.click('b', shown);
    selection.click('d', shown, { shiftKey: true });
    expect(selected(selection)).toEqual(['b', 'c', 'd']);

    selection.click('a', shown, { shiftKey: true });
    expect(selected(selection)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a shift click without an earlier click only ticks that person', () => {
    const selection = new PeopleSelection();

    selection.click('d', shown, { shiftKey: true });

    expect(selected(selection)).toEqual(['d']);
  });

  it('a range only covers the people shown, in the order shown', () => {
    const selection = new PeopleSelection();

    selection.click('a', ['a', 'c', 'e']);
    selection.click('e', ['a', 'c', 'e'], { shiftKey: true });

    expect(selected(selection)).toEqual(['a', 'c', 'e']);
  });

  it('stop leaves select mode and forgets the selection', () => {
    const selection = new PeopleSelection();
    selection.start();
    selection.click('a', shown);

    selection.stop();

    expect(selection.active).toBe(false);
    expect(selected(selection)).toEqual([]);
  });
});
