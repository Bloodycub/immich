<script lang="ts">
  import { facePreview } from '#lib/actions/face-preview.ts';
  import ImageThumbnail from '#lib/components/assets/thumbnail/ImageThumbnail.svelte';
  import PersonIndicator from '#lib/components/faces-page/PersonIndicator.svelte';
  import { Route } from '#lib/route.ts';
  import { getPersonActions } from '#lib/services/person.service.ts';
  import { getPeopleThumbnailUrl } from '#lib/utils.ts';
  import { isNamed } from '#lib/utils/person.ts';
  import { type PersonResponseDto } from '@immich/sdk';
  import { ContextMenuButton, Icon } from '@immich/ui';
  import { mdiAccountMultipleCheckOutline, mdiCheckCircle, mdiCircleOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    person: PersonResponseDto;
    onMergePeople: () => void;
    /** In select mode a click selects the card instead of opening the person. */
    selectMode?: boolean;
    selected?: boolean;
    onSelect?: (event: MouseEvent) => void;
  };

  let { person, onMergePeople, selectMode = false, selected = false, onSelect }: Props = $props();

  const { Edit, HidePerson, Favorite, Unfavorite, Access } = $derived(getPersonActions($t, person));

  const items = $derived([
    Edit,
    HidePerson,
    {
      icon: mdiAccountMultipleCheckOutline,
      title: $t('merge_people'),
      onAction: onMergePeople,
    },
    Favorite,
    Unfavorite,
    Access,
  ]);
</script>

{#snippet face()}
  <!-- Only unnamed people get a face preview: the popup may show a different photo than the one the thumbnail was cut
       from. -->
  <div
    class="@container relative size-full rounded-xl brightness-95 filter {selected ? 'ring-4 ring-primary' : ''}"
    {@attach isNamed(person) ? undefined : facePreview(person.id, person.updatedAt)}
  >
    <ImageThumbnail
      shadow
      url={getPeopleThumbnailUrl(person)}
      altText={person.name}
      title={person.name}
      widthStyle="100%"
      circle
      preload={false}
    />
    <PersonIndicator {person} />
    {#if selectMode}
      <div class="absolute inset-s-2 top-2 text-primary drop-shadow-md" aria-hidden="true">
        <Icon icon={selected ? mdiCheckCircle : mdiCircleOutline} size="1.75em" class="rounded-full bg-white/70" />
      </div>
    {/if}
  </div>
{/snippet}

<div id="people-card" class="relative" role="group">
  {#if selectMode}
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={person.name || $t('select')}
      class="group block w-full text-start"
      onclick={(event) => onSelect?.(event)}
    >
      {@render face()}
    </button>
  {:else}
    <a href={Route.viewPerson(person, { previousRoute: Route.people() })} draggable="false" class="group">
      {@render face()}

      <div class="absolute inset-e-2 top-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
        <ContextMenuButton
          variant="filled"
          class="icon-white-drop-shadow"
          translations={{ open_menu: $t('show_person_options') }}
          {items}
        />
      </div>
    </a>
  {/if}
</div>
