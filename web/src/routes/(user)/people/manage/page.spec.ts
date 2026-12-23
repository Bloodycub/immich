import { peopleManageSettings } from '#lib/managers/people-manage-settings.svelte.ts';
import { peopleViewFilter } from '#lib/managers/people-view-filter.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import type { Mock } from '#test/unit/mocks/mock.ts';
import type { PersonResponseDto } from '@immich/sdk';
import { toastManager } from '@immich/ui';
import { mdiCheck } from '@mdi/js';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';
import { cleanup } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

// the view filter is remembered between visits: every test starts from a fresh visit
const forgetSettings = () => {
  peopleManageSettings.saveBatchSize = 5;
  peopleViewFilter.set({ hideUnnamed: false, hideNamed: false });
  peopleManageSettings.saveBatchTimeoutMs = 60_000;
};
beforeEach(forgetSettings);
afterEach(forgetSettings);

const alice = factory.person({ name: 'Alice', isHidden: false });
const bob = factory.person({ name: 'Bob', isHidden: false });
const carol = factory.person({ name: 'Carol', isHidden: true });

const twoPages = (api: Mock['api'], secondPage: () => Promise<void>) =>
  api.on({
    getAllPeople: async ({ params = {} }) => {
      if (params.page === 2) {
        await secondPage();
        return pageOf([carol], false);
      }
      return pageOf([alice, bob], true);
    },
  });

// everything sent, whatever the batching
type UpdateCall = { body: { people: { id: string; isHidden: boolean }[] } };

// the button's name says which filter is on, after the title
const menuButton = () => page.getByRole('button', { name: /^show_and_hide_people/ });
const openModeMenu = () => menuButton().click();
const pickMode = async (label: string) => {
  await openModeMenu();
  const item = page.getByRole('menuitem', { name: label, exact: true });
  await expect.element(item).toBeInTheDocument();
  // a native click: with many test files running at once the browser window can be too small to bring the menu
  // fully into view, and a driven click refuses to press an item outside the viewport
  (item.element() as HTMLElement).click();
  // the menu closes once the pick has been handled
  await expect.element(item).not.toBeInTheDocument();
};
const hideAll = () => pickMode('hide_all_people');

// the checked items are the ones that show a check instead of their own icon
const checkedModes = async () => {
  await openModeMenu();
  const checked = page
    .getByRole('menuitem')
    .elements()
    .filter((item) => item.querySelector('path')?.getAttribute('d') === mdiCheck)
    .map((item) => item.textContent?.trim());
  await userEvent.keyboard('{Escape}');
  return checked;
};
const pageOf = (people: PersonResponseDto[], hasNextPage: boolean) => ({
  json: { people, total: 3, hidden: 1, hasNextPage },
});

// native clicks on every card that is shown: one click per person, as a user would do, without a driven click's waits
const hideEveryone = () => {
  for (const card of page.getByRole('button', { name: /^hide_(named_)?person$/ }).elements()) {
    (card as HTMLElement).click();
  }
};

test('keeps toggled hidden state when loading more people', async ({ api, render, settle, app }) => {
  // page 2 is asked for by more than one consumer: one gate holds them all
  const gate = Promise.withResolvers<void>();
  twoPages(api, () => gate.promise);
  await render(Page, load);

  await app.people.manage.hideButtons.first().click();
  gate.resolve();
  await settle();

  await expect.element(app.people.manage.hidden.nth(1)).toBeVisible();
  await expect.element(app.people.manage.hidden.first().getByText('Alice')).toBeVisible();
  await expect.element(app.people.manage.hidden.nth(1).getByText('Carol')).toBeVisible();
});

test('shows newly loaded hidden people as hidden', async ({ api, render, settle, app }) => {
  twoPages(api, () => Promise.resolve());
  await render(Page, load);
  await app.people.manage.hideButtons.last().hover();
  await settle();

  await expect.element(app.people.manage.hidden.first().getByText('Carol')).toBeVisible();
  expect(app.people.manage.hidden.elements()).toHaveLength(1);
});

test('done saves only the people whose visibility changed', async ({ api, render, settle, app }) => {
  twoPages(api, () => Promise.resolve());
  await render(Page, load);
  await settle();

  await app.people.manage.hideButtons.first().click();
  await app.people.manage.doneButton.click();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: [{ id: alice.id, isHidden: true }] } });
});

const sentBatches = (api: Mock['api']) =>
  (api.updatePeople.calls as unknown as UpdateCall[]).map((call) => call.body.people);
const accepted = ({ body }: UpdateCall) => ({ json: body.people.map(({ id }) => ({ id, success: true })) });
const manyPeople = () => Array.from({ length: 12 }, () => factory.person({ name: '', isHidden: false }));

test('done saves in batches of 500 and goes back to the people page', async ({ api, router, render, settle, app }) => {
  statefulServer(api, manyPeople(), () => false);
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  expect(sentBatches(api).map((batch) => batch.length)).toEqual([5, 5, 2]);
  expect(router.url.pathname).toBe(Route.people());
});

test('done shows how many people are saved while a batch is slow', async ({ api, render, settle, app }) => {
  const gate = Promise.withResolvers<void>();
  statefulServer(api, manyPeople(), () => false);
  api.on({
    updatePeople: async (call) => {
      if (api.updatePeople.calls.length === 2) {
        await gate.promise;
      }
      return accepted(call as unknown as UpdateCall);
    },
  });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();

  await expect.element(page.getByRole('button', { name: /^5\s*\/\s*12$/ })).toBeVisible();
  gate.resolve();
  await settle();
  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  expect(sentBatches(api)).toHaveLength(3);
});

test('a save that finishes after the user left the page does not navigate back', async ({
  api,
  router,
  render,
  settle,
  app,
}) => {
  const gate = Promise.withResolvers<void>();
  statefulServer(api, manyPeople(), () => false);
  api.on({
    updatePeople: async (call) => {
      if (api.updatePeople.calls.length === 2) {
        await gate.promise;
      }
      return accepted(call as unknown as UpdateCall);
    },
  });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await expect.element(page.getByRole('button', { name: /^5\s*\/\s*12$/ })).toBeVisible();

  // the user leaves through the navbar while the batches are still going
  cleanup();
  await router.goto(Route.photos());
  gate.resolve();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  expect(sentBatches(api)).toHaveLength(3);
  expect(router.url.pathname).toBe(Route.photos());
});

// A server that remembers what was saved. `stale` fails the grid's own refetches (no page size) after the first, to show
// that the page does not depend on refetching it; `refuses` are people the server answers success: false for.
const statefulServer = (
  api: Mock['api'],
  people: PersonResponseDto[],
  fails: (call: number) => boolean,
  { stale = false, refuses = new Set<string>() } = {},
) => {
  let gridRequests = 0;
  api.on({
    getAllPeople: ({ params = {} }) => {
      // a stale server cannot answer the grid's refetch after the save, so what the page committed is all there is
      if (stale && params.size !== 1000 && ++gridRequests > 1) {
        return { status: 500, json: { message: 'Server error' } };
      }
      return {
        json: { people: people.map((person) => ({ ...person })), total: people.length, hidden: 0, hasNextPage: false },
      };
    },
    updatePeople: (call) => {
      const { body } = call as unknown as UpdateCall;
      if (fails(api.updatePeople.calls.length)) {
        return { status: 500, json: { message: 'Server error' } };
      }
      const results = body.people.map(({ id, isHidden }) => {
        if (refuses.has(id)) {
          return { id, success: false };
        }
        people.find((person) => person.id === id)!.isHidden = isHidden;
        return { id, success: true };
      });
      return { json: results };
    },
  });
};

test('a failed batch keeps the unsaved people pending, and done sends only those again', async ({
  api,
  router,
  logger,
  render,
  settle,
  app,
}) => {
  const danger = vi.spyOn(toastManager, 'danger');
  let failSecond = true;
  statefulServer(api, manyPeople(), (call) => failSecond && call === 2);
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await settle();

  expect(sentBatches(api).map((batch) => batch.length)).toEqual([5, 5]);
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
  // the cause is in the console
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[people/manage] save failed'), expect.anything());
  expect(danger).toHaveBeenCalledWith(expect.stringContaining('Server error'));
  expect(router.url.pathname).not.toBe(Route.people());

  failSecond = false;
  await app.people.manage.doneButton.click();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  // the 700 people after the first batch: the second batch again, then the rest
  const [first, second, retryFirst, retrySecond] = sentBatches(api);
  expect(sentBatches(api).map((batch) => batch.length)).toEqual([5, 5, 5, 2]);
  expect(retryFirst.map(({ id }) => id)).toEqual(second.map(({ id }) => id));
  expect(retrySecond.map(({ id }) => id).some((id) => first.some((sent) => sent.id === id))).toBe(false);
  expect(router.url.pathname).toBe(Route.people());
});

test('people already saved keep showing their new state while a later batch is still saving', async ({
  api,
  render,
  settle,
  app,
}) => {
  const gate = Promise.withResolvers<void>();
  const people = Array.from({ length: 10 }, () => factory.person({ name: '', isHidden: false }));
  statefulServer(api, people, () => false);
  const save = api.updatePeople;
  api.on({
    updatePeople: async (call) => {
      if (save.calls.length === 2) {
        await gate.promise;
      }
      return accepted(call as unknown as UpdateCall);
    },
  });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await vi.waitFor(() => expect(save.calls).toHaveLength(2));

  // the first 5 are saved, the cached people still say "shown": the grid must keep showing them hidden
  expect(app.people.manage.hidden.elements()).toHaveLength(10);

  gate.resolve();
  await settle();
  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
});

test('after a failed batch the saved people show their saved state, and clicking them undoes it', async ({
  api,
  logger,
  render,
  settle,
  app,
}) => {
  const people = Array.from({ length: 10 }, () => factory.person({ name: '', isHidden: false }));
  statefulServer(api, people, (call) => call === 2, { stale: true });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await settle();

  expect(logger.error).toHaveBeenCalledWith(/handleError/);
  // the cause is in the console
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[people/manage] save failed'), expect.anything());
  // batch 1 is saved as hidden; batch 2 failed and is still pending as hidden
  expect(sentBatches(api).map((batch) => batch.length)).toEqual([5, 5]);
  expect(app.people.manage.hidden.elements()).toHaveLength(10);

  // the people still pending are dropped, and the saved ones are clicked back to shown
  await page.getByRole('button', { name: 'reset_people_visibility', exact: true }).click();
  for (const card of app.people.manage.hidden.elements()) {
    (card as HTMLElement).click();
  }
  await app.people.manage.doneButton.click();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  // only the saved people differ from the server now, and they are shown again
  const [saved, , undo] = sentBatches(api);
  expect(undo).toHaveLength(5);
  expect(undo.every(({ isHidden }) => !isHidden)).toBe(true);
  expect(undo.map(({ id }) => id)).toEqual(saved.map(({ id }) => id));
});

const unnamedVisible = factory.person({ name: '', isHidden: false });
const unnamedHidden = factory.person({ name: '', isHidden: true });

// A server that lists as the real one does: the visible before the hidden, favourites first, the named before the
// unnamed, and with the totals of what the request asks for. Every request is kept, to count them.
const listing = (api: Mock['api'], people: PersonResponseDto[], pageSize = 500) => {
  const rank = (person: PersonResponseDto) => [
    person.isHidden ? 1 : 0,
    person.isFavorite ? 0 : 1,
    person.name === '' ? 1 : 0,
  ];
  api.on({
    getAllPeople: ({ params = {} }) => {
      const matching = people
        .filter((person) => params.isHidden === undefined || person.isHidden === params.isHidden)
        .toSorted((a, b) => {
          const [first, second] = [rank(a), rank(b)];
          return first[0] - second[0] || first[1] - second[1] || first[2] - second[2];
        });
      const number = params.page ?? 1;
      const size = params.size ?? pageSize;
      return {
        json: {
          people: matching.slice((number - 1) * size, number * size).map((person) => ({ ...person })),
          total: matching.length,
          hidden: matching.filter((person) => person.isHidden).length,
          hasNextPage: number * size < matching.length,
        },
      };
    },
  });
};
const requests = (api: Mock['api']) =>
  api.getAllPeople.calls.map((call) => ({ page: call.params?.page ?? 1, isHidden: call.params?.isHidden }));
// the people shown, by the label of their card
// the last card is the one the scroll observer watches
const scrollLastCardIntoView = () =>
  (
    page
      .getByRole('button', { name: /^hide_(named_)?person$/ })
      .elements()
      .at(-1) as HTMLElement | undefined
  )?.scrollIntoView({ block: 'end' });
const cards = () => ({
  named: page.getByRole('button', { name: 'hide_named_person', exact: true }).elements().length,
  unnamed: page.getByRole('button', { name: 'hide_person', exact: true }).elements().length,
});

describe('the eye menu is a view filter', () => {
  // two named and two unnamed people, shown and hidden
  const everyone = () => [alice, carol, unnamedVisible, unnamedHidden];

  test('the items are show all, hide all, hide unnamed, hide named', async ({ api, render, settle }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();

    await openModeMenu();
    const items = page.getByRole('menuitem').elements();
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'show_all_people',
      'hide_all_people',
      'hide_unnamed_people',
      'hide_named_people',
    ]);
    await userEvent.keyboard('{Escape}');
  });

  const cases = [
    { label: 'show_all_people', shown: { named: 2, unnamed: 2 }, extra: 0, checked: ['show_all_people'] },
    {
      label: 'hide_all_people',
      shown: { named: 0, unnamed: 0 },
      extra: 0,
      checked: ['hide_all_people', 'hide_unnamed_people', 'hide_named_people'],
    },
    { label: 'hide_unnamed_people', shown: { named: 2, unnamed: 0 }, extra: 2, checked: ['hide_unnamed_people'] },
    { label: 'hide_named_people', shown: { named: 0, unnamed: 2 }, extra: 0, checked: ['hide_named_people'] },
  ];

  for (const { label, shown, extra, checked } of cases) {
    test(`${label} filters the view at once and writes nothing`, async ({ api, router, render, settle, app }) => {
      // start from something other than what is picked, so that the pick changes the view
      peopleViewFilter.set({ hideUnnamed: label === 'show_all_people', hideNamed: label === 'show_all_people' });
      listing(api, everyone());
      await render(Page, load);
      await settle();
      const before = requests(api).length;

      await pickMode(label);
      await expect.poll(cards).toEqual(shown);
      expect(await checkedModes()).toEqual(checked);
      // the loaded people are filtered; only the unnamed being left out asks for its two lists
      await expect.poll(() => requests(api).length - before).toBe(label === 'show_all_people' ? 1 : extra);
      expect(api.updatePeople.calls).toHaveLength(0);

      // there is nothing to save: Done leaves the page without a write
      await app.people.manage.doneButton.click();
      await expect.poll(() => router.url.pathname).toBe(Route.people());
      expect(api.updatePeople.calls).toHaveLength(0);
    });
  }

  test('hide unnamed and hide named together are hide all, and turning one off leaves the other', async ({
    api,
    render,
    settle,
  }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();

    await pickMode('hide_unnamed_people');
    await pickMode('hide_named_people');
    expect(await checkedModes()).toEqual(['hide_all_people', 'hide_unnamed_people', 'hide_named_people']);
    await expect.poll(cards).toEqual({ named: 0, unnamed: 0 });

    await pickMode('hide_unnamed_people');
    expect(await checkedModes()).toEqual(['hide_named_people']);
    await expect.poll(cards).toEqual({ named: 0, unnamed: 2 });
    expect(api.updatePeople.calls).toHaveLength(0);
  });

  test('hide all, picked while it is checked, becomes show all', async ({ api, render, settle }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();

    await hideAll();
    expect(await checkedModes()).toEqual(['hide_all_people', 'hide_unnamed_people', 'hide_named_people']);
    await hideAll();
    expect(await checkedModes()).toEqual(['show_all_people']);
    await expect.poll(cards).toEqual({ named: 2, unnamed: 2 });
  });

  test('nothing is fetched to leave everybody out, and show all brings them back from what is loaded', async ({
    api,
    render,
    settle,
  }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();
    expect(requests(api)).toHaveLength(1);

    await hideAll();
    await expect.element(page.getByText('people_all_filtered_out')).toBeVisible();
    await page.getByRole('button', { name: 'show_all_people', exact: true }).click();

    await expect.poll(cards).toEqual({ named: 2, unnamed: 2 });
    expect(requests(api)).toHaveLength(1);
    expect(api.updatePeople.calls).toHaveLength(0);
  });

  test('a page that opens with everybody left out asks for nobody', async ({ api, render, settle }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: true });
    listing(api, everyone());
    await render(Page, load);
    await settle();

    await expect.element(page.getByText('people_all_filtered_out')).toBeVisible();
    expect(requests(api)).toHaveLength(0);
  });

  test('the empty state does not show while the people are still on their way', async ({ api, render, settle }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();
    const gate = Promise.withResolvers<void>();
    api.on({
      getAllPeople: async ({ params = {} }) => {
        await gate.promise;
        return pageOf(
          everyone().filter((person) => person.isHidden === params.isHidden),
          false,
        );
      },
    });

    // the two lists of the people with a name are not here yet, and the ones that were loaded are not the same lists
    await pickMode('hide_unnamed_people');
    await expect.poll(() => api.getAllPeople.calls.length).toBe(3);
    await expect.element(page.getByText('people_all_filtered_out')).not.toBeInTheDocument();

    gate.resolve();
    await expect.poll(cards).toEqual({ named: 2, unnamed: 0 });
    await expect.element(page.getByText('people_all_filtered_out')).not.toBeInTheDocument();
  });

  test('the filter is not changed by Reset, and Reset drops the clicks on people', async ({
    api,
    render,
    settle,
    app,
  }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();

    await app.people.manage.hideButtons.first().click();
    await expect.element(app.people.manage.hidden.first()).toBeVisible();
    await pickMode('hide_unnamed_people');
    await page.getByRole('button', { name: 'reset_people_visibility', exact: true }).click();

    expect(await checkedModes()).toEqual(['hide_unnamed_people']);
    await expect
      .poll(() => app.people.manage.hidden.elements().map((card) => card.textContent))
      .toEqual([expect.stringContaining('Carol')]);
    await app.people.manage.doneButton.click();
    await settle();
    expect(api.updatePeople.calls).toHaveLength(0);
  });
});

describe('the view filter never blanks or misleads the grid', () => {
  const everyone = () => [alice, carol, unnamedVisible, unnamedHidden];
  // answers both lists, and every request waits for the gate
  const hold = (api: Mock['api']) => {
    const gate = Promise.withResolvers<void>();
    api.on({
      getAllPeople: async ({ params = {} }) => {
        await gate.promise;
        return pageOf(
          everyone().filter((person) => person.isHidden === params.isHidden),
          false,
        );
      },
    });
    return gate;
  };

  test('hide all shows the empty state with show all even when more pages are cached', async ({
    api,
    render,
    settle,
  }) => {
    // the all-people list has a next page that is still on its way, and keeps it while the list is off
    const gate = Promise.withResolvers<void>();
    api.on({
      getAllPeople: async ({ params = {} }) => {
        if (params.page === 2) {
          await gate.promise;
        }
        return pageOf(params.page === 2 ? [unnamedVisible] : [alice, carol], params.page !== 2);
      },
    });
    await render(Page, load);
    await settle();
    expect(cards().named).toBe(2);

    await hideAll();

    await expect.element(page.getByText('people_all_filtered_out')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'show_all_people', exact: true })).toBeVisible();
    expect(cards()).toEqual({ named: 0, unnamed: 0 });
    gate.resolve();
  });

  test('retry asks again for the list that failed, and the page goes on', async ({ api, render, settle }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();
    let visibleFails = true;
    const list = api.getAllPeople;
    api.on({
      getAllPeople: ({ params = {} }) => {
        if (params.isHidden === false && visibleFails) {
          return { status: 500, json: { message: 'Server error' } };
        }
        return pageOf(
          everyone().filter((person) => person.isHidden === params.isHidden),
          false,
        );
      },
    });

    await pickMode('hide_unnamed_people');
    // the first page of the visible people failed: the next page would be the hidden list's
    await expect.element(page.getByRole('alert')).toBeVisible();
    const visibleRequests = () => list.calls.filter((call) => call.params?.isHidden === false).length;
    expect(visibleRequests()).toBe(1);

    visibleFails = false;
    await page.getByRole('button', { name: 'retry', exact: true }).click();

    await expect.poll(visibleRequests).toBe(2);
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    await expect.poll(cards).toEqual({ named: 2, unnamed: 0 });
  });

  test('retry asks again for every list that failed', async ({ api, render, settle }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();
    let fails = true;
    const list = api.getAllPeople;
    api.on({
      getAllPeople: ({ params = {} }) =>
        fails
          ? { status: 500, json: { message: 'Server error' } }
          : pageOf(
              everyone().filter((person) => person.isHidden === params.isHidden),
              false,
            ),
    });

    await pickMode('hide_unnamed_people');
    await expect.element(page.getByRole('alert')).toBeVisible();
    const before = list.calls.length;

    fails = false;
    await page.getByRole('button', { name: 'retry', exact: true }).click();

    await expect.poll(() => list.calls.length - before).toBe(2);
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  });

  test('hide unnamed keeps the loaded people on screen until its first page arrives', async ({
    api,
    render,
    settle,
  }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();
    expect(cards()).toEqual({ named: 2, unnamed: 2 });
    const gate = hold(api);

    await pickMode('hide_unnamed_people');
    await expect.poll(() => api.getAllPeople.calls.length).toBe(3);

    // both lists are on their way: the named people already loaded are shown, the unnamed are left out, and it is not empty
    expect(cards()).toEqual({ named: 2, unnamed: 0 });
    await expect.element(page.getByText('people_all_filtered_out')).not.toBeInTheDocument();

    gate.resolve();
    await expect.poll(cards).toEqual({ named: 2, unnamed: 0 });
  });

  test('show all keeps the people of the two lists on screen until the one list arrives', async ({
    api,
    render,
    settle,
  }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    listing(api, everyone());
    await render(Page, load);
    await settle();
    expect(cards()).toEqual({ named: 2, unnamed: 0 });
    const gate = Promise.withResolvers<void>();
    api.on({
      getAllPeople: async () => {
        await gate.promise;
        return pageOf(everyone(), false);
      },
    });

    await pickMode('show_all_people');
    await expect.poll(() => api.getAllPeople.calls.length).toBe(3);

    // the people of the two lists are on screen, and the grid is not blank for the time of the request
    expect(cards()).toEqual({ named: 2, unnamed: 2 });

    gate.resolve();
    await expect.poll(cards).toEqual({ named: 2, unnamed: 2 });
  });

  test('the hidden people come after the visible ones that are still loading', async ({ api, render, settle, app }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    // pages of two, and no unnamed person: the visible named people go on for three pages
    const visible = ['Ann', 'Ben', 'Cy', 'Di', 'Ed'].map((name) => factory.person({ name, isHidden: false }));
    listing(api, [...visible, carol], 2);
    await render(Page, load);
    await settle();

    // The observer is on the last visible card: reaching it loads the next visible page, not a hidden one. The last card
    // is brought into view on every poll (no pointer: a hover waits for the page to be stable and was slow under load),
    // and what is on screen is recorded each time: the hidden person must not appear before the visible people are done.
    const seen: { named: number; hidden: number }[] = [];
    await expect
      .poll(
        () => {
          scrollLastCardIntoView();
          const named = cards().named;
          seen.push({ named, hidden: app.people.manage.hidden.elements().length });
          return named;
        },
        { timeout: 20_000, interval: 50 },
      )
      .toBe(6);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter(({ named }) => named < 6).every(({ hidden }) => hidden === 0)).toBe(true);
    await settle();
    expect(app.people.manage.hidden.elements()).toHaveLength(1);
    const labels = page
      .getByRole('button', { name: 'hide_named_person', exact: true })
      .elements()
      .map((card) => card.textContent?.replace('error_loading_image', '').trim());
    expect(labels).toEqual(['Ann', 'Ben', 'Cy', 'Di', 'Ed', 'Carol']);
  });

  test('a visible page that adds no card does not stall paging while the all list is on the grid', async ({
    api,
    render,
    settle,
  }) => {
    // four all-list pages of named people are cached; the visible list pages the same people again, 500 at a time
    const named = Array.from({ length: 2000 }, (_, index) =>
      factory.person({ name: `Person ${String(index).padStart(4, '0')}`, isHidden: false }),
    );
    listing(api, named);
    await render(Page, load);
    await settle();
    const allPages = () =>
      requests(api)
        .filter(({ isHidden }) => isHidden === undefined)
        .map(({ page }) => page);
    await expect
      .poll(
        () => {
          scrollLastCardIntoView();
          return allPages();
        },
        { timeout: 30_000, interval: 50 },
      )
      .toEqual([1, 2, 3, 4]);
    await settle();

    await pickMode('hide_unnamed_people');
    // the grid stays where it is, at its end: the last card does not change, and nothing scrolls away and back
    const visiblePages = () =>
      requests(api)
        .filter(({ isHidden }) => isHidden === false)
        .map(({ page }) => page);
    await expect.poll(visiblePages, { timeout: 10_000, interval: 50 }).toEqual([1, 2, 3, 4]);
    await settle();
    expect(cards().named).toBe(2000);
  }, 60_000);

  test('retry asks for the page that failed only, not for the pages already loaded', async ({
    api,
    render,
    settle,
  }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    const named = Array.from({ length: 8 }, (_, index) => factory.person({ name: `Person ${index}`, isHidden: false }));
    let failing = true;
    api.on({
      getAllPeople: ({ params = {} }) => {
        if (params.isHidden === true) {
          return pageOf([], false);
        }
        const number = params.page ?? 1;
        if (number === 4 && failing) {
          return { status: 500, json: { message: 'Server error' } };
        }
        return {
          json: {
            people: named.slice((number - 1) * 2, number * 2),
            total: 8,
            hidden: 0,
            hasNextPage: number * 2 < 8,
          },
        };
      },
    });
    const visiblePages = () =>
      requests(api)
        .filter(({ isHidden }) => isHidden === false)
        .map(({ page }) => page);
    await render(Page, load);
    await settle();

    // three visible pages are loaded, and the fourth fails
    await expect
      .poll(
        () => {
          scrollLastCardIntoView();
          return page.getByRole('alert').elements().length;
        },
        { timeout: 20_000, interval: 50 },
      )
      .toBe(1);
    expect(visiblePages()).toEqual([1, 2, 3, 4]);

    failing = false;
    // a native click: the grid is scrolled to its end, and the alert is laid out again by every page that fails
    (page.getByRole('button', { name: 'retry', exact: true }).element() as HTMLElement).click();

    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    await settle();
    // only page 4 again: the three that were loaded are not downloaded a second time
    expect(visiblePages()).toEqual([1, 2, 3, 4, 4]);
    expect(cards().named).toBe(8);
  });

  test('retry after a failed refresh of the loaded pages refreshes them, not the page after them', async ({
    api,
    render,
    settle,
    app,
  }) => {
    const named = Array.from({ length: 8 }, (_, index) => factory.person({ name: `Person ${index}`, isHidden: false }));
    // the fourth page fails: three pages are loaded, and the list still has a next page
    let pageFourFails = true;
    let refreshFails = false;
    api.on({
      getAllPeople: ({ params = {} }) => {
        const number = params.page ?? 1;
        if (refreshFails || (number === 4 && pageFourFails)) {
          return { status: 500, json: { message: 'Server error' } };
        }
        return {
          json: {
            people: named.slice((number - 1) * 2, number * 2),
            total: 8,
            hidden: 0,
            hasNextPage: number * 2 < 8,
          },
        };
      },
      // the server refuses the second person: the page stays, and refetches the list
      updatePeople: (call) => ({
        json: (call as unknown as UpdateCall).body.people.map(({ id }, index) => ({ id, success: index === 0 })),
      }),
    });
    const allPages = () => requests(api).map(({ page }) => page);
    await render(Page, load);
    await settle();
    await expect
      .poll(
        () => {
          scrollLastCardIntoView();
          return page.getByRole('alert').elements().length;
        },
        { timeout: 20_000, interval: 50 },
      )
      .toBe(1);
    expect(allPages()).toEqual([1, 2, 3, 4]);

    const cardButtons = page.getByRole('button', { name: 'hide_named_person', exact: true }).elements();
    (cardButtons[0] as HTMLElement).click();
    (cardButtons[1] as HTMLElement).click();
    refreshFails = true;
    await app.people.manage.doneButton.click();
    await vi.waitFor(() => expect(api.updatePeople.calls).toHaveLength(1));
    // the refresh of the loaded pages fails
    await vi.waitFor(() => expect(allPages().length).toBeGreaterThan(4));
    await settle();
    const before = allPages().length;

    refreshFails = false;
    pageFourFails = false;
    (page.getByRole('button', { name: 'retry', exact: true }).element() as HTMLElement).click();
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    await settle();

    // the pages that were loaded are asked for again, from the first: not only the page after them
    expect(allPages().slice(before, before + 3)).toEqual([1, 2, 3]);
    expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  });

  test('retry leaves the list that is off alone', async ({ api, render, settle }) => {
    // the all-people list fails on its second page and stays in error while the filter uses the two other lists
    let failing = true;
    api.on({
      getAllPeople: ({ params = {} }) => {
        if (params.isHidden === undefined) {
          return (params.page ?? 1) === 1
            ? pageOf([alice, bob], true)
            : { status: 500, json: { message: 'Server error' } };
        }
        return failing && params.isHidden === false
          ? { status: 500, json: { message: 'Server error' } }
          : pageOf([], false);
      },
    });
    const allRequests = () => requests(api).filter(({ isHidden }) => isHidden === undefined).length;
    await render(Page, load);
    await settle();
    await expect
      .poll(
        () => {
          scrollLastCardIntoView();
          return page.getByRole('alert').elements().length;
        },
        { timeout: 20_000, interval: 50 },
      )
      .toBe(1);

    await pickMode('hide_unnamed_people');
    // the visible list fails too; the hidden one answers
    await expect.poll(() => requests(api).filter(({ isHidden }) => isHidden === false).length).toBe(1);
    await expect.element(page.getByRole('alert')).toBeVisible();
    await settle();
    const before = { all: allRequests(), visible: 1, hidden: 1 };

    failing = false;
    (page.getByRole('button', { name: 'retry', exact: true }).element() as HTMLElement).click();
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    await settle();

    // the visible list was asked again, and the all-people list that is off was not
    expect(allRequests()).toBe(before.all);
    expect(requests(api).filter(({ isHidden }) => isHidden === false)).toHaveLength(before.visible + 1);
    expect(requests(api).filter(({ isHidden }) => isHidden === true)).toHaveLength(before.hidden);
  });

  test('hide unnamed never shrinks the grid when the first page of the visible people arrives', async ({
    api,
    render,
    settle,
  }) => {
    const named = Array.from({ length: 10 }, (_, index) =>
      factory.person({ name: `Person ${index}`, isHidden: false }),
    );
    const gate = Promise.withResolvers<void>();
    const secondPage = Promise.withResolvers<void>();
    let holding = false;
    api.on({
      getAllPeople: async ({ params = {} }) => {
        const number = params.page ?? 1;
        if (holding && params.isHidden !== undefined) {
          await (number === 1 ? gate : secondPage).promise;
        }
        // pages of two, whatever size is asked for
        const matching = params.isHidden === true ? [] : named;
        return {
          json: {
            people: matching.slice((number - 1) * 2, number * 2),
            total: matching.length,
            hidden: 0,
            hasNextPage: number * 2 < matching.length,
          },
        };
      },
    });
    onTestFinished(() => {
      gate.resolve();
      secondPage.resolve();
    });
    await render(Page, load);
    await settle();
    // four pages of the all-people list are loaded
    await expect
      .poll(
        () => {
          scrollLastCardIntoView();
          return cards().named;
        },
        { timeout: 20_000, interval: 50 },
      )
      .toBeGreaterThanOrEqual(8);
    holding = true;

    await pickMode('hide_unnamed_people');
    await expect.poll(() => requests(api).filter(({ isHidden }) => isHidden === false).length).toBe(1);
    // what the all-people list holds stays on screen while the visible list is on its way
    const before = cards().named;
    expect(before).toBeGreaterThanOrEqual(8);

    gate.resolve();
    // the next page of the visible people is only asked for once the first one is on screen
    await expect
      .poll(
        () => {
          scrollLastCardIntoView();
          return requests(api).filter(({ isHidden, page }) => isHidden === false && page === 2).length;
        },
        { timeout: 20_000, interval: 50 },
      )
      .toBe(1);
    expect(cards().named).toBeGreaterThanOrEqual(before);
    secondPage.resolve();
    await settle();
    expect(cards().named).toBeGreaterThanOrEqual(before);
  });

  test('a spinner shows while nobody is shown yet and more pages are on their way', async ({ api, render, settle }) => {
    // hide named: the first page holds only named people, so nobody is shown until the page with the unnamed arrives
    peopleViewFilter.set({ hideUnnamed: false, hideNamed: true });
    const gate = Promise.withResolvers<void>();
    onTestFinished(() => gate.resolve());
    api.on({
      getAllPeople: async ({ params = {} }) => {
        if (params.page === 2) {
          await gate.promise;
          return pageOf([unnamedVisible], false);
        }
        return pageOf([alice, bob], true);
      },
    });
    await render(Page, load);

    await expect.poll(() => requests(api).length).toBe(2);
    expect(cards()).toEqual({ named: 0, unnamed: 0 });
    await expect.element(page.getByTestId('loading-spinner')).toBeVisible();
    await expect.element(page.getByText('people_all_filtered_out')).not.toBeInTheDocument();

    gate.resolve();
    await settle();
    await expect.poll(cards).toEqual({ named: 0, unnamed: 1 });
    await expect.element(page.getByTestId('loading-spinner')).not.toBeInTheDocument();
  });

  test('the button that opens the menu names the filter that is on', async ({ api, render, settle }) => {
    listing(api, everyone());
    await render(Page, load);
    await settle();
    await expect.element(menuButton()).toHaveAccessibleName('show_and_hide_people');

    await pickMode('hide_unnamed_people');
    await expect.element(menuButton()).toHaveAccessibleName('show_and_hide_people: hide_unnamed_people');
    await pickMode('hide_named_people');
    await expect.element(menuButton()).toHaveAccessibleName('show_and_hide_people: hide_all_people');
    await pickMode('hide_unnamed_people');
    await expect.element(menuButton()).toHaveAccessibleName('show_and_hide_people: hide_named_people');
    await pickMode('show_all_people');
    await expect.element(menuButton()).toHaveAccessibleName('show_and_hide_people');
  });
});

describe('what each filter asks the server for', () => {
  test('nothing left out: one request', async ({ api, render, settle }) => {
    listing(api, [alice, bob, carol, unnamedVisible]);
    await render(Page, load);
    await settle();

    expect(requests(api)).toEqual([{ page: 1, isHidden: undefined }]);
  });

  test('hide unnamed: the first page of the visible and of the hidden people, and nothing more', async ({
    api,
    render,
    settle,
  }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    // pages of two: an unnamed person is on the first page of each list, which ends the named ones
    listing(
      api,
      [
        alice,
        unnamedVisible,
        factory.person({ name: '', isHidden: false }),
        carol,
        unnamedHidden,
        factory.person({ name: '', isHidden: true }),
      ],
      2,
    );
    await render(Page, load);
    await settle();

    await expect.poll(cards).toEqual({ named: 2, unnamed: 0 });
    // the named are on page 1, so the unnamed are not read to the end
    expect(requests(api).toSorted((a, b) => Number(a.isHidden) - Number(b.isHidden))).toEqual([
      { page: 1, isHidden: false },
      { page: 1, isHidden: true },
    ]);
  });

  test('hide unnamed keeps reading a list while no unnamed person has shown that its named ones are done', async ({
    api,
    render,
    settle,
  }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    const favoriteUnnamed = factory.person({ name: '', isHidden: false, isFavorite: true });
    // the first page has no named person, and its only person is a favourite: the named come after the favourites
    listing(api, [favoriteUnnamed, alice, bob, unnamedVisible], 1);
    await render(Page, load);
    await settle();

    // the first page shows nobody, so page 2 comes without a scroll; the pages after it come by scrolling to the end
    const pagesRead = () =>
      requests(api)
        .filter(({ isHidden }) => isHidden === false)
        .map(({ page }) => page);
    await vi.waitFor(async () => {
      await page.getByRole('button', { name: 'hide_named_person', exact: true }).last().hover();
      // the favourite, Alice, Bob, and then the first person with no name who is no favourite: the last page read
      expect(pagesRead()).toEqual([1, 2, 3, 4]);
    });
    await expect.poll(cards).toEqual({ named: 2, unnamed: 0 });
  });

  test('hide named: pages are read until an unnamed person turns up', async ({ api, render, settle }) => {
    peopleViewFilter.set({ hideUnnamed: false, hideNamed: true });
    listing(api, [alice, bob, unnamedVisible, factory.person({ name: '', isHidden: false })], 2);
    await render(Page, load);
    await settle();

    // the first page is all named, so it shows nobody: the next one is fetched without a scroll
    await expect.poll(cards).toEqual({ named: 0, unnamed: 2 });
    expect(requests(api)).toEqual([
      { page: 1, isHidden: undefined },
      { page: 2, isHidden: undefined },
    ]);
  });

  test('from nothing left out to hide unnamed asks for the two lists once, and back asks for nothing', async ({
    api,
    render,
    settle,
  }) => {
    listing(api, [alice, carol, unnamedVisible, unnamedHidden]);
    await render(Page, load);
    await settle();
    expect(requests(api)).toHaveLength(1);

    await pickMode('hide_unnamed_people');
    await expect.poll(cards).toEqual({ named: 2, unnamed: 0 });
    expect(
      requests(api)
        .slice(1)
        .map(({ isHidden }) => isHidden)
        .toSorted((a, b) => Number(a) - Number(b)),
    ).toEqual([false, true]);

    await pickMode('show_all_people');
    await expect.poll(cards).toEqual({ named: 2, unnamed: 2 });
    expect(requests(api)).toHaveLength(3);
  });
});

describe('saving is still only for the people that were clicked', () => {
  test('a clicked person is saved even when the filter has taken them out of the view', async ({
    api,
    render,
    settle,
    app,
  }) => {
    listing(api, [alice, bob, unnamedVisible]);
    await render(Page, load);
    await settle();

    await app.people.manage.hideButtons.first().click();
    await pickMode('hide_named_people');
    await expect.poll(cards).toEqual({ named: 0, unnamed: 1 });
    await app.people.manage.doneButton.click();
    await settle();

    expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: [{ id: alice.id, isHidden: true }] } });
    expect(api.updatePeople.calls).toHaveLength(1);
  });

  test('a small save shows no counter', async ({ api, render, settle, app }) => {
    const gate = Promise.withResolvers<void>();
    listing(api, [alice, bob]);
    api.on({
      updatePeople: async (call) => {
        await gate.promise;
        return accepted(call as unknown as UpdateCall);
      },
    });
    await render(Page, load);
    await settle();

    await app.people.manage.hideButtons.first().click();
    await app.people.manage.doneButton.click();
    await vi.waitFor(() => expect(api.updatePeople.calls).toHaveLength(1));

    expect(app.people.manage.doneButton.element().textContent).not.toContain('/');
    gate.resolve();
    await settle();
    expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: [{ id: alice.id, isHidden: true }] } });
  });

  test('the menu stays usable while saving', async ({ api, render, settle, app }) => {
    const gate = Promise.withResolvers<void>();
    listing(api, [alice, bob]);
    api.on({
      updatePeople: async (call) => {
        await gate.promise;
        return accepted(call as unknown as UpdateCall);
      },
    });
    await render(Page, load);
    await settle();

    await app.people.manage.hideButtons.first().click();
    await app.people.manage.doneButton.click();
    await vi.waitFor(() => expect(api.updatePeople.calls).toHaveLength(1));

    await expect.element(menuButton()).toBeEnabled();
    gate.resolve();
    await settle();
    expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: [{ id: alice.id, isHidden: true }] } });
  });
});

test('a batch that gets no answer fails after the timeout, keeps the page open and clears the progress', async ({
  api,
  logger,
  router,
  render,
  settle,
  app,
}) => {
  const danger = vi.spyOn(toastManager, 'danger');
  peopleManageSettings.saveBatchTimeoutMs = 300;
  const answer = Promise.withResolvers<void>();
  const people = manyPeople().slice(0, 7);
  statefulServer(api, people, () => false);
  api.on({
    updatePeople: async (call) => {
      // the first batch is fine, the second never answers
      if (api.updatePeople.calls.length === 2) {
        await answer.promise;
      }
      return accepted(call as unknown as UpdateCall);
    },
  });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();

  await vi.waitFor(() => expect(danger).toHaveBeenCalled());
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[people/manage] save failed'), expect.anything());
  await expect.element(page.getByRole('button', { name: 'done', exact: true })).toBeEnabled();
  expect(router.url.pathname).not.toBe(Route.people());
  // the first batch is saved and shown as it is; the second is still pending
  expect(sentBatches(api).map((batch) => batch.length)).toEqual([5, 2]);

  // the answer that comes too late changes nothing
  answer.resolve();
  await settle();
  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  expect(router.url.pathname).not.toBe(Route.people());
});

test('a save that throws clears the progress and shows the error', async ({ api, logger, render, settle, app }) => {
  const danger = vi.spyOn(toastManager, 'danger');
  api.on({
    getAllPeople: () => pageOf([alice, bob], false),
    updatePeople: (call) => accepted(call as unknown as UpdateCall),
  });
  await render(Page, load);
  await settle();
  // something unexpected breaks after the request
  const broken = vi.spyOn(queryClient, 'setQueriesData').mockImplementation(() => {
    throw new Error('boom');
  });
  onTestFinished(() => broken.mockRestore());

  await app.people.manage.hideButtons.first().click();
  await app.people.manage.doneButton.click();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: [{ id: alice.id, isHidden: true }] } });
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
  // the cause is in the console
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[people/manage] save failed'), expect.anything());
  expect(danger).toHaveBeenCalled();
  // the button is usable again
  await expect.element(page.getByRole('button', { name: 'done', exact: true })).toBeEnabled();
  await expect.element(menuButton()).toBeEnabled();
});

test('reset and the grid are disabled while saving, and the menu is not', async ({ api, render, settle, app }) => {
  const gate = Promise.withResolvers<void>();
  statefulServer(api, manyPeople(), () => false);
  api.on({
    updatePeople: async (call) => {
      if (api.updatePeople.calls.length === 2) {
        await gate.promise;
      }
      return accepted(call as unknown as UpdateCall);
    },
  });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await expect.element(page.getByRole('button', { name: /^5\s*\/\s*12$/ })).toBeVisible();

  await expect.element(page.getByRole('button', { name: 'reset_people_visibility', exact: true })).toBeDisabled();
  await expect.element(menuButton()).toBeEnabled();
  await expect.element(page.getByRole('button', { name: 'hide_person' }).first()).toBeDisabled();

  gate.resolve();
  await settle();
  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
});

test('after a failed batch and a reset, the saved people still show hidden without the grid being refetched', async ({
  api,
  logger,
  render,
  settle,
  app,
}) => {
  const people = Array.from({ length: 10 }, () => factory.person({ name: '', isHidden: false }));
  statefulServer(api, people, (call) => call === 2, { stale: true });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await settle();
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
  // the cause is in the console
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[people/manage] save failed'), expect.anything());

  await page.getByRole('button', { name: 'reset_people_visibility', exact: true }).click();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  // the first batch is on the server as hidden; the grid's own list is stale and says otherwise
  expect(app.people.manage.hidden.elements()).toHaveLength(5);
});

test('after a failed batch the people are refetched, and a refetch that fails leaves the committed ones', async ({
  api,
  logger,
  render,
  settle,
  app,
}) => {
  const people = Array.from({ length: 10 }, () => factory.person({ name: '', isHidden: false }));
  const gridRequests: number[] = [];
  statefulServer(api, people, (call) => call === 2, { stale: true });
  api.on({
    getAllPeople: ({ params = {} }) => {
      if (params.size !== 1000) {
        gridRequests.push(gridRequests.length + 1);
      }
      return {
        status: gridRequests.length > 1 ? 500 : 200,
        json: { people, total: 1000, hidden: 0, hasNextPage: false },
      };
    },
  });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await settle();
  expect(logger.error).toHaveBeenCalledWith(/handleError/);
  // the cause is in the console
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[people/manage] save failed'), expect.anything());
  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });

  // the order and totals are fresh again: the grid asked a second time, and its failure kept the first batch as saved
  expect(gridRequests).toHaveLength(2);
  expect(app.people.manage.hidden.elements()).toHaveLength(10);
});

test('people the server refuses stay pending on the page, and a second done sends only them', async ({
  api,
  router,
  render,
  settle,
  app,
}) => {
  const warning = vi.spyOn(toastManager, 'warning');
  const people = manyPeople().slice(0, 7);
  const refused = new Set(people.slice(0, 2).map(({ id }) => id));
  const refusedIds = [...refused].sort();
  statefulServer(api, people, () => false, { refuses: refused });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await settle();

  expect(warning).toHaveBeenCalled();
  expect(router.url.pathname).not.toBe(Route.people());

  // the server accepts them now
  refused.clear();
  await app.people.manage.doneButton.click();
  await settle();

  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
  const [, retry] = sentBatches(api);
  expect(sentBatches(api).map((batch) => batch.length)).toEqual([5, 2, 2]);
  expect(retry).toHaveLength(2);
  expect(
    sentBatches(api)[2]
      .map(({ id }) => id)
      .sort(),
  ).toEqual(refusedIds);
});

test('the close link is disabled while saving', async ({ api, render, settle, app }) => {
  const gate = Promise.withResolvers<void>();
  statefulServer(api, manyPeople(), () => false);
  api.on({
    updatePeople: async (call) => {
      if (api.updatePeople.calls.length === 2) {
        await gate.promise;
      }
      return accepted(call as unknown as UpdateCall);
    },
  });
  await render(Page, load);
  await settle();

  hideEveryone();
  await app.people.manage.doneButton.click();
  await expect.element(page.getByRole('button', { name: /^5\s*\/\s*12$/ })).toBeVisible();
  await expect.element(page.getByLabelText('close')).toHaveAttribute('aria-disabled', 'true');

  gate.resolve();
  await settle();
  expect(api.updatePeople).toHaveBeenCalledWith({ body: { people: expect.any(Array) } });
});
