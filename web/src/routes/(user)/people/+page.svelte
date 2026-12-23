<script lang="ts">
  import { scrollMemory } from '#lib/actions/scroll-memory.svelte.ts';
  import FacePreviewToggle from '#lib/components/faces-page/FacePreviewToggle.svelte';
  import PeopleSelectBar from '#lib/components/faces-page/PeopleSelectBar.svelte';
  import PersonPhotoPreview from '#lib/components/faces-page/PersonPhotoPreview.svelte';
  import { canMerge, removeCachedPeople, summarizeMerge } from '#lib/components/faces-page/people-bulk-delete.ts';
  import { PeopleSelection } from '#lib/components/faces-page/people-selection.svelte.ts';
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import { QueryParameter, SessionStorageKey } from '#lib/constants.ts';
  import SearchBar from '#lib/elements/SearchBar.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { peopleViewFilter } from '#lib/managers/people-view-filter.svelte.ts';
  import PeopleBulkDeleteModal from '#lib/modals/PeopleBulkDeleteModal.svelte';
  import PeopleFilterModal from '#lib/modals/PeopleFilterModal.svelte';
  import PeopleMergeTargetModal from '#lib/modals/PeopleMergeTargetModal.svelte';
  import PersonMergeSuggestionModal from '#lib/modals/PersonMergeSuggestionModal.svelte';
  import { createInfiniteQuery, createQuery, executeMutation, queryClient } from '#lib/queries/client.ts';
  import { getClusterGroupUsersQuery } from '#lib/queries/cluster-group.query.ts';
  import { getAllPeoplePagesQuery, mergePeopleMutation, updatePersonMutation } from '#lib/queries/person.query.ts';
  import { searchPersonQuery } from '#lib/queries/search.query.ts';
  import { Route } from '#lib/route.ts';
  import { getPeopleUserActions } from '#lib/services/person-user.service.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { Draft } from '#lib/utils/draft.svelte.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import { uniquePeople, withUpdateStrategy } from '#lib/utils/person.ts';
  import { normalizeSearchString } from '#lib/utils/string-utils.ts';
  import { getAllPeople, type PersonResponseDto } from '@immich/sdk';
  import {
    ActionButton,
    Button,
    Icon,
    IconButton,
    LoadingSpinner,
    modalManager,
    shortcut,
    toastManager,
  } from '@immich/ui';
  import { mdiAccountOff, mdiCheckboxMarkedCircleOutline, mdiEyeOutline, mdiTune } from '@mdi/js';
  import { type MutationMeta } from '@tanstack/svelte-query';
  import { untrack } from 'svelte';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { PageData } from './$types';
  import PeopleCard from './PeopleCard.svelte';
  import PeopleInfiniteScroll from './PeopleInfiniteScroll.svelte';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  // What the server last reported for each person. Hiding a person or clearing a name edits the cache in place, which
  // does not change the server's sort order, so the "no more named people" check below reads this and not the cache.
  // A plain Map on purpose: it is filled while deriving state, and nothing reacts to it directly.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const served = new Map<string, Pick<PersonResponseDto, 'isHidden' | 'isFavorite' | 'name'>>();
  // Replaced with a new object whenever the server data above changes, so that values derived from learned() update.
  // A plain Map cannot be reacted to. remember() also runs while deriving, where state must not be written, so the
  // entry it adds there (the person as the cache holds them now) does not replace this.
  let servedVersion = $state.raw({});
  const remember = ({ id, isHidden, isFavorite, name }: PersonResponseDto) => {
    const state = { isHidden, isFavorite, name };
    served.set(id, state);
    return state;
  };
  // Returns what the server last reported for a person. Reading it makes the caller depend on servedVersion.
  const learned = (person: PersonResponseDto) => {
    void servedVersion;
    return served.get(person.id) ?? remember(person);
  };
  const query = createInfiniteQuery(() => {
    const params = { withHidden: true, ...data.filter };
    return {
      ...getAllPeoplePagesQuery(params),
      queryFn: async ({ pageParam, signal }: { pageParam: number | undefined; signal: AbortSignal }) => {
        const page = await getAllPeople({ ...params, page: pageParam }, { signal });
        for (const person of page.people) {
          remember(person);
        }
        servedVersion = {};
        return page;
      },
    };
  });
  // When load() refreshes the first page (after a filter or search change), it fetches it without calling remember().
  // Learn that page again here, so a person edited in place in the meantime is not mistaken for what the server
  // reported.
  $effect.pre(() => {
    void data.filter;
    served.clear();
    for (const person of untrack(() => query.data?.pages[0]?.people) ?? []) {
      remember(person);
    }
    servedVersion = {};
  });
  // Pages can overlap when the list shifts between requests, and the grid is keyed by id, so drop duplicates.
  const people = $derived(uniquePeople(query.data?.pages.flatMap((page) => page.people) ?? []));
  const firstPage = $derived(query.data?.pages[0]);

  let searchName = $state(data.filter.name ?? '');
  let personMerge1 = $state<PersonResponseDto>();
  let personMerge2 = $state<PersonResponseDto>();
  let potentialMergePeople: PersonResponseDto[] = $state([]);
  let editingPerson: PersonResponseDto | null = $state(null);
  const newName = new Draft(() => people.find(({ id }) => id === editingPerson?.id)?.name ?? '');
  let innerHeight = $state(0);

  const clusterGroupUsersQuery = createQuery(() => getClusterGroupUsersQuery(authManager.user.clusterGroupId));
  const clusterGroupUsers = $derived(
    (clusterGroupUsersQuery.data ?? []).filter(({ id }) => id !== authManager.user.id),
  );

  const loadInitialScroll = async () => {
    const savedPageCount = Number(sessionStorage.getItem(SessionStorageKey.INFINITE_SCROLL_PAGE));
    sessionStorage.removeItem(SessionStorageKey.INFINITE_SCROLL_PAGE);

    let { data, hasNextPage } = query;
    while (hasNextPage && (data?.pages.length ?? 0) < savedPageCount) {
      ({ data, hasNextPage } = await query.fetchNextPage());
    }
  };

  const handleSearchByName = async () => {
    const url = new URL(page.url.href);
    const getSearchedPeople = url.searchParams.get(QueryParameter.SEARCHED_PEOPLE);
    if (getSearchedPeople !== searchName) {
      if (searchName) {
        url.searchParams.set(QueryParameter.SEARCHED_PEOPLE, searchName);
      } else {
        url.searchParams.delete(QueryParameter.SEARCHED_PEOPLE);
      }
      await goto(url, { reset: false, replace: true, refreshAll: true });
    }
  };

  // Runs inside withModal so that pressing Escape to close the dialog does not also end select mode.
  const handleMerge = async () => {
    if (!editingPerson || !personMerge1 || !personMerge2) {
      return;
    }

    const [mergeFrom, mergeInto, potential] = [personMerge1, personMerge2, potentialMergePeople];
    const response = await withModal(() =>
      modalManager.show(PersonMergeSuggestionModal, {
        personToMerge: mergeFrom,
        personToBeMergedInto: mergeInto,
        potentialMergePeople: potential,
      }),
    );

    if (!response) {
      await updateName(personMerge1.id, newName.value);
      return;
    }

    const [, personToBeMergedInto] = response;
    if (personToBeMergedInto.name !== newName.value && editingPerson.id === personToBeMergedInto.id) {
      await updateName(personToBeMergedInto.id, newName.value, { success: { toast: 'change_name_successfully' } });
    }
  };

  const handleMergePeople = async (detail: PersonResponseDto) => {
    await goto(Route.viewPerson(detail, { previousRoute: Route.people(), action: 'merge' }));
  };

  // This view filter is kept in this browser only and is never sent to the server.
  const hideUnnamed = $derived(peopleViewFilter.hideUnnamed);
  const filtering = $derived(peopleViewFilter.active);
  const hasFilter = $derived(Object.values(data.filter).some((value) => value !== undefined) || filtering);

  const handleFilter = async () => {
    const filter = await withModal(() => modalManager.show(PeopleFilterModal, { filter: data.filter }));
    if (!filter) {
      return;
    }

    const url = new URL(page.url.href);
    for (const [key, value] of [
      [QueryParameter.SHARED_BY_ID, filter.sharedById],
      [QueryParameter.SHARED_WITH_ID, filter.sharedWithId],
      [QueryParameter.IS_FAVORITE, filter.isFavorite],
      [QueryParameter.IS_HIDDEN, filter.isHidden],
    ] as const) {
      if (value === undefined) {
        url.searchParams.delete(key);
      } else {
        url.searchParams.set(key, String(value));
      }
    }

    await goto(url, { reset: false });
  };

  const { ManageAccess } = $derived(
    getPeopleUserActions($t, clusterGroupUsers, query.hasNextPage ? undefined : people),
  );

  // hidden people are only shown when explicitly filtering for them
  let visiblePeople = $derived(data.filter.isHidden ? people : people.filter((people) => !people.isHidden));
  let countVisiblePeople = $derived((firstPage?.total ?? 0) - (data.filter.isHidden ? 0 : (firstPage?.hidden ?? 0)));

  const isShown = (person: PersonResponseDto) =>
    (data.filter.isHidden || !person.isHidden) && peopleViewFilter.matches(person);
  const shownPeople = $derived(
    filtering ? visiblePeople.filter((person) => peopleViewFilter.matches(person)) : visiblePeople,
  );
  // The server sorts by isHidden (ascending), then isFavorite (descending), then by whether the name is empty (named
  // first). Within one favorite group, unnamed people come last. An unnamed favorite does not end the run, because
  // named non-favorites follow it, unless only favorites are listed. The server compares the raw name, so a
  // whitespace-only name still sorts among the named people: test `!name` here, not `isNamed`.
  const endsNamedRun = (person: Pick<PersonResponseDto, 'isFavorite' | 'name'>) =>
    !person.name && (!person.isFavorite || data.filter.isFavorite === true);
  // Hidden people sort after all visible ones. When hidden people are not listed, loading one proves that every visible
  // person is loaded. When they are listed, only the end of the named hidden people counts.
  const noMoreNamedPeople = $derived(
    people.some((current) => {
      const person = learned(current);
      return data.filter.isHidden ? person.isHidden && endsNamedRun(person) : person.isHidden || endsNamedRun(person);
    }),
  );
  // Hidden people sort after every visible one. Once one is loaded while hidden people are not listed, everything after
  // it is hidden too, so loading more is pointless whatever the view filter is.
  const hiddenLoaded = $derived(!data.filter.isHidden && people.some((current) => learned(current).isHidden));
  // When unnamed people are hidden, the people after the named run are not worth loading. When the view filter hides
  // everyone, nothing is worth loading.
  const canLoadMore = $derived(
    !!query.hasNextPage &&
      !searchName &&
      !peopleViewFilter.everything &&
      !hiddenLoaded &&
      !(hideUnnamed && noMoreNamedPeople),
  );
  const countShownPeople = $derived(filtering ? (canLoadMore ? undefined : shownPeople.length) : countVisiblePeople);
  // A page without a shown person adds no card, so no card at the end of the grid would ask for the next page.
  // The effect below loads it instead.
  const lastPageShowsNobody = $derived((query.data?.pages.at(-1)?.people ?? []).every((person) => !isShown(person)));

  $effect(() => {
    // A failed request must not trigger itself again. Retries are off, so the error stays until a scroll succeeds.
    if (filtering && canLoadMore && lastPageShowsNobody && !query.isFetching && !query.isError) {
      void query.fetchNextPage();
    }
  });

  // Select mode: tick several people, then merge or delete them together.
  const selection = new PeopleSelection();
  // Escape closes a modal and also reaches the select bar. This flag stays set until the key press is over, so the bar
  // ignores that Escape.
  let modalOpen = false;
  const withModal = async <T,>(run: () => Promise<T>) => {
    modalOpen = true;
    try {
      return await run();
    } finally {
      setTimeout(() => (modalOpen = false), 0);
    }
  };
  // Only people that are shown count as ticked: a person who left the list (after a filter or a new search) does not.
  const shownIds = $derived(shownPeople.map(({ id }) => id));
  const selectedPeople = $derived(shownPeople.filter(({ id }) => selection.has(id)));
  const deleteBlockedReason = $derived(
    selectedPeople.some(({ sharedBy }) => sharedBy?.length > 0) ? $t('people_delete_blocked_shared') : undefined,
  );

  const handleCancelSelect = () => {
    if (!modalOpen) {
      selection.stop();
    }
  };

  const handleSelectKeydown = (event: KeyboardEvent) => {
    // When people are ticked, the select bar handles Escape itself.
    if (event.key === 'Escape' && selection.active && selectedPeople.length === 0) {
      handleCancelSelect();
    }
  };

  const handleBulkMerge = () =>
    withModal(async () => {
      const people = selectedPeople;
      const target = await modalManager.show(PeopleMergeTargetModal, { selected: people });
      if (!target) {
        return;
      }
      if (!canMerge(target)) {
        toastManager.danger($t('people_merge_target_refused'));
        return;
      }
      const others = people.filter(({ id }) => id !== target.id);
      const sources = others.filter((person) => canMerge(person)).map(({ id }) => id);
      // People shared with the user cannot be merged. They are left out, stay selected and are reported.
      const skipped = others.length - sources.length;
      if (sources.length === 0) {
        // Report the skipped people. If none were skipped, the only ticked person is the target, so nothing is left to
        // merge.
        toastManager.danger(
          skipped > 0
            ? $t('people_merge_failed_count', { values: { count: skipped } })
            : $t('people_merge_nothing_to_merge'),
        );
        return;
      }

      await executeMutation(
        () => mergePeopleMutation({ error: { toast: 'cannot_merge_people' } }),
        [{ mergePersonDto: { ids: [target.id, ...sources] } }],
        {
          confirm: { prompt: $t('merge_people_prompt') },
          onSuccess: (results) => {
            // The answer lists the target as a success too, so only the sources are counted. Refused sources stay
            // selected.
            const { targetMerged, mergedIds, failedIds } = summarizeMerge(results, target.id);
            if (!targetMerged) {
              // The server refused the target and merged into another person (or into none), so there is no success to
              // report.
              toastManager.danger($t('people_merge_target_refused'));
              return;
            }
            if (mergedIds.length > 0) {
              toastManager.primary($t('merged_people_count', { values: { count: mergedIds.length } }));
            }
            const failed = failedIds.length + skipped;
            if (failed === 0) {
              selection.stop();
              return;
            }
            selection.remove([target.id, ...mergedIds]);
            toastManager.danger($t('people_merge_failed_count', { values: { count: failed } }));
          },
        },
      );
    });

  const handleBulkDelete = () =>
    withModal(async () => {
      const people = selectedPeople;
      const result = await modalManager.show(PeopleBulkDeleteModal, { people, ownerId: authManager.user.id });
      if (!result) {
        return;
      }

      const deleted = new Set(result.deletedIds);
      const removed = people.filter(({ id }) => deleted.has(id));
      removeCachedPeople(removed);
      selection.remove(removed.map(({ id }) => id));
      if (removed.length === people.length) {
        selection.stop();
        toastManager.primary(
          $t('people_deleted_count', { values: { people: removed.length, trashed: result.trashed } }),
        );
      }
    });

  const onNameChangeInputFocus = (person: PersonResponseDto) => {
    editingPerson = person;
    newName.reset();
  };

  const onNameChangeSubmit = async (name: string, targetPerson: PersonResponseDto) => {
    try {
      if (name === targetPerson.name) {
        return;
      }

      if (name === '') {
        await updateName(targetPerson.id, null);
        return;
      }

      const personWithSimilarName = await findPeopleWithSimilarName(name, targetPerson.id);
      if (personWithSimilarName) {
        personMerge1 = targetPerson;
        personMerge2 = personWithSimilarName;
        potentialMergePeople = people
          .filter(
            (person: PersonResponseDto) =>
              normalizeSearchString(personMerge2?.name ?? '') === normalizeSearchString(person.name) &&
              person.id !== personMerge2?.id &&
              person.id !== personMerge1?.id &&
              !person.isHidden,
          )
          .slice(0, 3);
        await handleMerge();
        return;
      }
      await updateName(targetPerson.id, name);
    } catch (error) {
      handleError(error, $t('errors.unable_to_save_name'));
    }
  };

  const onNameChangeInputUpdate = (event: Event) => {
    if (event.target) {
      newName.value = (event.target as HTMLInputElement).value;
    }
  };

  const updateName = async (id: string, name: string | null, meta?: MutationMeta) => {
    await executeMutation(() => updatePersonMutation(meta), [{ id, personUpdateDto: withUpdateStrategy({ name }) }], {
      onSuccess: () => newName.reset(),
    });
  };

  const findPeopleWithSimilarName = async (name: string, personId: string) => {
    const searchResult = await queryClient.query(searchPersonQuery({ name, withHidden: true }));
    const normalizedName = normalizeSearchString(name);
    return searchResult.find(
      (person) => normalizeSearchString(person.name) === normalizedName && person.id !== personId && person.name,
    );
  };
</script>

<svelte:window bind:innerHeight onkeydown={handleSelectKeydown} />

<UserPageLayout
  title={$t('people')}
  description={countShownPeople === undefined || (countShownPeople === 0 && !searchName)
    ? undefined
    : `(${countShownPeople.toLocaleString($locale)})`}
  {@attach scrollMemory({
    routeStartsWith: Route.people(),
    beforeSave: () => {
      sessionStorage.setItem(SessionStorageKey.INFINITE_SCROLL_PAGE, String(query.data?.pages.length ?? 1));
    },
    beforeClear: () => {
      sessionStorage.removeItem(SessionStorageKey.INFINITE_SCROLL_PAGE);
    },
    beforeScroll: loadInitialScroll,
  })}
>
  {#snippet buttons()}
    <div class="flex items-center justify-center gap-2">
      <div class="hidden sm:block">
        <div class="h-10 w-40 lg:w-80">
          <SearchBar
            bind:name={searchName}
            placeholder={$t('search_people')}
            onSearch={() => handleSearchByName()}
            showLoadingSpinner={false}
            onReset={() => handleSearchByName()}
          />
        </div>
      </div>
      <FacePreviewToggle />
      <Button
        leadingIcon={mdiCheckboxMarkedCircleOutline}
        size="small"
        variant={selection.active ? 'filled' : 'ghost'}
        color="secondary"
        aria-pressed={selection.active}
        onclick={() => (selection.active ? selection.stop() : selection.start())}
      >
        {$t('select')}
      </Button>
      <Button leadingIcon={mdiEyeOutline} href={Route.managePeople()} size="small" variant="ghost" color="secondary">
        {$t('show_and_hide_people')}
      </Button>
      <ActionButton action={ManageAccess} />
      <IconButton
        shape="round"
        color="secondary"
        variant="ghost"
        indicator={hasFilter ? 'primary' : undefined}
        icon={mdiTune}
        aria-label={$t('filters')}
        onclick={handleFilter}
      />
    </div>
  {/snippet}

  {#if filtering ? shownPeople.length > 0 || canLoadMore : countVisiblePeople > 0}
    <PeopleInfiniteScroll people={shownPeople} hasNextPage={canLoadMore} loadNextPage={() => query.fetchNextPage()}>
      {#snippet children({ person })}
        <div
          class="rounded-xl border-2 border-transparent p-2 transition-all hover:border-immich-primary/50 hover:bg-gray-200 hover:shadow-sm hover:dark:border-immich-dark-primary/25 dark:hover:bg-immich-dark-primary/20 {selection.active
            ? 'select-none'
            : ''}"
        >
          <PeopleCard
            {person}
            onMergePeople={() => handleMergePeople(person)}
            selectMode={selection.active}
            selected={selection.has(person.id)}
            onSelect={(event) => selection.click(person.id, shownIds, event)}
          />

          <input
            type="text"
            class="mt-2 w-full rounded-2xl border-gray-100 bg-white py-2 text-center text-sm text-primary placeholder-gray-400 dark:border-gray-900 dark:bg-immich-dark-gray"
            value={person.id === editingPerson?.id ? newName.value : person.name}
            placeholder={$t('add_a_name')}
            {@attach shortcut({ shortcut: { key: 'Enter' }, onShortcut: (e) => e.currentTarget.blur() })}
            onfocusin={() => onNameChangeInputFocus(person)}
            onfocusout={() => onNameChangeSubmit(newName.value, person)}
            oninput={(event) => onNameChangeInputUpdate(event)}
          />
        </div>
      {/snippet}
    </PeopleInfiniteScroll>
    {#if shownPeople.length === 0 && canLoadMore && !query.isError}
      <!-- Nobody to show yet but more people are loading: show a spinner instead of an empty frame. -->
      <div class="flex w-full justify-center p-8">
        <LoadingSpinner />
      </div>
    {/if}
  {:else if filtering && !searchName && countVisiblePeople > 0}
    <div class="flex min-h-[calc(66vh-11rem)] w-full place-content-center items-center dark:text-white">
      <div class="flex flex-col content-center items-center gap-4 text-center">
        <Icon icon={mdiAccountOff} size="3.5em" />
        <p class="line-clamp-2 max-w-lg overflow-hidden text-3xl font-medium">{$t('people_all_filtered_out')}</p>
        <Button
          size="small"
          variant="outline"
          color="secondary"
          shape="round"
          onclick={() => peopleViewFilter.set({ hideUnnamed: false, hideNamed: false })}
        >
          {$t('show_all_people')}
        </Button>
      </div>
    </div>
  {:else}
    <div class="flex min-h-[calc(66vh-11rem)] w-full place-content-center items-center dark:text-white">
      <div class="flex flex-col content-center items-center text-center">
        <Icon icon={mdiAccountOff} size="3.5em" />
        <p class="mt-5 line-clamp-2 max-w-lg overflow-hidden text-3xl font-medium">
          {$t(searchName ? 'search_no_people_named' : 'search_no_people', { values: { name: searchName } })}
        </p>
      </div>
    </div>
  {/if}
  {#if filtering && query.isError && canLoadMore}
    <div class="flex flex-col items-center gap-3 py-8 text-center dark:text-white" role="alert">
      <p>{$t('errors.failed_to_load_people')}</p>
      <Button
        size="small"
        variant="outline"
        color="secondary"
        shape="round"
        disabled={query.isFetching}
        onclick={() => query.fetchNextPage()}
      >
        {$t('retry')}
      </Button>
    </div>
  {/if}
</UserPageLayout>

<PersonPhotoPreview />

<header>
  {#if selection.active && selectedPeople.length > 0}
    <PeopleSelectBar
      count={selectedPeople.length}
      {deleteBlockedReason}
      onMerge={handleBulkMerge}
      onDelete={handleBulkDelete}
      onCancel={handleCancelSelect}
    />
  {/if}
</header>
