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
  } from '#lib/utils/settings-search.ts';
  import { Icon } from '@immich/ui';
  import { mdiMagnify } from '@mdi/js';
  import { t } from 'svelte-i18n';

  let query = $state('');
  let open = $state(false);
  let activeIndex = $state(0);

  const id = $props.id();
  const listboxId = `${id}-listbox`;
  const optionId = (index: number) => `${id}-option-${index}`;

  const resultKey = ({ entry }: SettingResult) =>
    `${entry.path.join('/')}:${entry.titleKey}:${entry.nth ?? 0}:${entry.isSection ? 's' : ''}`;
  const configQuery = createPreloadedQuery(getUserConfigQuery);
  const features = $derived({
    oauth: configQuery.data.oauth.enabled,
    passkey: configQuery.data.passkey.enabled,
    apprise: configQuery.data.notifications.apprise.enabled,
  });
  const results = $derived(searchSettings(query, $t, features));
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
    <input
      id="{id}-input"
      bind:value={query}
      type="text"
      autocomplete="off"
      class="w-full rounded-3xl border border-transparent bg-gray-200 py-4 ps-14 pe-14 text-immich-fg/75 transition-all max-md:py-2 dark:bg-immich-dark-gray dark:text-immich-dark-fg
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
    <div class="pointer-events-none absolute inset-y-0 inset-s-0 flex items-center ps-5 text-immich-fg/75">
      <Icon icon={mdiMagnify} size="24" aria-hidden />
    </div>

    <ul
      id={listboxId}
      role="listbox"
      aria-label={$t('search_settings')}
      class="absolute z-10 w-full overflow-hidden rounded-b-3xl border-t bg-white py-1 shadow-[0_8px_20px_rgba(0,0,0,0.12)] dark:bg-immich-dark-gray"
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
