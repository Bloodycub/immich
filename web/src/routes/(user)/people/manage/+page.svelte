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

  // The eye menu is a view filter that is only remembered in this browser; it never changes anything on the server.
  // What gets saved is the visibility of the people the user clicks on, when they press Done.
  const hideUnnamed = $derived(peopleViewFilter.hideUnnamed);
  const filtering = $derived(peopleViewFilter.active);
  // When only unnamed people are hidden, the server returns named people first in both the visible and the hidden list,
  // so each list only has to be loaded up to where its named people end.
  const partitioned = $derived(hideUnnamed && !peopleViewFilter.hideNamed);
  // When both named and unnamed people are hidden nobody can be shown, so nothing is requested.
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
  // The server sorts by hidden state, then favourites first, then named before unnamed. So once a loaded person has no
  // name and is not a favourite, every named person of that list is already loaded. Names are checked as the server
  // does it, without trimming spaces.
  const namedAreLoaded = (loaded: PersonResponseDto[]) => loaded.some((person) => !person.name && !person.isFavorite);

  const allPeople = $derived(pagePeople(allQuery.data?.pages));
  const visiblePeople = $derived(pagePeople(visibleQuery.data?.pages));
  const hiddenPeople = $derived(pagePeople(hiddenQuery.data?.pages));
  // The next page comes from the visible list first, then from the hidden list, each only up to where its named people
  // end.
  const canLoadVisible = $derived(partitioned && !!visibleQuery.hasNextPage && !namedAreLoaded(visiblePeople));
  const canLoadHidden = $derived(partitioned && !!hiddenQuery.hasNextPage && !namedAreLoaded(hiddenPeople));
  // The people of the lists the filter needs. Until they have answered, the people that are already loaded are shown,
  // so changing the filter never shows an empty grid while a request is running. The view filter is applied afterwards.
  const partitionedPeople = $derived.by(() => {
    if (!visibleQuery.data) {
      // The visible list has not answered yet, so keep showing the all-people list (visible people first, then hidden).
      return allPeople;
    }
    // Hidden people must come after the last visible one. While the visible list is still growing, adding them now
    // would put them in the middle of its pages. So the visible people that the all-people list already holds follow
    // the loaded ones instead, which keeps the grid from shrinking when the first page arrives. Both lists use the
    // server's order, and people that appear twice are removed by id below.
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
  // Pages can overlap when the list changes between requests, and the grid needs a unique id as the key of each card.
  const loadedPeople = $derived(uniquePeople(sourcePeople));
  const people = $derived(filtering ? loadedPeople.filter((person) => peopleViewFilter.matches(person)) : loadedPeople);

  const nextQuery = $derived(partitioned ? (canLoadVisible ? visibleQuery : hiddenQuery) : allQuery);
  // Nothing more is loaded when everything is hidden, even if a disabled query still holds old data.
  const canLoadMore = $derived(
    !everythingHidden && (partitioned ? canLoadVisible || canLoadHidden : !!allQuery.hasNextPage),
  );
  // A list that has not answered yet counts as loading, so the empty state does not flash before the first response.
  const fetching = $derived(
    !everythingHidden &&
      (partitioned
        ? visibleQuery.isFetching || hiddenQuery.isFetching || visibleQuery.isPending
        : allQuery.isFetching || allQuery.isPending),
  );
  const loadFailed = $derived(
    !everythingHidden && (partitioned ? visibleQuery.isError || hiddenQuery.isError : allQuery.isError),
  );
  // The last loaded page has nobody that the filter lets through, so no card at the end of the grid would ask for more.
  const lastPageShowsNobody = $derived(
    (nextQuery.data?.pages.at(-1)?.people ?? []).every((person) => !peopleViewFilter.matches(person)),
  );
  // The visible list is shown together with the people of the all-people list. If every person of a new visible page is
  // already on the grid, no card is added. The last card stays the same, so the scroll observer sees no change and
  // would never ask for more.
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
    // While the filter hides everything on the loaded pages, load the next page without waiting for a scroll. Never do
    // this after a failure, so a failed request does not trigger itself again; the error stays until a scroll succeeds.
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
  // Replaced as a whole on every change, because writing single keys to a reactive map would re-run every card whose
  // person is not in the map.
  let overrides = $state.raw(new Map<string, boolean>());
  // The visibility the server has for each clicked person. They may no longer be on the page, for example after the
  // view filter changed. This is a plain Map on purpose, because nothing needs to react to it.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const clickedHidden = new Map<string, boolean>();

  const handleTogglePerson = (person: PersonResponseDto, hidden: boolean) => {
    clickedHidden.set(person.id, person.isHidden);
    const next = new Map(overrides);
    setHiddenOverride(next, person, !hidden);
    overrides = next;
  };

  // Only the clicked people are reset. The view filter stays as it is.
  const handleReset = () => {
    overrides = new Map();
  };

  const loadNextPage = () => {
    if (canLoadMore && !nextQuery.isFetchingNextPage) {
      void nextQuery.fetchNextPage();
    }
  };

  // Retries every list in use that failed, not only the one the next page comes from: if the first page of the visible
  // people failed, the next page would nominally come from the hidden list. A list whose next page failed asks for that
  // page only, because a refetch would download every loaded page again. Lists that are switched off are left alone.
  const handleRetry = () => {
    const inUse = everythingHidden ? [] : partitioned ? [visibleQuery, hiddenQuery] : [allQuery];
    for (const query of inUse) {
      if (!query.isError) {
        continue;
      }
      // Ask again for the part that failed: the page after the loaded ones, or the loaded pages (for example after a
      // save).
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
    // Do not send changes the server already has, whatever made the override outdated.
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

    // The server writes every person in a request, so a large change is sent in batches. This shows progress and keeps
    // what is already saved if a later batch fails.
    const results: BulkIdResponseDto[] = [];
    saveProgress = { saved: 0, total: changes.length };
    try {
      for (let start = 0; start < changes.length; start += peopleManageSettings.saveBatchSize) {
        const batch = changes.slice(start, start + peopleManageSettings.saveBatchSize);
        let batchResults: BulkIdResponseDto[] | undefined;
        let failure: unknown;
        // A batch that gets no answer counts as failed, so a save can never run forever. The request is aborted, and
        // the wait for it is stopped as well, in case nothing along the way reacts to the abort.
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

        // Keep the overrides until the end, because the grid still shows the old visibility for people already saved.
        results.push(...batchResults);
        saveProgress = { saved: start + batch.length, total: changes.length };
      }

      const allSaved = results.every(({ success }) => success);
      // People the server refused stay pending so that Done can retry them, so the page stays until everyone is saved.
      commitSaved(results, changes, !allSaved);
      showVisibilityToasts(results);
      // Do not navigate if the user has already left this page while the save was running.
      if (allSaved && !destroyed) {
        void goto(Route.people());
      }
    } catch (error) {
      // Report any unexpected error. The finally block below resets the loading state of the button.
      console.error('[people/manage] save failed', error);
      handleError(error, $t('errors.unable_to_change_visibility', { values: { count: changes.length } }));
    } finally {
      saveProgress = undefined;
    }
  };

  // The cached people still hold the old visibility. Update the saved ones, so they do not flip back when their
  // overrides are removed.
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
    // The order of the people on the server has changed. When leaving the page, the next visit refetches. When staying,
    // the grid refetches now, and if that refetch fails the committed people stay as they are.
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

  // The menu items only show the active filter with an icon and cannot show a checked state, so the button that opens
  // the menu names the active filter instead.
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
        <!-- Nobody to show yet, but more is on its way, so never show an empty frame. -->
        <div class="flex w-full justify-center p-8">
          <LoadingSpinner />
        </div>
      {/if}
    </div>
  {/if}
</UserPageLayout>
