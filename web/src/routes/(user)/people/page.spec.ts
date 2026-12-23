import { peopleViewFilter } from '#lib/managers/people-view-filter.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getAllPeoplePagesQuery } from '#lib/queries/person.query.ts';
import { Route } from '#lib/route.ts';
import type { App } from '#test/unit/app.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import PageHost from '#test/unit/mocks/PageHost.svelte';
import { setPage } from '#test/unit/mocks/app-state.svelte.ts';
import type { Mock } from '#test/unit/mocks/mock.ts';
import { BulkIdErrorReason, type AssetResponseDto, type PersonResponseDto } from '@immich/sdk';
import { toastManager } from '@immich/ui';
import { expect, onTestFinished, vi } from 'vitest';
import { cleanup, render as mount } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

test('renaming to an existing name offers a merge', async ({ data, router, render, settle, app, api }) => {
  const alice = factory.person({ name: 'Alice' });
  const unnamed = factory.person({ name: '' });
  data.addPeople([alice, unnamed]);
  await router.goto(Route.people());
  await render(Page, load);
  await settle();

  await app.people.nameInput(1).fill('alice');
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(api.searchPerson).toHaveBeenCalledWith({ params: { name: 'alice', withHidden: true } });
  await expect.element(app.people.mergeDialog('Alice')).toBeVisible();
  expect(api.updatePerson).not.toHaveBeenCalled();

  await app.people.declineMergeButton.click();
  await settle();

  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: unnamed.id }, body: { name: 'alice' } });
});

test('accepting the merge merges into the existing person', async ({ data, router, render, settle, app, api }) => {
  const alice = factory.person({ name: 'Alice' });
  const unnamed = factory.person({ name: '' });
  data.addPeople([alice, unnamed]);
  await router.goto(Route.people());
  await render(Page, load);
  await settle();
  await app.people.nameInput(1).fill('alice');
  await userEvent.keyboard('{Enter}');
  await settle();

  await app.dialogButton('yes').click();
  await settle();

  expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [alice.id, unnamed.id] } });
  expect(api.updatePerson).not.toHaveBeenCalled();
  await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
});

test('renaming a person to a new name saves it', async ({ data, router, render, settle, app, api }) => {
  const alice = factory.person({ name: 'Alice' });
  const unnamed = factory.person({ name: '' });
  data.addPeople([alice, unnamed]);
  await router.goto(Route.people());
  await render(Page, load);
  await settle();

  await app.people.nameInput(1).fill('Bob');
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: unnamed.id }, body: { name: 'Bob' } });
  await expect.element(app.people.mergeDialog('Alice')).not.toBeInTheDocument();
});

test('clearing a name saves null', async ({ data, router, render, settle, app, api }) => {
  const alice = factory.person({ name: 'Alice' });
  data.addPeople(alice);
  await router.goto(Route.people());
  await render(Page, load);
  await settle();

  await app.people.nameInput(0).fill('');
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: alice.id }, body: { name: null } });
});

test('saves the shown name when renamed elsewhere', async ({ data, router, render, settle, app, api }) => {
  const ariel = factory.person({ name: 'Ariel' });
  data.addPeople(ariel);
  await router.goto(Route.people());
  await render(Page, load);
  await settle();
  await app.people.nameInput(0).fill('Ariel typed');

  data.updatePerson(ariel.id, { name: 'Ariel remote' });
  await queryClient.invalidateQueries({ queryKey: getAllPeoplePagesQuery({ withHidden: true }).queryKey });
  await settle();

  await expect.element(app.people.nameInput(0)).toHaveValue('Ariel typed');
  await userEvent.keyboard('{Enter}');
  await settle();
  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: ariel.id }, body: { name: 'Ariel typed' } });
});

test('hiding a person removes the card', async ({ data, router, render, settle, api, app }) => {
  const alice = factory.person({ name: 'Alice' });
  const bob = factory.person({ name: 'Bob' });
  data.addPeople([alice, bob]);
  await router.goto(Route.people());
  await render(Page, load);
  await settle();

  await app.people.cardMenuButton(1).click();
  await app.people.menuItem('hide_person').click();
  await settle();

  expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: bob.id }, body: { isHidden: true } });
  await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
  await expect.element(app.people.nameInput(0)).toBeVisible();
});

test('filters to favorite people', async ({ router, render, settle, app }) => {
  await router.goto(Route.people());
  await render(Page, load);
  await settle();

  await app.people.filtersButton.click();
  await app.people.filter.favoriteCheckbox.click();
  await app.people.filter.saveButton.click();

  expect(router.url.searchParams.get('isFavorite')).toBe('true');
  expect(router.url.searchParams.has('isHidden')).toBe(false);
});

test('filters to people shared by a user', async ({ data, router, render, settle, api, app }) => {
  const bob = factory.user({ name: 'Bob', clusterGroupId: data.user.clusterGroupId });
  data.addUsers(bob);
  await router.goto(Route.people());
  await render(Page, load);
  await settle();

  await app.people.filtersButton.click();
  await settle();
  await app.people.filter.sharedByButton.click();
  await app.people.filter.user('Bob').click();
  await app.people.filter.saveButton.click();

  expect(api.getClusterGroupUsers).toHaveBeenCalledWith({ params: { id: data.user.clusterGroupId } });
  expect(router.url.searchParams.get('sharedById')).toBe(bob.id);
  expect(router.url.searchParams.has('isFavorite')).toBe(false);
});

test('resetting the filters clears them', async ({ router, render, settle, app }) => {
  await router.goto(`${Route.people()}?isFavorite=true&isHidden=false`);
  await render(Page, load);
  await settle();

  await app.people.filtersButton.click();
  await app.people.filter.resetButton.click();
  await app.people.filter.saveButton.click();

  expect(router.url.searchParams.has('isFavorite')).toBe(false);
  expect(router.url.searchParams.has('isHidden')).toBe(false);
});

test('loads the people matching the filters in the url', async ({ router, render, settle, api }) => {
  await router.goto(`${Route.people()}?isFavorite=true&searchedPeople=ali`);

  await render(Page, load);
  await settle();

  expect(api.getAllPeople).toHaveBeenCalledWith({ params: { withHidden: true, isFavorite: true, name: 'ali' } });
});

test('fills the search input with the name from the url', async ({ router, render, settle, app }) => {
  await router.goto(`${Route.people()}?searchedPeople=alec`);

  await render(Page, load);
  await settle();

  await expect.element(app.people.searchInput).toHaveValue('alec');
});

test('overlapping pages do not duplicate people', async ({ data, router, render, settle, app, api }) => {
  const [alice, bob, carol] = [
    factory.person({ name: 'A' }),
    factory.person({ name: 'B' }),
    factory.person({ name: 'C' }),
  ];
  data.addPeople([alice, bob, carol]);
  const body = (people: PersonResponseDto[], hasNextPage: boolean) => ({
    json: { people, hasNextPage, total: 3, hidden: 0 },
  });
  api.on({
    getAllPeople: ({ params = {} }) => (params.page === 2 ? body([bob, carol], false) : body([alice, bob], true)),
  });
  await router.goto(Route.people());
  await render(Page, load);
  await settle();
  await app.people.nameInput(1).hover();
  await settle();

  expect(app.people.nameInput(0).elements()).toHaveLength(1);
  await expect.element(app.people.nameInput(2)).toBeVisible();
  await expect.element(app.people.nameInput(3)).not.toBeInTheDocument();
});

describe('the view filter', () => {
  const key = 'people-view-filter';

  beforeEach(() => {
    onTestFinished(() => {
      peopleViewFilter.set({ hideUnnamed: false, hideNamed: false });
      localStorage.removeItem(key);
    });
  });

  const enableFromPanel = async (app: App) => {
    await app.people.filtersButton.click();
    await app.people.filter.hideUnnamedCheckbox.click();
    await app.people.filter.saveButton.click();
  };

  const pagesOf =
    (pages: Record<number, PersonResponseDto[]>) =>
    ({ params = {} }: { params?: { page?: number } }) => {
      const number = params.page ?? 1;
      return {
        json: { people: pages[number] ?? [], hasNextPage: pages[number + 1] !== undefined, total: 99, hidden: 0 },
      };
    };
  const requestedPages = (api: Mock['api']) => api.getAllPeople.calls.map((call) => call.params?.page ?? 1);

  test('hides unnamed people and keeps the named ones', async ({ data, router, render, settle, app }) => {
    data.addPeople([
      factory.person({ name: 'Alice' }),
      factory.person({ name: '' }),
      factory.person({ name: 'Bob' }),
      factory.person({ name: '  ' }),
    ]);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await expect.element(app.people.nameInput(3)).toBeVisible();

    await enableFromPanel(app);
    await settle();

    await expect.element(app.people.nameInput(0)).toHaveValue('Alice');
    await expect.element(app.people.nameInput(1)).toHaveValue('Bob');
    await expect.element(app.people.nameInput(2)).not.toBeInTheDocument();
    expect(router.url.search).toBe('');
  });

  test('turning it off shows the unnamed people again', async ({ data, router, render, settle, app }) => {
    data.addPeople([factory.person({ name: 'Alice' }), factory.person({ name: '' })]);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await enableFromPanel(app);
    await settle();
    await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();

    await app.people.filtersButton.click();
    await expect.element(app.people.filter.hideUnnamedCheckbox).toBeChecked();
    await app.people.filter.hideUnnamedCheckbox.click();
    await app.people.filter.saveButton.click();
    await settle();

    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual({ hideUnnamed: false, hideNamed: false });
    await expect.element(app.people.nameInput(1)).toBeVisible();
  });

  test('is remembered across a re-render', async ({ data, router, render, settle, app }) => {
    data.addPeople([factory.person({ name: 'Alice' }), factory.person({ name: '' })]);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await enableFromPanel(app);
    await settle();
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual({ hideUnnamed: true, hideNamed: false });

    cleanup();
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await expect.element(app.people.nameInput(0)).toHaveValue('Alice');
    await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
  });

  test('reset turns it off', async ({ data, router, render, settle, app }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    data.addPeople([factory.person({ name: 'Alice' }), factory.person({ name: '' })]);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();

    await app.people.filtersButton.click();
    await expect.element(app.people.filter.hideUnnamedCheckbox).toBeChecked();
    await app.people.filter.resetButton.click();
    await app.people.filter.saveButton.click();
    await settle();

    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual({ hideUnnamed: false, hideNamed: false });
    await expect.element(app.people.nameInput(1)).toBeVisible();
  });

  test('is a view setting and updates nobody', async ({ data, router, render, settle, app, api }) => {
    data.addPeople([factory.person({ name: 'Alice' }), factory.person({ name: '' })]);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await enableFromPanel(app);
    await settle();

    await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
    expect(api.updatePerson).not.toHaveBeenCalled();
    expect(api.mergePeople).not.toHaveBeenCalled();
    // The view filter must not be sent to the server as a query parameter.
    expect(api.getAllPeople.calls.map((call) => Object.keys(call.params ?? {}))).toEqual([['withHidden']]);
  });

  test('shows the empty state with show all when nobody is named', async ({ data, router, render, settle, app }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    data.addPeople([factory.person({ name: '' }), factory.person({ name: '' })]);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await expect.element(page.getByText('people_all_filtered_out', { exact: true })).toBeVisible();
    await expect.element(app.people.nameInput(0)).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'show_all_people', exact: true }).click();
    await expect.element(app.people.nameInput(1)).toBeVisible();
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual({ hideUnnamed: false, hideNamed: false });
  });

  test('hides named people and keeps the unnamed ones', async ({ data, router, render, settle, app }) => {
    data.addPeople([factory.person({ name: 'Alice' }), factory.person({ name: '' }), factory.person({ name: 'Bob' })]);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await expect.element(app.people.nameInput(2)).toBeVisible();

    await app.people.filtersButton.click();
    await app.people.filter.hideNamedCheckbox.click();
    await app.people.filter.saveButton.click();
    await settle();

    await expect.element(app.people.nameInput(0)).toHaveValue('');
    await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual({ hideUnnamed: false, hideNamed: true });
  });

  test('the filters panel shows both checks as they are remembered', async ({ router, render, settle, app, api }) => {
    peopleViewFilter.set({ hideUnnamed: false, hideNamed: true });
    api.on({ getAllPeople: () => ({ json: { people: [], total: 0, hidden: 0, hasNextPage: false } }) });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await app.people.filtersButton.click();
    await expect.element(app.people.filter.hideNamedCheckbox).toBeChecked();
    await expect.element(app.people.filter.hideUnnamedCheckbox).not.toBeChecked();
    // Close the dialog, because an open dialog would make the page inert for the next test.
    await app.people.filter.saveButton.click();
  });

  test('hiding the named and the unnamed leaves nobody, and asks for no more pages', async ({
    router,
    render,
    settle,
    api,
    app,
  }) => {
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: true });
    api.on({
      getAllPeople: pagesOf({ 1: [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })], 2: [] }),
    });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await expect.element(page.getByText('people_all_filtered_out', { exact: true })).toBeVisible();
    expect(requestedPages(api)).toEqual([1]);

    (page.getByRole('button', { name: 'show_all_people', exact: true }).element() as HTMLElement).click();
    await expect.element(app.people.nameInput(1)).toBeVisible();
  });

  test('hide named reads on while a page shows nobody', async ({ router, render, settle, api, app }) => {
    peopleViewFilter.set({ hideUnnamed: false, hideNamed: true });
    api.on({
      getAllPeople: pagesOf({
        1: [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })],
        2: [factory.person({ name: '' })],
      }),
    });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await expect.element(app.people.nameInput(0)).toHaveValue('');
    expect(requestedPages(api)).toEqual([1, 2]);
  });

  test('a spinner shows while nobody is shown yet and the next page is on its way', async ({
    router,
    render,
    settle,
    api,
    app,
  }) => {
    peopleViewFilter.set({ hideUnnamed: false, hideNamed: true });
    const gate = Promise.withResolvers<void>();
    onTestFinished(() => gate.resolve());
    api.on({
      getAllPeople: async ({ params = {} }) => {
        if (params.page === 2) {
          await gate.promise;
          return { json: { people: [factory.person({ name: '' })], hasNextPage: false, total: 99, hidden: 0 } };
        }
        return {
          json: {
            people: [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })],
            hasNextPage: true,
            total: 99,
            hidden: 0,
          },
        };
      },
    });
    await router.goto(Route.people());
    await render(Page, load);

    await expect.poll(() => requestedPages(api)).toEqual([1, 2]);
    // Page 1 shows nobody and page 2 is still loading, so a spinner shows instead of an empty frame.
    await expect.element(page.getByTestId('loading-spinner')).toBeVisible();
    await expect.element(app.people.nameInput(0)).not.toBeInTheDocument();
    await expect.element(page.getByText('people_all_filtered_out')).not.toBeInTheDocument();

    gate.resolve();
    await settle();
    await expect.element(app.people.nameInput(0)).toHaveValue('');
    await expect.element(page.getByTestId('loading-spinner')).not.toBeInTheDocument();
  });

  test('a refresh by load() learns what the server says again, so the paging follows it', async ({
    data,
    router,
    settle,
    api,
    app,
  }) => {
    // Enough people that the last card is far below the first ones.
    const named = Array.from({ length: 40 }, (_, index) => factory.person({ name: `Person ${index}` }));
    const last = named.at(-1)!;
    const dave = factory.person({ name: 'Dave' });
    data.addPeople([...named, dave]);
    // The name the server currently holds for the last person of page 1.
    let serverName = last.name;
    api.on({
      getAllPeople: ({ params = {} }) =>
        pagesOf({ 1: [...named.slice(0, -1), { ...last, name: serverName }], 2: [dave] })({ params }),
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    const { url } = router;
    const first = await load({ url } as never);
    setPage({ url, params: {}, data: first as Record<string, unknown>, status: 200 });
    const screen = await mount(PageHost, { component: Page as never, data: first, params: {}, client: queryClient });
    await settle();
    expect(requestedPages(api)).toEqual([1]);

    // The last person loses their name. The cache is edited in place and the change is saved on the server, which now
    // sorts them after the named people. Nothing is scrolled, so the paging stays where it was.
    queryClient.setQueryData(getAllPeoplePagesQuery({ withHidden: true }).queryKey, (data) => ({
      ...data!,
      pages: data!.pages.map((page) => ({
        ...page,
        people: page.people.map((person) => (person.id === last.id ? { ...person, name: '' } : person)),
      })),
    }));
    serverName = '';
    await settle();
    expect(requestedPages(api)).toEqual([1]);

    // Run load() again, as a search or refresh does. It fetches the first page without the page's own query function.
    const next = await load({ url } as never);
    await screen.rerender({ data: next } as never);
    await settle();
    expect(requestedPages(api)).toEqual([1, 1]);

    // The first page now ends the named people, so scrolling to its end must not ask for another page.
    (app.people.nameInput(named.length - 2).element() as HTMLElement).scrollIntoView({ block: 'end' });
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle();
    expect(requestedPages(api)).toEqual([1, 1]);
  });

  test('stops loading pages once the loaded people prove no named ones are left', async ({
    router,
    render,
    settle,
    api,
    app,
  }) => {
    // The server sorts favorites first, then named people first. An unnamed non-favorite therefore ends all named
    // people.
    const page1 = [
      factory.person({ name: 'Alice', isFavorite: true }),
      factory.person({ name: 'Bob' }),
      factory.person({ name: '' }),
    ];
    api.on({
      getAllPeople: pagesOf({ 1: page1, 2: [factory.person({ name: '' })], 3: [factory.person({ name: '' })] }),
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await expect.element(app.people.nameInput(1)).toHaveValue('Bob');

    // The last card is on screen. Without the filter this would request page 2.
    (app.people.nameInput(1).element() as HTMLElement).scrollIntoView({ block: 'end' });
    await settle();

    await expect.poll(() => requestedPages(api)).toEqual([1]);
  });

  test('keeps loading while only unnamed favorites were loaded', async ({ router, render, settle, api, app }) => {
    api.on({
      getAllPeople: pagesOf({
        1: [factory.person({ name: '', isFavorite: true }), factory.person({ name: '', isFavorite: true })],
        2: [factory.person({ name: '', isFavorite: true }), factory.person({ name: 'Carol' })],
        3: [factory.person({ name: '' })],
        4: [factory.person({ name: 'Never' })],
      }),
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    // Page 1 shows nobody, so page 2 is requested without any scrolling.
    await expect.element(app.people.nameInput(0)).toHaveValue('Carol');
    expect(app.people.nameInput(1).elements()).toHaveLength(0);
    expect(requestedPages(api)).toEqual([1, 2]);

    // Page 3 ends with an unnamed non-favorite, so no named person can follow it.
    (app.people.nameInput(0).element() as HTMLElement).scrollIntoView({ block: 'end' });
    await settle();
    await expect.poll(() => requestedPages(api)).toEqual([1, 2, 3]);
    await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
  });

  test('still loads hidden named people when hidden people are shown', async ({ router, render, settle, api, app }) => {
    // Hidden people sort last, so a visible unnamed person does not end the named people.
    api.on({
      getAllPeople: pagesOf({
        1: [factory.person({ name: 'Alice' }), factory.person({ name: '' })],
        2: [factory.person({ name: 'Hidden Hank', isHidden: true }), factory.person({ name: '', isHidden: true })],
        3: [factory.person({ name: 'Never', isHidden: true })],
      }),
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(`${Route.people()}?isHidden=true`);
    await render(Page, load);
    await settle();
    (app.people.nameInput(0).element() as HTMLElement).scrollIntoView({ block: 'end' });

    await expect.poll(() => requestedPages(api)).toEqual([1, 2]);
    await expect.element(app.people.nameInput(1)).toHaveValue('Hidden Hank');
    await expect.element(app.people.nameInput(2)).not.toBeInTheDocument();
  });

  test('stops at a hidden person when hidden people are not shown', async ({ router, render, settle, api, app }) => {
    api.on({
      getAllPeople: pagesOf({
        1: [factory.person({ name: 'Alice' }), factory.person({ name: 'Hidden Hank', isHidden: true })],
        2: [factory.person({ name: 'Never' })],
      }),
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    (app.people.nameInput(0).element() as HTMLElement).scrollIntoView({ block: 'end' });
    await settle();

    await expect.poll(() => requestedPages(api)).toEqual([1]);
  });

  test('hide named stops at the first hidden person instead of reading the whole hidden block', async ({
    router,
    render,
    settle,
    api,
    app,
  }) => {
    // The filter hides every named person, and the hidden people after the visible ones are not shown either.
    api.on({
      getAllPeople: pagesOf({
        1: [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })],
        2: [factory.person({ name: 'Carol' }), factory.person({ name: 'Hank', isHidden: true })],
        3: [factory.person({ name: 'Hidden', isHidden: true }), factory.person({ name: '', isHidden: true })],
        4: [factory.person({ name: '', isHidden: true })],
      }),
    });
    peopleViewFilter.set({ hideUnnamed: false, hideNamed: true });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    // Page 1 shows nobody, so page 2 loads without a scroll. It holds a hidden person, so every later page is hidden
    // too.
    await expect.poll(() => requestedPages(api)).toEqual([1, 2]);
    await settle();
    expect(requestedPages(api)).toEqual([1, 2]);
    await expect.element(page.getByText('people_all_filtered_out')).toBeVisible();
    expect(app.people.nameInput(0).elements()).toHaveLength(0);
  });

  test('a whitespace-only name sorts among the named, so it does not end the named people', async ({
    router,
    render,
    settle,
    api,
    app,
  }) => {
    // The server compares the raw name with an empty string, so a whitespace-only name sorts before the unnamed people.
    api.on({
      getAllPeople: pagesOf({
        1: [factory.person({ name: 'Alice' }), factory.person({ name: '  ' })],
        2: [factory.person({ name: 'Bob' }), factory.person({ name: '' })],
      }),
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    (app.people.nameInput(0).element() as HTMLElement).scrollIntoView({ block: 'end' });
    await settle();

    await expect.poll(() => requestedPages(api)).toEqual([1, 2]);
    await expect.element(app.people.nameInput(1)).toHaveValue('Bob');
    await expect.element(app.people.nameInput(2)).not.toBeInTheDocument();
  });

  test('does not hammer the server when the next page keeps failing', async ({ router, render, settle, api }) => {
    api.on({
      getAllPeople: ({ params = {} }) =>
        params.page === 2
          ? { status: 500, json: { message: 'boom', statusCode: 500 } }
          : {
              json: {
                people: [factory.person({ name: '', isFavorite: true })],
                hasNextPage: true,
                total: 99,
                hidden: 0,
              },
            },
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 500));
    await settle();

    expect(requestedPages(api).filter((number) => number === 2).length).toBeLessThanOrEqual(2);
  });

  test('hiding a loaded person does not stop the paging', async ({ data, router, render, settle, api, app }) => {
    // Enough people that the last card is far below the first ones.
    const first = ['Alice', 'Bob', 'Carol'].map((name) => factory.person({ name }));
    const filler = Array.from({ length: 40 }, (_, index) => factory.person({ name: `Person ${index}` }));
    const dave = factory.person({ name: 'Dave' });
    const loaded = [...first, ...filler];
    data.addPeople([...loaded, dave]);
    api.on({ getAllPeople: pagesOf({ 1: loaded, 2: [dave] }) });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    expect(requestedPages(api)).toEqual([1]);

    // Use native clicks, because with the filter on the cards are laid out where a simulated click cannot reach them.
    (app.people.cardMenuButton(1).element() as HTMLElement).click();
    await expect.element(app.people.menuItem('hide_person')).toBeVisible();
    (app.people.menuItem('hide_person').element() as HTMLElement).click();
    await settle();
    expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: first[1].id }, body: { isHidden: true } });
    expect(requestedPages(api)).toEqual([1]);
    (app.people.nameInput(loaded.length - 2).element() as HTMLElement).scrollIntoView({ block: 'end' });
    await settle();

    await expect.poll(() => requestedPages(api)).toEqual([1, 2]);
    await expect.element(app.people.nameInput(loaded.length - 1)).toHaveValue('Dave');
  });

  test('clearing a loaded name does not stop the paging', async ({ data, router, render, settle, api, app }) => {
    const [alice, bob, carol] = ['Alice', 'Bob', 'Carol'].map((name) => factory.person({ name }));
    data.addPeople([alice, bob, carol]);
    api.on({
      getAllPeople: pagesOf({ 1: [alice, bob], 2: [carol] }),
      // The mock store keeps the old name when the new name is null, so answer with an empty name.
      updatePerson: () => ({ json: { ...alice, name: '' } }),
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await app.people.nameInput(0).fill('');
    await userEvent.keyboard('{Enter}');
    await settle();
    (app.people.nameInput(0).element() as HTMLElement).scrollIntoView({ block: 'end' });

    expect(api.updatePerson).toHaveBeenCalledWith({ params: { id: alice.id }, body: { name: null } });
    await expect.poll(() => requestedPages(api)).toEqual([1, 2]);
    await settle();
    await expect.element(app.people.nameInput(1)).toHaveValue('Carol');
  });

  test('offers a retry when the next page fails to load', async ({ router, render, settle, api, app }) => {
    let failing = true;
    const carol = factory.person({ name: 'Carol' });
    api.on({
      getAllPeople: ({ params = {} }) =>
        params.page === 2
          ? failing
            ? { status: 500, json: { message: 'boom', statusCode: 500 } }
            : { json: { people: [carol], hasNextPage: false, total: 99, hidden: 0 } }
          : {
              json: {
                people: [factory.person({ name: '', isFavorite: true })],
                hasNextPage: true,
                total: 99,
                hidden: 0,
              },
            },
    });
    peopleViewFilter.set({ hideUnnamed: true, hideNamed: false });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();

    await expect.element(page.getByText('errors.failed_to_load_people')).toBeVisible();
    failing = false;
    await page.getByRole('button', { name: 'retry', exact: true }).click();
    await settle();

    await expect.element(app.people.nameInput(0)).toHaveValue('Carol');
    await expect.element(page.getByText('errors.failed_to_load_people')).not.toBeInTheDocument();
  });

  test('loads the next page when the filter is off', async ({ router, render, settle, api, app }) => {
    api.on({
      getAllPeople: pagesOf({
        1: [factory.person({ name: 'Alice' }), factory.person({ name: '' })],
        2: [factory.person({ name: '' })],
      }),
    });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    expect(requestedPages(api)).toEqual([1]);

    await app.people.nameInput(1).hover();
    await settle();

    expect(requestedPages(api)).toEqual([1, 2]);
  });
});

describe('select mode', () => {
  type Context = Pick<Mock, 'data' | 'router' | 'render' | 'settle'> & { app: App; api: Mock['api'] };

  const open = async (
    { data, router, render, settle }: Pick<Mock, 'data' | 'router' | 'render' | 'settle'>,
    people: PersonResponseDto[],
  ) => {
    data.addPeople(people);
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
  };

  const searchByPerson = (api: Mock['api'], assetsByPerson: Record<string, AssetResponseDto[]>) =>
    api.on({
      searchAssets: ({ body }) => {
        const items = assetsByPerson[body.personIds?.[0] ?? ''] ?? [];
        return { json: { assets: { count: items.length, items, nextPage: null, nextCursor: null } } };
      },
    });

  test('a click ticks a card instead of opening the person, and the bar shows up', async ({
    data,
    router,
    render,
    settle,
    app,
  }) => {
    const [alice, bob] = [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })];
    await open({ data, router, render, settle }, [alice, bob]);
    await expect.element(app.people.select.cards.first()).not.toBeInTheDocument();

    await app.people.select.button.click();
    await expect.element(app.people.select.card('Alice')).toHaveAttribute('aria-checked', 'false');
    await expect.element(app.people.select.bar).not.toBeInTheDocument();
    await app.people.select.card('Alice').click();

    await expect.element(app.people.select.card('Alice')).toHaveAttribute('aria-checked', 'true');
    await expect.element(app.people.select.card('Bob')).toHaveAttribute('aria-checked', 'false');
    await expect.element(app.people.select.bar).toBeVisible();
    expect(router.url.pathname).toBe(Route.people());

    await app.people.select.card('Alice').click();
    await expect.element(app.people.select.bar).not.toBeInTheDocument();
  });

  test('shift click selects the range of the cards shown', async ({ data, router, render, settle, app }) => {
    const people = ['A', 'B', 'C', 'D', 'E'].map((name) => factory.person({ name }));
    await open({ data, router, render, settle }, people);
    await app.people.select.button.click();

    await app.people.select.card('B').click();
    await app.people.select.card('D').click({ modifiers: ['Shift'] });

    for (const [name, checked] of [
      ['A', false],
      ['B', true],
      ['C', true],
      ['D', true],
      ['E', false],
    ] as const) {
      await expect.element(app.people.select.card(name)).toHaveAttribute('aria-checked', String(checked));
    }
  });

  test('Escape and Cancel leave select mode and clear the selection', async ({ data, router, render, settle, app }) => {
    const [alice, bob] = [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })];
    await open({ data, router, render, settle }, [alice, bob]);

    await app.people.select.button.click();
    await userEvent.keyboard('{Escape}');
    await expect.element(app.people.select.cards.first()).not.toBeInTheDocument();

    await app.people.select.button.click();
    await app.people.select.card('Alice').click();
    await userEvent.keyboard('{Escape}');
    await expect.element(app.people.select.cards.first()).not.toBeInTheDocument();
    await expect.element(app.people.select.bar).not.toBeInTheDocument();

    await app.people.select.button.click();
    await expect.element(app.people.select.card('Alice')).toHaveAttribute('aria-checked', 'false');
    await app.people.select.card('Alice').click();
    await app.people.select.cancelButton.click();
    await expect.element(app.people.select.cards.first()).not.toBeInTheDocument();
  });

  test('Escape in the filter dialog closes only the dialog and keeps select mode', async ({
    data,
    router,
    render,
    settle,
    app,
  }) => {
    await open({ data, router, render, settle }, [factory.person({ name: 'Alice' }), factory.person({ name: 'Bob' })]);
    await app.people.select.button.click();
    await app.people.filtersButton.click();
    await expect.element(page.getByRole('dialog')).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(app.people.select.card('Alice')).toBeVisible();
    await expect.element(app.people.select.button).toHaveAttribute('aria-pressed', 'true');
  });

  test('an unnamed card keeps its hover preview in select mode', async ({ data, router, render, settle, app }) => {
    const junk = factory.person({ name: '' });
    await open({ data, router, render, settle }, [junk]);

    await app.people.select.button.click();

    const card = app.people.select.cards.first().element();
    expect(card.querySelector(`[data-person-id="${CSS.escape(junk.id)}"]`)).not.toBeNull();
  });

  test('the selection survives the next page loading, and a range reaches across pages', async ({
    data,
    router,
    render,
    settle,
    app,
    api,
  }) => {
    const [alice, bob, carol] = ['Alice', 'Bob', 'Carol'].map((name) => factory.person({ name }));
    data.addPeople([alice, bob, carol]);
    const body = (people: PersonResponseDto[], hasNextPage: boolean) => ({
      json: { people, hasNextPage, total: 3, hidden: 0 },
    });
    api.on({
      getAllPeople: ({ params = {} }) => (params.page === 2 ? body([carol], false) : body([alice, bob], true)),
    });
    await router.goto(Route.people());
    await render(Page, load);
    await settle();
    await app.people.select.button.click();
    await app.people.select.card('Alice').click();

    await app.people.select.card('Bob').hover();
    await settle();
    await expect.element(app.people.select.card('Carol')).toBeVisible();
    await expect.element(app.people.select.card('Alice')).toHaveAttribute('aria-checked', 'true');

    await app.people.select.card('Carol').click({ modifiers: ['Shift'] });
    await expect.element(app.people.select.card('Bob')).toHaveAttribute('aria-checked', 'true');
    await expect.element(app.people.select.card('Carol')).toHaveAttribute('aria-checked', 'true');
  });

  describe('merge', () => {
    const start = async (context: Context, selected: string[]) => {
      const alice = factory.person({ name: 'Alice' });
      const carol = factory.person({ name: 'Carol' });
      const junk = factory.person({ name: '' });
      // Like the real server, include the target in the answer as a success.
      context.api.on({
        mergePeople: ({ body }) => ({
          json: [{ id: body.ids[0], success: true }, ...context.data.mergePeople(body.ids)],
        }),
      });
      await open(context, [alice, carol, junk]);
      await context.app.people.select.button.click();
      for (const name of selected) {
        await (name === 'junk' ? context.app.people.select.cards.nth(2) : context.app.people.select.card(name)).click();
      }
      await context.app.people.select.mergeButton.click();
      return { alice, carol, junk };
    };

    test('merges the ticked people into another person', async ({ data, router, render, settle, app, api }) => {
      const { alice, carol, junk } = await start({ data, router, render, settle, app, api }, ['Carol', 'junk']);

      await app.people.select.target('Alice').click();
      await app.confirmButton.click();
      await settle();

      expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [alice.id, carol.id, junk.id] } });
      await expect.element(app.people.select.cards.first()).not.toBeInTheDocument();
    });

    test('the target may be one of the ticked people, and is not merged into itself', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const { carol, junk } = await start({ data, router, render, settle, app, api }, ['Carol', 'junk']);

      await app.people.select.target('Carol').click();
      await app.confirmButton.click();
      await settle();

      expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [carol.id, junk.id] } });
    });

    test('the ticked unnamed people are offered as target when the first page holds only named people', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const [alice, carol] = ['Alice', 'Carol'].map((name) => factory.person({ name }));
      const junk = factory.person({ name: '' });
      const body = (people: PersonResponseDto[]) => ({
        json: { people, hasNextPage: false, total: 3, hidden: 0 },
      });
      api.on({
        // The picker asks for the first 100 visible people, which the named people fill.
        getAllPeople: ({ params = {} }) => body(params.withHidden === false ? [alice, carol] : [alice, carol, junk]),
        mergePeople: ({ body }) => ({ json: [{ id: body.ids[0], success: true }, ...data.mergePeople(body.ids)] }),
      });
      await open({ data, router, render, settle }, [alice, carol, junk]);
      await app.people.select.button.click();
      await app.people.select.card('Carol').click();
      await app.people.select.cards.nth(2).click();
      await app.people.select.mergeButton.click();

      // The unnamed person has no name to read out, so the button has a label and reports that it is ticked.
      const unnamed = page.getByRole('dialog').getByRole('button', { name: 'select', exact: true });
      await expect.element(unnamed).toHaveAttribute('aria-pressed', 'true');
      await unnamed.click();
      await app.confirmButton.click();
      await settle();

      expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [junk.id, carol.id] } });
    });

    test('choosing the only ticked person as target tells that there is nothing to merge', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const danger = vi.spyOn(toastManager, 'danger');
      const alice = factory.person({ name: 'Alice' });
      await open({ data, router, render, settle }, [alice, factory.person({ name: 'Carol' })]);
      await app.people.select.button.click();
      await app.people.select.card('Alice').click();
      await app.people.select.mergeButton.click();

      await app.people.select.target('Alice').click();
      await settle();

      expect(danger).toHaveBeenCalledWith('people_merge_nothing_to_merge');
      expect(api.mergePeople.calls).toHaveLength(0);
    });

    test('declining the confirmation merges nothing and keeps the selection', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      await start({ data, router, render, settle, app, api }, ['Carol']);

      await app.people.select.target('Alice').click();
      await app.cancelButton.click();
      await settle();

      expect(api.mergePeople.calls).toHaveLength(0);
      await expect.element(app.people.select.card('Carol')).toHaveAttribute('aria-checked', 'true');
    });

    test('a source the server refused stays selected and is reported', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const { alice, carol, junk } = await start({ data, router, render, settle, app, api }, ['Carol', 'junk']);
      api.on({
        mergePeople: () => ({
          status: 200,
          json: [
            { id: alice.id, success: true },
            { id: carol.id, success: true },
            { id: junk.id, success: false, error: BulkIdErrorReason.NoPermission },
          ],
        }),
      });

      await app.people.select.target('Alice').click();
      await app.confirmButton.click();
      await settle();

      expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [alice.id, carol.id, junk.id] } });
      await expect.element(app.people.select.bar).toBeVisible();
      await expect.element(app.people.select.cards.nth(2)).toHaveAttribute('aria-checked', 'true');
      await expect.element(app.people.select.card('Carol')).toHaveAttribute('aria-checked', 'false');
    });

    const sharedPerson = () =>
      factory.person({ name: 'Dave', sharedBy: [{ id: crypto.randomUUID(), name: 'Sam' } as never] });

    test('the target picker does not offer people shared with you', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const alice = factory.person({ name: 'Alice' });
      const junk = factory.person({ name: '' });
      await open({ data, router, render, settle }, [alice, sharedPerson(), junk]);
      await app.people.select.button.click();
      await app.people.select.cards.nth(2).click();
      await app.people.select.mergeButton.click();

      await expect.element(app.people.select.target('Alice')).toBeVisible();
      await expect.element(app.people.select.target('Dave')).not.toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      expect(api.mergePeople.calls).toHaveLength(0);
    });

    test('a shared person among the ticked is left out of the merge and stays selected', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const alice = factory.person({ name: 'Alice' });
      const junk = factory.person({ name: '' });
      api.on({
        mergePeople: ({ body }) => ({ json: [{ id: body.ids[0], success: true }, ...data.mergePeople(body.ids)] }),
      });
      await open({ data, router, render, settle }, [alice, sharedPerson(), junk]);
      await app.people.select.button.click();
      await app.people.select.card('Dave').click();
      await app.people.select.cards.nth(2).click();
      await app.people.select.mergeButton.click();

      await app.people.select.target('Alice').click();
      await app.confirmButton.click();
      await settle();

      expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [alice.id, junk.id] } });
      await expect.element(app.people.select.bar).toBeVisible();
      await expect.element(app.people.select.card('Dave')).toHaveAttribute('aria-checked', 'true');
    });

    test('a refused target is no success: the whole selection stays', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const { alice, carol, junk } = await start({ data, router, render, settle, app, api }, ['Carol', 'junk']);
      // The server refused Alice and merged into the next person it allows.
      api.on({
        mergePeople: () => ({
          status: 200,
          json: [
            { id: alice.id, success: false, error: BulkIdErrorReason.NoPermission },
            { id: carol.id, success: true },
            { id: junk.id, success: true },
          ],
        }),
      });

      await app.people.select.target('Alice').click();
      await app.confirmButton.click();
      await settle();

      expect(api.mergePeople).toHaveBeenCalledWith({ body: { ids: [alice.id, carol.id, junk.id] } });
      await expect.element(app.people.select.bar).toBeVisible();
      await expect.element(app.people.select.card('Carol')).toHaveAttribute('aria-checked', 'true');
      await expect.element(app.people.select.cards.nth(2)).toHaveAttribute('aria-checked', 'true');
    });

    test('the target picker finds people by name', async ({ data, router, render, settle, app, api }) => {
      await start({ data, router, render, settle, app, api }, ['junk']);

      await page.getByRole('dialog').getByPlaceholder('search_people').fill('Car');

      await expect.element(app.people.select.target('Carol')).toBeVisible();
      await expect.element(app.people.select.target('Alice')).not.toBeInTheDocument();
      expect(api.searchPerson).toHaveBeenCalledWith({ params: { name: 'Car', withHidden: false } });

      await userEvent.keyboard('{Escape}');
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      await expect.element(app.people.select.card('Alice')).toBeVisible();
    });
  });

  describe('delete', () => {
    const start = async (context: Context) => {
      const nina = factory.person({ name: 'Nina' });
      const junk1 = factory.person({ name: '' });
      const junk2 = factory.person({ name: '' });
      const alone = factory.asset({ people: [junk1] });
      const withNina = factory.asset({ people: [junk1, nina] });
      const both = factory.asset({ people: [junk1, junk2] });
      searchByPerson(context.api, { [junk1.id]: [alone, withNina, both], [junk2.id]: [both] });
      // The mock data has no delete of its own, so merging into Nina removes the people, as the server would.
      context.api.on({
        deletePeople: ({ body }) => {
          context.data.mergePeople([nina.id, ...body.ids]);
          return { status: 204 };
        },
      });
      await open(context, [nina, junk1, junk2]);
      await context.app.people.select.button.click();
      await context.app.people.select.cards.nth(1).click();
      await context.app.people.select.cards.nth(2).click();
      await context.app.people.select.deleteButton.click();
      return { nina, junk1, junk2, alone, withNina, both };
    };

    test('asks first, trashes without force, keeps assets of named people, then deletes the people', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
    }) => {
      const { junk1, junk2, alone, both } = await start({ data, router, render, settle, app, api });

      await expect.element(app.people.select.deleteDialog.text('people_delete_confirm_kept')).toBeVisible();
      expect(api.deleteAssets.calls).toHaveLength(0);
      expect(api.deletePeople.calls).toHaveLength(0);

      const listRequests = api.getAllPeople.calls.length;
      await app.people.select.deleteDialog.confirmButton.click();
      await settle();

      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [alone.id, both.id], force: false } });
      expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: [junk1.id, junk2.id] } });
      // Page numbers shift when people disappear, so the loaded pages must be fetched again starting from page 1.
      expect(api.getAllPeople.calls.length).toBeGreaterThan(listRequests);
      expect(api.getAllPeople.calls.at(-1)?.params?.page ?? 1).toBe(1);
      await expect.element(app.people.select.cards.first()).not.toBeInTheDocument();
      await expect.element(app.people.nameInput(0)).toHaveValue('Nina');
      await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
    });

    test('a failing batch shows how far it got, keeps the people, and can be retried', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
      logger,
    }) => {
      const { junk1, junk2, alone, both } = await start({ data, router, render, settle, app, api });
      api.on({ deleteAssets: () => ({ status: 500, json: { message: 'boom', statusCode: 500 } }) });

      await app.people.select.deleteDialog.confirmButton.click();
      await settle();

      await expect.element(app.people.select.deleteDialog.alert).toBeVisible();
      await expect.element(app.people.select.deleteDialog.text('people_delete_failed_trash')).toBeVisible();
      expect(logger.error).toHaveBeenCalledWith(/bulk delete failed/);
      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [alone.id, both.id], force: false } });
      expect(api.deletePeople.calls).toHaveLength(0);
      await expect.element(app.people.select.deleteDialog.retryButton).toBeVisible();

      api.on({ deleteAssets: () => ({ status: 204 }) });
      await app.people.select.deleteDialog.retryButton.click();
      await app.people.select.deleteDialog.confirmButton.click();
      await settle();

      expect(api.deleteAssets.calls).toHaveLength(2);
      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [alone.id, both.id], force: false } });
      expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: [junk1.id, junk2.id] } });
    });

    test('a retry skips people the server already deleted', async ({
      data,
      router,
      render,
      settle,
      app,
      api,
      logger,
    }) => {
      const { nina, junk1, junk2, alone, both } = await start({ data, router, render, settle, app, api });
      // The first response is lost, but the server did delete the first person.
      api.on({
        deletePeople: () => {
          data.mergePeople([nina.id, junk1.id]);
          return { status: 500, json: { message: 'no answer', statusCode: 500 } };
        },
      });

      await app.people.select.deleteDialog.confirmButton.click();
      await settle();
      await expect.element(app.people.select.deleteDialog.text('people_delete_failed_people')).toBeVisible();
      expect(logger.error).toHaveBeenCalledWith(/bulk delete failed/);
      expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: [junk1.id, junk2.id] } });

      api.on({
        deletePeople: ({ body }) => {
          data.mergePeople([nina.id, ...body.ids]);
          return { status: 204 };
        },
      });
      await app.people.select.deleteDialog.retryButton.click();
      await app.people.select.deleteDialog.confirmButton.click();
      await settle();

      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [alone.id, both.id], force: false } });
      // On the retry, only the people who still exist are counted again.
      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: [both.id], force: false } });
      expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: [junk2.id] } });
      expect(api.deletePeople.calls).toHaveLength(2);
      await expect.element(app.people.select.cards.first()).not.toBeInTheDocument();
      await expect.element(app.people.nameInput(1)).not.toBeInTheDocument();
    });

    test('cancelling while counting writes nothing', async ({ data, router, render, settle, app, api }) => {
      const junk = factory.person({ name: '' });
      let release = () => {};
      const stalled = new Promise<void>((resolve) => (release = resolve));
      api.on({
        searchAssets: async () => {
          await stalled;
          return { json: { assets: { count: 0, items: [], nextPage: null, nextCursor: null } } };
        },
      });
      await open({ data, router, render, settle }, [junk]);
      await app.people.select.button.click();
      await app.people.select.cards.first().click();
      await app.people.select.deleteButton.click();
      await expect.element(app.people.select.deleteDialog.counting).toBeVisible();

      await app.people.select.deleteDialog.cancelButton.click();
      await expect.element(app.people.select.deleteDialog.counting).not.toBeInTheDocument();
      release();
      await settle();

      expect(api.deleteAssets.calls).toHaveLength(0);
      expect(api.deletePeople.calls).toHaveLength(0);
      await expect.element(app.people.select.cards.first()).toHaveAttribute('aria-checked', 'true');
    });

    test('Delete is off for a person shared with you', async ({ data, router, render, settle, app }) => {
      const shared = factory.person({
        name: '',
        sharedBy: [{ id: crypto.randomUUID(), name: 'Sam', email: 'sam@immich.cloud' } as never],
      });
      await open({ data, router, render, settle }, [shared]);
      await app.people.select.button.click();
      await app.people.select.cards.first().click();

      await expect.element(app.people.select.deleteButton).toBeDisabled();
    });
  });
});
