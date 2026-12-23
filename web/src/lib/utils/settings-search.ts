import type en from '#i18n/en.json';

// Static registry + matching + DOM helpers for the "Search settings" field on /user-settings.
//
// Collapsed accordions are not in the DOM, so every user setting is listed here by i18n key.
// Keep it in sync with `routes/(user)/user-settings/*.svelte` (keys are type-checked against en.json).

export type TranslationKey = Extract<keyof typeof en, string>;

export type Translate = (key: TranslationKey, options?: { values?: Record<string, string | number> }) => string;

/** Config-gated parts of the page: the accordion or row only renders when the server feature is enabled. */
export type SettingFeature = 'oauth' | 'passkey' | 'apprise';
export type SettingFeatures = Record<SettingFeature, boolean>;

type Section = { key: string; titleKey: TranslationKey; subtitleKey: TranslationKey; requires?: SettingFeature };

export type SettingEntry = {
  /** Accordion keys that must be open, outer to inner (the `isOpen` query parameter). */
  path: string[];
  /** Title i18n key of every accordion in `path`, outer to inner. */
  sectionTitleKeys: TranslationKey[];
  titleKey: TranslationKey;
  subtitleKey?: TranslationKey;
  /** ICU values for the title (the passkeys title is a plural). */
  titleValues?: Record<string, string | number>;
  /** When the same title appears several times in one section, which one (0-based). */
  nth?: number;
  /** The entry is the accordion itself. */
  isSection?: boolean;
  /** Highlight the title element itself instead of the whole row (headings, buttons). */
  noClimb?: boolean;
  /** Only rendered when this server feature is enabled; hidden from the results otherwise. */
  requires?: SettingFeature;
};

export type SettingResult = { entry: SettingEntry; title: string; sectionLabel: string; label: string };

type Item = Pick<SettingEntry, 'nth' | 'noClimb' | 'requires'> & { title: TranslationKey; subtitle?: TranslationKey };

const sections: Record<string, Section> = {
  appSettings: { key: 'app-settings', titleKey: 'app_settings', subtitleKey: 'manage_the_app_settings' },
  account: { key: 'account', titleKey: 'account', subtitleKey: 'manage_your_account' },
  usage: { key: 'user-usage-info', titleKey: 'user_usage_stats', subtitleKey: 'user_usage_stats_description' },
  apiKeys: { key: 'api-keys', titleKey: 'api_keys', subtitleKey: 'manage_your_api_keys' },
  devices: { key: 'authorized-devices', titleKey: 'authorized_devices', subtitleKey: 'manage_your_devices' },
  download: { key: 'download-settings', titleKey: 'download_settings', subtitleKey: 'download_settings_description' },
  feature: { key: 'feature', titleKey: 'features', subtitleKey: 'features_setting_description' },
  notifications: {
    key: 'notifications',
    titleKey: 'notifications',
    subtitleKey: 'notifications_setting_description',
  },
  oauth: { key: 'oauth', titleKey: 'oauth', subtitleKey: 'manage_your_oauth_connection', requires: 'oauth' },
  passkeys: { key: 'passkeys', titleKey: 'passkeys', subtitleKey: 'manage_your_passkeys', requires: 'passkey' },
  password: { key: 'password', titleKey: 'password', subtitleKey: 'change_your_password' },
  pin: {
    key: 'user-pin-code-settings',
    titleKey: 'user_pin_code_settings',
    subtitleKey: 'user_pin_code_settings_description',
  },
  purchase: {
    key: 'user-purchase-settings',
    titleKey: 'user_purchase_settings',
    subtitleKey: 'user_purchase_settings_description',
  },
  sharing: { key: 'sharing', titleKey: 'sharing', subtitleKey: 'manage_sharing_with_other_users' },
  // nested in "feature"
  albums: { key: 'albums', titleKey: 'albums', subtitleKey: 'albums_feature_description' },
  folders: { key: 'folders', titleKey: 'folders', subtitleKey: 'folders_feature_description' },
  memories: { key: 'memories', titleKey: 'time_based_memories', subtitleKey: 'photos_from_previous_years' },
  people: { key: 'people', titleKey: 'people', subtitleKey: 'people_feature_description' },
  rating: { key: 'rating', titleKey: 'rating', subtitleKey: 'rating_description' },
  sharedLinks: { key: 'shared-links', titleKey: 'shared_links', subtitleKey: 'shared_links_description' },
  tags: { key: 'tags', titleKey: 'tags', subtitleKey: 'tag_feature_description' },
  cast: { key: 'cast', titleKey: 'cast', subtitleKey: 'cast_description' },
  recentlyAdded: { key: 'recentlyAdded', titleKey: 'recently_added', subtitleKey: 'recently_added_description' },
  // nested in "sharing"
  clusterGroup: { key: 'cluster-group', titleKey: 'people_cluster_group', subtitleKey: 'cluster_group_description' },
  partners: { key: 'partners', titleKey: 'partners', subtitleKey: 'partners_description' },
};

const sectionValues: Record<string, Record<string, string | number>> = { passkeys: { count: 5 } };
const translateSection = (translate: Translate, titleKey: TranslationKey) =>
  translate(titleKey, { values: sectionValues[titleKey] });

const entries: SettingEntry[] = [];

/** Registers the accordion itself plus the given settings; `parents` are the enclosing accordions. */
const add = (section: Section, items: Item[], parents: Section[] = []) => {
  const chain = [...parents, section];
  const base = { path: chain.map(({ key }) => key), sectionTitleKeys: chain.map(({ titleKey }) => titleKey) };
  entries.push({
    ...base,
    titleKey: section.titleKey,
    titleValues: sectionValues[section.titleKey],
    subtitleKey: section.subtitleKey,
    isSection: true,
    requires: section.requires,
  });
  for (const { title, subtitle, nth, noClimb, requires } of items) {
    entries.push({
      ...base,
      titleKey: title,
      subtitleKey: subtitle,
      nth,
      noClimb,
      requires: requires ?? section.requires,
    });
  }
};

const enable = (subtitle?: TranslationKey, nth?: number): Item => ({ title: 'enable', subtitle, nth });
const sidebar: Item = { title: 'sidebar', subtitle: 'sidebar_display_description' };

add(sections.appSettings, [
  { title: 'theme_selection', subtitle: 'theme_selection_description' },
  { title: 'language', subtitle: 'language_setting_description' },
  { title: 'use_browser_locale', subtitle: 'use_browser_locale_description' },
  { title: 'custom_locale', subtitle: 'custom_locale_description' },
  { title: 'display_original_photos', subtitle: 'display_original_photos_setting_description' },
  { title: 'video_hover_setting', subtitle: 'video_hover_setting_description' },
  { title: 'setting_video_viewer_auto_play_title', subtitle: 'setting_video_viewer_auto_play_subtitle' },
  { title: 'loop_videos', subtitle: 'loop_videos_description' },
  { title: 'play_original_video', subtitle: 'play_original_video_setting_description' },
  { title: 'permanent_deletion_warning', subtitle: 'permanent_deletion_warning_setting_description' },
]);

add(sections.account, [{ title: 'user_id' }, { title: 'email' }, { title: 'name' }, { title: 'storage_label' }]);

add(sections.usage, [
  { title: 'photos_and_videos', noClimb: true },
  { title: 'albums', noClimb: true },
  { title: 'uploads', noClimb: true },
  { title: 'assets', noClimb: true },
]);

add(sections.apiKeys, [{ title: 'new_api_key', noClimb: true }]);

add(sections.devices, [
  { title: 'current_device', noClimb: true },
  { title: 'other_devices', noClimb: true },
  { title: 'log_out_all_devices', noClimb: true },
]);

add(sections.download, [
  { title: 'archive_size', subtitle: 'archive_size_description' },
  { title: 'download_include_embedded_motion_videos', subtitle: 'download_include_embedded_motion_videos_description' },
]);

add(sections.feature, []);
add(
  sections.albums,
  [{ title: 'albums_default_sort_order', subtitle: 'albums_default_sort_order_description' }],
  [sections.feature],
);
add(sections.folders, [enable(), sidebar], [sections.feature]);
add(
  sections.memories,
  [enable(), sidebar, { title: 'duration', subtitle: 'time_based_memories_duration' }],
  [sections.feature],
);
add(
  sections.people,
  [
    enable(),
    sidebar,
    { title: 'minFaces', subtitle: 'minFaces_description' },
    { title: 'person_update_strategy', subtitle: 'person_update_strategy_description' },
  ],
  [sections.feature],
);
add(sections.rating, [enable()], [sections.feature]);
add(sections.sharedLinks, [enable(), sidebar], [sections.feature]);
add(sections.tags, [enable(), sidebar], [sections.feature]);
add(sections.cast, [{ title: 'gcast_enabled', subtitle: 'gcast_enabled_description' }], [sections.feature]);
add(sections.recentlyAdded, [sidebar], [sections.feature]);

add(sections.notifications, [
  enable('notification_toggle_setting_description'),
  { title: 'album_added', subtitle: 'album_added_notification_setting_description' },
  { title: 'album_updated', subtitle: 'album_updated_setting_description' },
  { title: 'apprise_notifications', noClimb: true, requires: 'apprise' },
  { ...enable('apprise_toggle_setting_description', 1), requires: 'apprise' },
  { title: 'album_added', subtitle: 'apprise_album_added_description', nth: 1, requires: 'apprise' },
  { title: 'album_updated', subtitle: 'apprise_album_updated_description', nth: 1, requires: 'apprise' },
  { title: 'apprise_send_to', subtitle: 'apprise_send_to_description', requires: 'apprise' },
  { title: 'apprise_urls', subtitle: 'apprise_urls_description', requires: 'apprise' },
]);

add(sections.oauth, [
  { title: 'link_to_oauth', noClimb: true },
  { title: 'unlink_oauth', noClimb: true },
  { title: 'manage_oauth_account', noClimb: true },
]);

add(sections.passkeys, [{ title: 'new_passkey', noClimb: true }]);

add(sections.password, [
  { title: 'password' },
  { title: 'new_password' },
  { title: 'confirm_password' },
  { title: 'log_out_all_devices', subtitle: 'change_password_form_log_out_description' },
]);

add(sections.pin, [
  { title: 'setup_pin_code', noClimb: true },
  { title: 'change_pin_code', noClimb: true },
  { title: 'current_pin_code' },
  { title: 'new_pin_code' },
  { title: 'confirm_new_pin_code' },
]);

add(sections.purchase, [{ title: 'show_supporter_badge', subtitle: 'show_supporter_badge_description' }]);

add(sections.sharing, []);
add(sections.clusterGroup, [{ title: 'cluster_group_facial_recognition', noClimb: true }], [sections.sharing]);
add(
  sections.partners,
  [{ title: 'show_in_timeline', subtitle: 'show_in_timeline_setting_description' }],
  [sections.sharing],
);

export const settingsRegistry: readonly SettingEntry[] = entries;

export const SETTINGS_SEARCH_LIMIT = 8;

const allFeatures: SettingFeatures = { oauth: true, passkey: true, apprise: true };

const normalize = (value: string) => value.replaceAll(/\s+/g, ' ').trim().toLocaleLowerCase();

// Case-insensitive substring match on the translated strings. Rank: title prefix, title substring,
// section title, subtitle; registry order breaks ties.
export const searchSettings = (
  query: string,
  translate: Translate,
  limit = SETTINGS_SEARCH_LIMIT,
  features: SettingFeatures = allFeatures,
): SettingResult[] => {
  const needle = normalize(query);
  if (!needle) {
    return [];
  }

  const ranked: Array<SettingResult & { rank: number; order: number }> = [];
  for (const [order, entry] of settingsRegistry.entries()) {
    if (entry.requires && !features[entry.requires]) {
      continue;
    }
    const title = translate(entry.titleKey, { values: entry.titleValues });
    const sectionTitles = entry.sectionTitleKeys.map((key) => translateSection(translate, key));
    const subtitle = entry.subtitleKey ? translate(entry.subtitleKey) : '';
    const normalizedTitle = normalize(title);

    let rank: number | undefined;
    if (normalizedTitle.startsWith(needle)) {
      rank = 0;
    } else if (normalizedTitle.includes(needle)) {
      rank = 1;
    } else if (!entry.isSection && sectionTitles.some((sectionTitle) => normalize(sectionTitle).includes(needle))) {
      rank = 2;
    } else if (subtitle && normalize(subtitle).includes(needle)) {
      rank = 3;
    }
    if (rank === undefined) {
      continue;
    }

    // a section is its own "section"; settings show "Section › Setting"
    const labelParts = entry.isSection ? sectionTitles.slice(0, -1) : [...sectionTitles];
    // the Apprise rows repeat the email rows' titles: say which channel the row belongs to
    if (entry.requires === 'apprise' && !normalize(title).includes('apprise')) {
      labelParts.push(translate('apprise'));
    }
    const sectionLabel = labelParts.join(' › ');
    ranked.push({
      entry,
      title,
      sectionLabel,
      label: sectionLabel ? `${sectionLabel} › ${title}` : title,
      rank,
      order,
    });
  }

  return [...ranked]
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, limit)
    .map(({ entry, title, sectionLabel, label }) => ({ entry, title, sectionLabel, label }));
};

const text = (element: Element) => normalize(element.textContent ?? '');

const controlSelector = 'input, select, textarea, button, [role="switch"], [role="combobox"]';

const accordionContent = (accordion: Element) => accordion.querySelector(':scope > ul') ?? undefined;

/** Finds an accordion by its (translated) heading inside `scope`, e.g. the opened parent accordion. */
const findAccordion = (scope: ParentNode, title: string): HTMLElement | undefined => {
  const needle = normalize(title);
  for (const heading of scope.querySelectorAll('h2')) {
    if (text(heading) === needle) {
      return heading.closest('button')?.parentElement ?? undefined;
    }
  }
};

// Finds the element of a setting in the DOM by its translated title (no data attributes needed).
// Returns `undefined` while an accordion in the path is still closed or the setting is not rendered.
export const findSettingElement = (
  root: ParentNode,
  entry: SettingEntry,
  translate: Translate,
  { fallbackToSection = false }: { fallbackToSection?: boolean } = {},
): HTMLElement | undefined => {
  let scope: ParentNode = root;
  let accordion: HTMLElement | undefined;
  // the nearest rendered parent is used when the setting itself (or a nested accordion) is not rendered
  const nearest = () => (fallbackToSection ? accordion : undefined);
  for (const [index, titleKey] of entry.sectionTitleKeys.entries()) {
    const found = findAccordion(scope, translateSection(translate, titleKey));
    if (!found) {
      return nearest();
    }
    accordion = found;
    if (entry.isSection && index === entry.sectionTitleKeys.length - 1) {
      return accordion;
    }
    const content = accordionContent(accordion);
    if (!content) {
      return nearest();
    }
    scope = content;
  }

  const title = normalize(translate(entry.titleKey, { values: entry.titleValues }));
  const candidates = [...(scope as Element).querySelectorAll('*')].filter(
    (element) => !element.closest('button[aria-expanded]') && text(element) === title,
  );
  const deepest = candidates.filter((element) =>
    candidates.every((other) => other === element || !element.contains(other)),
  );
  const match = deepest[entry.nth ?? 0];
  if (!match) {
    return nearest();
  }
  if (entry.noClimb) {
    return match as HTMLElement;
  }

  const subtitle = entry.subtitleKey ? normalize(translate(entry.subtitleKey)) : undefined;
  for (let current: Element | null = match; current && current !== scope; current = current.parentElement) {
    const hasControl = current.matches(controlSelector) || current.querySelector(controlSelector) !== null;
    if (hasControl && (!subtitle || text(current).includes(subtitle))) {
      return current as HTMLElement;
    }
  }
  return match as HTMLElement;
};

/** Resolves with the first non-undefined result of `find`, re-running it on every DOM mutation. */
export const waitFor = <T>(find: () => T | undefined, timeout = 2000): Promise<T | undefined> =>
  new Promise((resolve) => {
    const found = find();
    if (found !== undefined) {
      resolve(found);
      return;
    }
    const observer = new MutationObserver(() => {
      const result = find();
      if (result !== undefined) {
        finish(result);
      }
    });
    const timer = setTimeout(() => finish(undefined), timeout);
    function finish(result: T | undefined) {
      observer.disconnect();
      clearTimeout(timer);
      resolve(result);
    }
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  });

export const prefersReducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export const HIGHLIGHT_ATTRIBUTE = 'data-settings-highlight';
export const HIGHLIGHT_DURATION = 2000;

const highlightTimers = new WeakMap<HTMLElement, () => void>();

// Highlights an element for ~2s with a primary-coloured ring and background (inline styles, no stylesheet).
// With prefers-reduced-motion the ring is static; otherwise it pulses via the Web Animations API.
export const highlightElement = (element: HTMLElement, duration = HIGHLIGHT_DURATION) => {
  highlightTimers.get(element)?.();

  const previous = {
    outline: element.style.outline,
    outlineOffset: element.style.outlineOffset,
    backgroundColor: element.style.backgroundColor,
    borderRadius: element.style.borderRadius,
  };
  element.setAttribute(HIGHLIGHT_ATTRIBUTE, '');
  element.style.outline = '2px solid var(--color-primary)';
  element.style.outlineOffset = '4px';
  element.style.backgroundColor = 'color-mix(in srgb, var(--color-primary) 12%, transparent)';
  element.style.borderRadius ||= '0.5rem';

  const animation = prefersReducedMotion()
    ? undefined
    : element.animate?.(
        [
          { outlineColor: 'transparent', backgroundColor: 'transparent' },
          {
            outlineColor: 'var(--color-primary)',
            backgroundColor: 'color-mix(in srgb, var(--color-primary) 25%, transparent)',
          },
          {
            outlineColor: 'var(--color-primary)',
            backgroundColor: 'color-mix(in srgb, var(--color-primary) 12%, transparent)',
          },
        ],
        { duration: 600, easing: 'ease-out' },
      );

  const clear = () => {
    clearTimeout(timer);
    animation?.cancel();
    element.removeAttribute(HIGHLIGHT_ATTRIBUTE);
    Object.assign(element.style, previous);
    highlightTimers.delete(element);
  };
  const timer = setTimeout(clear, duration);
  highlightTimers.set(element, clear);
  return clear;
};

/** Scrolls an element to the middle of the viewport and highlights it. */
export const revealElement = async (element: HTMLElement) => {
  const reduced = prefersReducedMotion();
  // let the accordion slide-in finish so the scroll target is stable
  const animations = document.getAnimations?.().filter((animation) => {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    return target instanceof Element && target.contains(element);
  });
  if (animations?.length) {
    await Promise.race([
      Promise.allSettled(animations.map((animation) => animation.finished)),
      new Promise((resolve) => setTimeout(resolve, 300)),
    ]);
  }
  element.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  highlightElement(element);
};
