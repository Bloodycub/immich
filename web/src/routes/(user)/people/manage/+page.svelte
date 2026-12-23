<script lang="ts">
  import ImageThumbnail from '#lib/components/assets/thumbnail/ImageThumbnail.svelte';
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import { MANAGE_PEOPLE_PARAMS, peopleManageSettings } from '#lib/managers/people-manage-settings.svelte.ts';
  import { peopleViewFilter } from '#lib/managers/people-view-filter.svelte.ts';
  import { createInfiniteQuery, executeMutation, queryClient } from '#lib/queries/client.ts';
  import { getAllPeoplePagesQuery, updatePeopleMutation } from '#lib/queries/person.query.ts';
  import { QueryKeys } from '#lib/queries/query-keys.ts';
  import { Route } from '#lib/route.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getPeopleThumbnailUrl } from '#lib/utils.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import { uniquePeople } from '#lib/utils/person.ts';
  import type { BulkIdResponseDto, PeopleResponseDto, PersonResponseDto } from '@immich/sdk';
  import { Button, ContextMenuButton, IconButton, LoadingSpinner, toastManager, type MenuItems } from '@immich/ui';
  import { mdiCheck, mdiClose, mdiEye, mdiEyeMinus, mdiEyeOff, mdiEyeSettings, mdiRestart } from '@mdi/js';
  import type { InfiniteData } from '@tanstack/svelte-query';
  import { onDestroy } from 'svelte';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';
  import PeopleInfiniteScroll from '../PeopleInfiniteScroll.svelte';

  // The eye menu is a view filter, kept in this browser: nothing is sent to the server by it. What is saved is the
  // people clicked on the page, with Done.
  const hideUnnamed = $derived(peopleViewFilter.hideUnnamed);
  const filtering = $derived(peopleViewFilter.active);
  // with only the unnamed left out, the named are near the start of the visible and of the hidden people
  const partitioned = $derived(hideUnnamed && !peopleViewFilter.hideNamed);
  // with everything left out, nobody is asked for
  const everythingHidden = $derived(peopleViewFilter.everything);

  const allQuery = createInfiniteQuery(() => ({
    ...getAllPeoplePagesQuery(MANAGE_PEOPLE_PARAMS.all),
    enabled: !partitioned && !everythingHidden,
  }));
  const visibleQuery = createInfiniteQuery(() => ({
    ...getAllPeoplePagesQuery(MANAGE_PEOPLE_PARAMS.visible),
    enabled: partitioned,
  }));
  const hiddenQuery = createInfiniteQuery(() => ({
    ...getAllPeoplePagesQuery(MANAGE_PEOPLE_PARAMS.hidden),
    enabled: partitioned,
  }));

  const pagePeople = (pages: PeopleResponseDto[] | undefined) => pages?.flatMap((page) => page.people) ?? [];
  // the server sorts by isHidden asc, isFavorite desc, then name = '' (named first): once a person with no name that is
  // no favourite is loaded, every named person of the list is loaded. Names are compared as the server does, untrimmed.
  const namedAreLoaded = (loaded: PersonResponseDto[]) => loaded.some((person) => !person.name && !person.isFavorite);

  const allPeople = $derived(pagePeople(allQuery.data?.pages));
  const visiblePeople = $derived(pagePeople(visibleQuery.data?.pages));
  const hiddenPeople = $derived(pagePeople(hiddenQuery.data?.pages));
  // the list the next page comes from: the visible people, then the hidden ones, up to where the named end
  const canLoadVisible = $derived(partitioned && !!visibleQuery.hasNextPage && !namedAreLoaded(visiblePeople));
  const canLoadHidden = $derived(partitioned && !!hiddenQuery.hasNextPage && !namedAreLoaded(hiddenPeople));
  // The people of the list the filter asks for, and while it has not answered yet, the people that are loaded already:
  // a switch never shows an empty grid for the time of a request. The view filter is applied to either.
  const partitionedPeople = $derived.by(() => {
    if (!visibleQuery.data) {
      // nothing of the visible people yet: what the other list holds, with the hidden after the visible
      return allPeople;
    }
    // the hidden people come after the last visible one: while the visible list grows, they would sit between its pages.
    // The visible people the other list holds already follow the ones loaded here, so that the grid does not shrink when
    // the first page arrives: both lists have the server's order, and the pages that overlap are dropped by id below.
    return canLoadVisible
      ? [...visiblePeople, ...allPeople.filter((person) => !person.isHidden && peopleViewFilter.matches(person))]
      : [...visiblePeople, ...(hiddenQuery.data ? hiddenPeople : allPeople.filter((person) => person.isHidden))];
  });
  const sourcePeople = $derived.by(() => {
    if (everythingHidden) {
      return [];
    }
    if (partitioned) {
      return partitionedPeople;
    }
    return allQuery.data ? allPeople : [...visiblePeople, ...hiddenPeople];
  });
  // pages can overlap when the list shifts between requests, and the grid is keyed by id
  const loadedPeople = $derived(uniquePeople(sourcePeople));
  const people = $derived(filtering ? loadedPeople.filter((person) => peopleViewFilter.matches(person)) : loadedPeople);

  const nextQuery = $derived(partitioned ? (canLoadVisible ? visibleQuery : hiddenQuery) : allQuery);
  // with everything left out nothing is asked for, whatever a query that is off still holds
  const canLoadMore = $derived(
    !everythingHidden && (partitioned ? canLoadVisible || canLoadHidden : !!allQuery.hasNextPage),
  );
  // a list that has not answered yet counts as loading, so that the empty state does not flash before it
  const fetching = $derived(
    !everythingHidden &&
      (partitioned
        ? visibleQuery.isFetching || hiddenQuery.isFetching || visibleQuery.isPending
        : allQuery.isFetching || allQuery.isPending),
  );
  const loadFailed = $derived(
    !everythingHidden && (partitioned ? visibleQuery.isError || hiddenQuery.isError : allQuery.isError),
  );
  // the page the next one follows shows nobody: nothing at the end of the grid asks for more
  const lastPageShowsNobody = $derived(
    (nextQuery.data?.pages.at(-1)?.people ?? []).every((person) => !peopleViewFilter.matches(person)),
  );
  // While the visible list is shown together with the people of the all list, a visible page whose people are all on the
  // grid already adds no card: the last card stays, the scroll observer sees no change and would not ask for more.
  const lastPageAddsNothing = $derived.by(() => {
    const last = visibleQuery.data?.pages.at(-1);
    if (!canLoadVisible || !last) {
      return false;
    }
    const rendered = new Set(allPeople.map(({ id }) => id));
    return last.people.every((person) => rendered.has(person.id) || !peopleViewFilter.matches(person));
  });
  const totalPeopleCount = $derived(allQuery.data?.pages[0].total ?? 0);
  const description = $derived(
    filtering
      ? canLoadMore || fetching
        ? ''
        : `(${people.length.toLocaleString($locale)})`
      : `(${totalPeopleCount.toLocaleString($locale)})`,
  );

  $effect(() => {
    // a failed request must not retrigger itself: retry is off, so the error stays until a scroll succeeds
    if (
      filtering &&
      !everythingHidden &&
      canLoadMore &&
      (lastPageShowsNobody || lastPageAddsNothing) &&
      !fetching &&
      !loadFailed
    ) {
      void nextQuery.fetchNextPage();
    }
  });

  let saveProgress: { saved: number; total: number } | undefined = $state();
  const saving = $derived(!!saveProgress);
  // replaced as a whole on every change: per-key writes to a reactive map re-run every card that is not in it
  let overrides = $state.raw(new Map<string, boolean>());
  // what the server has for the people clicked, who may no longer be on the page (the view filter changed)
  // plain on purpose: nothing reacts to it
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const clickedHidden = new Map<string, boolean>();

  const handleTogglePerson = (person: PersonResponseDto, hidden: boolean) => {
    clickedHidden.set(person.id, person.isHidden);
    const next = new Map(overrides);
    setHiddenOverride(next, person, !hidden);
    overrides = next;
  };

  // only what was clicked: the view filter is not part of it
  const handleReset = () => {
    overrides = new Map();
  };

  const loadNextPage = () => {
    if (canLoadMore && !nextQuery.isFetchingNextPage) {
      void nextQuery.fetchNextPage();
    }
  };

  // every list in use that failed is asked again, not only the one the next page comes from: with the first page of the
  // visible people failed, the next page is nominally the hidden list. A list whose next page failed asks for that page
  // only (a refetch would download every loaded page again), and one that is off is left alone.
  const handleRetry = () => {
    const inUse = everythingHidden ? [] : partitioned ? [visibleQuery, hiddenQuery] : [allQuery];
    for (const query of inUse) {
      if (!query.isError) {
        continue;
      }
      // the query says what failed: the page after the loaded ones, or the pages that are loaded (a refresh after a save)
      void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch());
    }
  };

  const showAll = () => peopleViewFilter.set({ hideUnnamed: false, hideNamed: false });

  let destroyed = false;
  onDestroy(() => (destroyed = true));

  const handleSaveVisibility = async () => {
    if (saveProgress) {
      return;
    }
    // what the server already has is not sent, whatever made the override stale
    const serverHidden: Record<string, boolean> = Object.fromEntries(clickedHidden);
    for (const person of loadedPeople) {
      serverHidden[person.id] = person.isHidden;
    }
    const changes = Array.from(overrides, ([id, isHidden]) => ({ id, isHidden })).filter(
      ({ id, isHidden }) => serverHidden[id] !== isHidden,
    );
    if (changes.length === 0) {
      await goto(Route.people());
      return;
    }

    // the server writes every person, so a large change is sent in batches to show progress and to keep what is saved
    const results: BulkIdResponseDto[] = [];
    saveProgress = { saved: 0, total: changes.length };
    try {
      for (let start = 0; start < changes.length; start += peopleManageSettings.saveBatchSize) {
        const batch = changes.slice(start, start + peopleManageSettings.saveBatchSize);
        let batchResults: BulkIdResponseDto[] | undefined;
        let failure: unknown;
        // a batch that gets no answer is a failed batch, not a save that never ends: the request is aborted, and the
        // wait for it is dropped too, in case nothing along the way reacts to the abort
        const request = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          request.abort();
        }, peopleManageSettings.saveBatchTimeoutMs);
        let stopWaiting = () => {};
        const answered = new Promise<void>((resolve) => {
          stopWaiting = () => request.signal.removeEventListener('abort', onAbort);
          const onAbort = () => resolve();
          request.signal.addEventListener('abort', onAbort);
        });
        try {
          await Promise.race([
            executeMutation(
              () => updatePeopleMutation({ error: { toast: false } }),
              [{ peopleUpdateDto: { people: batch } }, { signal: request.signal }],
              {
                onSuccess: (response) => !timedOut && (batchResults = response),
                onError: (error) => !timedOut && (failure = error),
              },
            ),
            answered,
          ]);
        } finally {
          clearTimeout(timer);
          stopWaiting();
        }
        if (!batchResults) {
          failure = timedOut ? new Error(`no answer for ${peopleManageSettings.saveBatchTimeoutMs} ms`) : failure;
          console.error('[people/manage] save failed', failure);
          commitSaved(results, changes, true);
          handleError(failure, $t('errors.unable_to_change_visibility', { values: { count: changes.length - start } }));
          return;
        }

        // the overrides stay until the end: the grid still shows the old visibility for people already saved
        results.push(...batchResults);
        saveProgress = { saved: start + batch.length, total: changes.length };
      }

      const allSaved = results.every(({ success }) => success);
      // people the server refused stay pending, so Done can retry them: stay until everyone is saved
      commitSaved(results, changes, !allSaved);
      showVisibilityToasts(results);
      // a save that outlasts the page (the user went elsewhere meanwhile) must not pull the app back
      if (allSaved && !destroyed) {
        void goto(Route.people());
      }
    } catch (error) {
      // whatever goes wrong, the button must not be left loading
      console.error('[people/manage] save failed', error);
      handleError(error, $t('errors.unable_to_change_visibility', { values: { count: changes.length } }));
    } finally {
      saveProgress = undefined;
    }
  };

  // the cached people still hold the old visibility, and the saved ones must not flip back once their overrides go
  const commitSaved = (results: BulkIdResponseDto[], changes: { id: string; isHidden: boolean }[], stay: boolean) => {
    const sent: Record<string, boolean> = Object.fromEntries(changes.map(({ id, isHidden }) => [id, isHidden]));
    const saved: Record<string, boolean> = Object.fromEntries(
      results.filter(({ success }) => success).map(({ id }) => [id, sent[id]]),
    );
    queryClient.setQueriesData<InfiniteData<PeopleResponseDto>>(
      { queryKey: QueryKeys.peoplePages({}) },
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            people: page.people.map((person) =>
              saved[person.id] === undefined ? person : { ...person, isHidden: saved[person.id] },
            ),
          })),
        },
    );
    for (const [id, isHidden] of Object.entries(saved)) {
      clickedHidden.set(id, isHidden);
    }
    // The order of the people on the server has changed. Leaving the page, the next visit refetches; staying, the grid
    // refetches now, and a refetch that fails leaves the committed people as they are.
    void queryClient.invalidateQueries({
      queryKey: QueryKeys.peoplePages({}),
      refetchType: stay ? 'active' : 'none',
    });
    overrides = new Map([...overrides].filter(([id]) => saved[id] === undefined));
  };

  const showVisibilityToasts = (results: BulkIdResponseDto[]) => {
    const successCount = results.filter(({ success }) => success).length;
    const failCount = results.length - successCount;
    if (failCount > 0) {
      toastManager.warning($t('errors.unable_to_change_visibility', { values: { count: failCount } }));
    }
    toastManager.primary($t('visibility_changed', { values: { count: successCount } }));
  };

  const setHiddenOverride = (
    map: Map<string, boolean>,
    person: Pick<PersonResponseDto, 'id' | 'isHidden'>,
    isHidden: boolean,
  ) => {
    if (isHidden === person.isHidden) {
      map.delete(person.id);
      return;
    }
    map.set(person.id, isHidden);
  };

  // the menu items show which filter is on by an icon only, and the menu has no checked state to give them: the button
  // that opens it says what is on
  const menuLabel = $derived(
    everythingHidden
      ? `${$t('show_and_hide_people')}: ${$t('hide_all_people')}`
      : filtering
        ? `${$t('show_and_hide_people')}: ${$t(hideUnnamed ? 'hide_unnamed_people' : 'hide_named_people')}`
        : $t('show_and_hide_people'),
  );
  const menuItems: MenuItems = $derived([
    {
      title: $t('show_all_people'),
      icon: filtering ? mdiEye : mdiCheck,
      color: filtering ? undefined : ('primary' as const),
      onAction: showAll,
    },
    {
      title: $t('hide_all_people'),
      icon: everythingHidden ? mdiCheck : mdiEyeOff,
      color: everythingHidden ? ('primary' as const) : undefined,
      onAction: () =>
        peopleViewFilter.set(
          everythingHidden ? { hideUnnamed: false, hideNamed: false } : { hideUnnamed: true, hideNamed: true },
        ),
    },
    {
      title: $t('hide_unnamed_people'),
      icon: hideUnnamed ? mdiCheck : mdiEyeSettings,
      color: hideUnnamed ? ('primary' as const) : undefined,
      onAction: () => peopleViewFilter.set({ hideUnnamed: !hideUnnamed, hideNamed: peopleViewFilter.hideNamed }),
    },
    {
      title: $t('hide_named_people'),
      icon: peopleViewFilter.hideNamed ? mdiCheck : mdiEyeMinus,
      color: peopleViewFilter.hideNamed ? ('primary' as const) : undefined,
      onAction: () => peopleViewFilter.set({ hideUnnamed, hideNamed: !peopleViewFilter.hideNamed }),
    },
  ]);
</script>

<UserPageLayout title={$t('show_and_hide_people')} {description}>
  {#snippet buttons()}
    <div class="flex items-center justify-end">
      <div class="flex items-center md:me-4">
        <IconButton
          shape="round"
          color="secondary"
          variant="ghost"
          aria-label={$t('close')}
          icon={mdiClose}
          href={Route.people()}
          disabled={saving}
        />
        <IconButton
          shape="round"
          color="secondary"
          variant="ghost"
          aria-label={$t('reset_people_visibility')}
          icon={mdiRestart}
          disabled={saving}
          onclick={handleReset}
        />
        <ContextMenuButton icon={mdiEyeSettings} aria-label={menuLabel} position="top-right" items={menuItems} />
      </div>
      <Button loading={saving} onclick={handleSaveVisibility} size="small">
        {#if saveProgress && saveProgress.total > peopleManageSettings.saveBatchSize}
          {saveProgress.saved.toLocaleString($locale)} / {saveProgress.total.toLocaleString($locale)}
        {:else}
          {$t('done')}
        {/if}
      </Button>
    </div>
  {/snippet}

  {#if loadFailed}
    <div
      role="alert"
      class="mx-2 mb-2 flex items-center justify-between gap-2 rounded-xl bg-danger-100 p-3 text-danger-900 md:mx-8"
    >
      {$t('errors.failed_to_load_people')}
      <Button size="small" color="secondary" onclick={handleRetry}>
        {$t('retry')}
      </Button>
    </div>
  {/if}

  {#if filtering && people.length === 0 && !canLoadMore && !fetching && !loadFailed}
    <div class="flex flex-col items-center gap-3 p-8 text-center">
      <p>{$t('people_all_filtered_out')}</p>
      <Button size="small" onclick={showAll}>{$t('show_all_people')}</Button>
    </div>
  {:else}
    <div class="flex flex-wrap gap-1 p-2 pb-8 md:px-8">
      <PeopleInfiniteScroll {people} hasNextPage={canLoadMore} {loadNextPage}>
        {#snippet children({ person })}
          {const hidden = $derived(overrides.get(person.id) ?? person.isHidden)}
          <button
            type="button"
            class="group relative size-full"
            disabled={saving}
            onclick={() => handleTogglePerson(person, hidden)}
            aria-pressed={hidden}
            aria-label={person.name ? $t('hide_named_person', { values: { name: person.name } }) : $t('hide_person')}
          >
            <ImageThumbnail
              {hidden}
              shadow
              url={getPeopleThumbnailUrl(person)}
              altText={person.name}
              widthStyle="100%"
              hiddenIconClass="text-white group-hover:text-black transition-colors"
              preload={false}
            />
            {#if person.name}
              <span
                class="text-white-shadow absolute inset-s-0 bottom-2 w-full px-1 text-center font-medium text-white select-text"
              >
                {person.name}
              </span>
            {/if}
          </button>
        {/snippet}
      </PeopleInfiniteScroll>
      {#if people.length === 0 && (canLoadMore || fetching) && !loadFailed}
        <!-- nobody to show yet, and more is on its way: never an empty frame -->
        <div class="flex w-full justify-center p-8">
          <LoadingSpinner />
        </div>
      {/if}
    </div>
  {/if}
</UserPageLayout>
