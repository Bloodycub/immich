<script lang="ts">
  import { focusOutside } from '#lib/actions/focus-outside.ts';
  import { accordionManager } from '#lib/managers/accordion-manager.svelte.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import {
    findSettingElement,
    revealElement,
    searchSettings,
    waitFor,
    type SettingResult,
    type Translate,
  } from '#lib/utils/settings-search.ts';
  import { Icon, IconButton } from '@immich/ui';
  import { mdiClose, mdiMagnify } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    /** Returns the settings that match the query. Without it, the user settings are searched. */
    search?: (query: string, translate: Translate) => SettingResult[];
    /** `navbar` looks like the photo search in the top bar, `page` like a search box inside a page. */
    variant?: 'navbar' | 'page';
  };

  const { search, variant = 'navbar' }: Props = $props();
  const isPage = $derived(variant === 'page');

  let input = $state<HTMLInputElement>();
  let query = $state('');
  let open = $state(false);
  let activeIndex = $state(0);

  const id = $props.id();
  const listboxId = `${id}-listbox`;
  const optionId = (index: number) => `${id}-option-${index}`;

  const resultKey = ({ entry }: SettingResult) =>
    [...entry.path, entry.titleKey, JSON.stringify(entry.titleValueKeys), entry.nth ?? 0, entry.isSection].join(':');
  // Only the user settings depend on server features. Their config is preloaded on the user settings page only, so it
  // is not read when another registry is searched.
  const configQuery = search ? undefined : createPreloadedQuery(getUserConfigQuery);
  const features = $derived(
    configQuery && {
      oauth: configQuery.data.oauth.enabled,
      passkey: configQuery.data.passkey.enabled,
      apprise: configQuery.data.notifications.apprise.enabled,
    },
  );
  const results = $derived(search ? search(query, $t) : searchSettings(query, $t, features));
  const expanded = $derived(open && query.trim() !== '');
  const activeId = $derived(expanded && results.length > 0 ? optionId(activeIndex) : undefined);

  const close = () => {
    open = false;
    activeIndex = 0;
  };

  const clear = () => {
    query = '';
    close();
  };

  const pick = async (result: SettingResult) => {
    const { entry } = result;
    clear();
    accordionManager.openMany(entry.path);
    const element = await waitFor(() => findSettingElement(document.body, entry, $t), 1000);
    const target = element ?? findSettingElement(document.body, entry, $t, { fallbackToSection: true });
    if (target) {
      await revealElement(target);
    }
  };

  const onInput = () => {
    open = true;
    activeIndex = 0;
  };

  const onKeydown = (event: KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (!expanded) {
          open = true;
          return;
        }
        if (results.length > 0) {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          activeIndex = (activeIndex + step + results.length) % results.length;
          document.querySelector(`#${CSS.escape(optionId(activeIndex))}`)?.scrollIntoView({ block: 'nearest' });
        }
        break;
      }
      case 'Enter': {
        // With an input method (IME, for example for Chinese, Japanese or Korean), the first Enter only confirms
        // the composed characters. It must not also pick a search result, so it is ignored here. The next Enter
        // picks the highlighted result as usual. Some browsers do not set isComposing; there, keyCode 229 is the only
        // sign that the input method is still composing.
        // eslint-disable-next-line unicorn/prefer-keyboard-event-key -- keyCode 229 is needed, see above
        if (event.isComposing || event.keyCode === 229) {
          break;
        }
        event.preventDefault();
        const result = results[activeIndex];
        if (expanded && result) {
          void pick(result);
        }
        break;
      }
      case 'Escape': {
        if (query || open) {
          event.preventDefault();
          event.stopPropagation();
          clear();
        }
        break;
      }
    }
  };
</script>

<div class="relative z-auto w-full" {@attach focusOutside({ onFocusOut: close })} tabindex="-1">
  <div role="search" class="text-sm select-text">
    <label for="{id}-input" class="sr-only">{$t('search_settings')}</label>
    <div class="relative">
      <input
        id="{id}-input"
        bind:this={input}
        bind:value={query}
        type="text"
        autocomplete="off"
        class="w-full border border-transparent bg-gray-200 text-immich-fg/75 transition-all dark:text-immich-dark-fg
          {isPage ? 'rounded-2xl py-3 ps-12 pe-12 dark:bg-gray-800' : ''}
          {isPage ? '' : 'rounded-3xl py-4 ps-14 pe-14 max-md:py-2 dark:bg-immich-dark-gray'}
          {expanded ? 'rounded-b-none! shadow-[0_8px_20px_rgba(0,0,0,0.12)]' : ''}"
        placeholder={$t('search_settings')}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        oninput={onInput}
        onfocus={() => (open = true)}
        onkeydown={onKeydown}
      />
      <div
        class="pointer-events-none absolute inset-y-0 inset-s-0 flex items-center text-immich-fg/75 dark:text-immich-dark-fg/75
          {isPage ? 'ps-3.5' : 'ps-5'}"
      >
        <Icon icon={mdiMagnify} size={isPage ? '20' : '24'} aria-hidden />
      </div>
      {#if isPage && query}
        <div class="absolute inset-y-0 inset-e-2 flex items-center">
          <IconButton
            shape="round"
            color="secondary"
            variant="ghost"
            size="small"
            icon={mdiClose}
            aria-label={$t('clear_value')}
            onclick={() => {
              clear();
              input?.focus();
            }}
          />
        </div>
      {/if}
    </div>

    <ul
      id={listboxId}
      role="listbox"
      aria-label={$t('search_settings')}
      class="absolute z-10 w-full overflow-hidden border-t bg-white py-1 shadow-[0_8px_20px_rgba(0,0,0,0.12)] dark:bg-immich-dark-gray
        {isPage ? 'rounded-b-2xl' : 'rounded-b-3xl'}"
      hidden={!expanded}
    >
      {#if results.length === 0}
        <li
          role="option"
          aria-disabled="true"
          aria-selected="false"
          class="px-5 py-2.5 text-start text-immich-fg/60 dark:text-immich-dark-fg/60"
        >
          {$t('no_results')}
        </li>
      {/if}
      {#each results as result, index (resultKey(result))}
        <!-- Keyboard use is handled by the combobox input, which points at the active option
             (aria-activedescendant). -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id={optionId(index)}
          role="option"
          aria-selected={index === activeIndex}
          class="cursor-pointer px-5 py-2.5 text-start text-immich-fg dark:text-immich-dark-fg
            {index === activeIndex ? 'bg-subtle' : ''}"
          onmousedown={(event) => event.preventDefault()}
          onclick={() => pick(result)}
          onmousemove={() => (activeIndex = index)}
        >
          {#if result.sectionLabel}
            <span class="text-immich-fg/60 dark:text-immich-dark-fg/60">{result.sectionLabel} › </span>
          {/if}
          <span class="font-medium">{result.title}</span>
        </li>
      {/each}
    </ul>
  </div>
</div>
