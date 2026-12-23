<script lang="ts">
  import ImageThumbnail from '#lib/components/assets/thumbnail/ImageThumbnail.svelte';
  import { canMerge } from '#lib/components/faces-page/people-bulk-delete.ts';
  import SearchBar from '#lib/elements/SearchBar.svelte';
  import { createQuery } from '#lib/queries/client.ts';
  import { getAllPeopleQuery } from '#lib/queries/person.query.ts';
  import { searchPersonQuery } from '#lib/queries/search.query.ts';
  import { getPeopleThumbnailUrl } from '#lib/utils.ts';
  import { isNamed } from '#lib/utils/person.ts';
  import { type PersonResponseDto } from '@immich/sdk';
  import { ListButton, Modal, ModalBody, Text } from '@immich/ui';
  import { t } from 'svelte-i18n';

  type Props = {
    /** The people ticked on the page. Any of them can be chosen as the target, and the others are merged into it. */
    selected: PersonResponseDto[];
    onClose: (target?: PersonResponseDto) => void;
  };

  let { selected: selectedPeople, onClose }: Props = $props();

  let searchName = $state('');
  let debouncedName = $state('');

  $effect(() => {
    const value = searchName.trim();
    const timer = setTimeout(() => (debouncedName = value), 250);
    return () => clearTimeout(timer);
  });

  // The server lists named people first. A typed name is searched on the server, so people beyond the first page are
  // found too.
  const allQuery = createQuery(() => ({
    ...getAllPeopleQuery({ withHidden: false, size: 100 }),
    enabled: !debouncedName,
  }));
  const foundQuery = createQuery(() => ({
    ...searchPersonQuery({ name: debouncedName, withHidden: false }),
    enabled: !!debouncedName,
  }));

  const selected = $derived(new Set(selectedPeople.map(({ id }) => id)));
  // People shared with the user are not offered as a target, because the server would merge into another person
  // instead. The ticked people are listed first, because the first page only holds named people and ticked unnamed ones
  // would be missing.
  const people = $derived.by(() => {
    if (debouncedName) {
      return (foundQuery.data ?? []).filter((person) => canMerge(person));
    }
    const others = (allQuery.data?.people ?? []).filter((person) => !selected.has(person.id));
    return [...selectedPeople, ...others].filter((person) => canMerge(person));
  });
  const isLoading = $derived(debouncedName ? foundQuery.isPending : allQuery.isPending);
  const namedPeople = $derived(people.filter((person) => isNamed(person)));
  const unnamedPeople = $derived(people.filter((person) => !isNamed(person)));
</script>

<Modal title={$t('merge_people')} {onClose} size="medium">
  <ModalBody class="flex min-h-0 flex-col">
    <div class="flex min-h-0 grow flex-col gap-4">
      <SearchBar bind:name={searchName} placeholder={$t('search_people')} showLoadingSpinner={false} />

      <div class="flex min-h-0 grow immich-scrollbar flex-col gap-2 overflow-y-auto sm:max-h-120">
        {#each namedPeople as person (person.id)}
          <ListButton onclick={() => onClose(person)}>
            <ImageThumbnail circle url={getPeopleThumbnailUrl(person)} altText={person.name} widthStyle="4rem" />
            <Text fontWeight="medium" class="grow truncate text-start">{person.name}</Text>
            {#if selected.has(person.id)}
              <Text size="small" color="muted">{$t('selected')}</Text>
            {/if}
          </ListButton>
        {/each}

        {#if unnamedPeople.length > 0}
          <div class="flex flex-wrap gap-2 p-1">
            {#each unnamedPeople as person (person.id)}
              <button
                type="button"
                aria-label={$t('select')}
                aria-pressed={selected.has(person.id)}
                onclick={() => onClose(person)}
                class="rounded-full p-1 transition-all hover:bg-subtle {selected.has(person.id)
                  ? 'ring-2 ring-primary'
                  : ''}"
              >
                <ImageThumbnail circle url={getPeopleThumbnailUrl(person)} altText={person.name} widthStyle="4rem" />
              </button>
            {/each}
          </div>
        {/if}

        {#if !isLoading && people.length === 0}
          <Text size="small" color="muted" class="p-2">{$t('no_people_found')}</Text>
        {/if}
      </div>
    </div>
  </ModalBody>
</Modal>
