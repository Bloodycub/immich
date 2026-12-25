import type en from '#i18n/en.json';

// Registry, matching and DOM helpers for the "Search settings" field on the user settings page. The administration
// settings page has its own registry (`admin-settings-search.ts`) and shares the matching and DOM helpers.
//
// Collapsed accordions are not in the DOM, so the search cannot read the settings from the page.
// Instead, every user setting is listed here by its translation (i18n) key. Keep this list in sync with the
// components in `routes/(user)/user-settings/`. The compiler checks the keys against en.json.

// Keys of nested objects in en.json are joined with a dot, for example "admin.trash_settings".
type NestedKey<T, K = keyof T> = K extends keyof T & string
  ? T[K] extends string
    ? K
    : `${K}.${NestedKey<T[K]>}`
  : never;

export type TranslationKey = NestedKey<typeof en>;

export type Translate = (key: TranslationKey, options?: { values?: Record<string, string | number> }) => string;

/** Server features that decide whether an accordion or row is shown on the settings page at all. */
export type SettingFeature = 'oauth' | 'passkey' | 'apprise';
export type SettingFeatures = Record<SettingFeature, boolean>;

export type SettingSection = {
  key: string;
  titleKey: TranslationKey;
  subtitleKey?: TranslationKey;
  requires?: SettingFeature;
};

export type SettingEntry = {
  /** Keys of the accordions that must be open to show this setting, outermost first (the `isOpen` query parameter). */
  path: string[];
  /** Title translation key of every accordion in `path`, in the same order. */
  sectionTitleKeys: TranslationKey[];
  titleKey: TranslationKey;
  subtitleKey?: TranslationKey;
  /** Values for the ICU message format of the title (the passkeys title is a plural). */
  titleValues?: Record<string, string | number>;
  /** Title values that are translation keys themselves, for example the job name in "{job} concurrency". */
  titleValueKeys?: Record<string, TranslationKey>;
  /** Values for the ICU message format of the subtitle. */
  subtitleValues?: Record<string, string>;
  /** Picks one of several elements with the same title in one section (counting from 0). */
  nth?: number;
  /** Set when the entry is the accordion itself rather than a setting inside it. */
  isSection?: boolean;
  /** Highlights the title element itself instead of the whole row (used for headings and buttons). */
  noClimb?: boolean;
  /** The setting only exists when this server feature is enabled, so it is left out of the results otherwise. */
  requires?: SettingFeature;
};

export type SettingResult = { entry: SettingEntry; title: string; sectionLabel: string; label: string };

export type SettingItem = Pick<SettingEntry, 'nth' | 'noClimb' | 'requires' | 'titleValueKeys' | 'subtitleValues'> & {
  title: TranslationKey;
  subtitle?: TranslationKey;
};

const sections: Record<string, SettingSection> = {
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
  // These accordions are nested inside "feature".
  albums: { key: 'albums', titleKey: 'albums', subtitleKey: 'albums_feature_description' },
  folders: { key: 'folders', titleKey: 'folders', subtitleKey: 'folders_feature_description' },
  memories: { key: 'memories', titleKey: 'time_based_memories', subtitleKey: 'photos_from_previous_years' },
  people: { key: 'people', titleKey: 'people', subtitleKey: 'people_feature_description' },
  rating: { key: 'rating', titleKey: 'rating', subtitleKey: 'rating_description' },
  sharedLinks: { key: 'shared-links', titleKey: 'shared_links', subtitleKey: 'shared_links_description' },
  tags: { key: 'tags', titleKey: 'tags', subtitleKey: 'tag_feature_description' },
  cast: { key: 'cast', titleKey: 'cast', subtitleKey: 'cast_description' },
  recentlyAdded: { key: 'recentlyAdded', titleKey: 'recently_added', subtitleKey: 'recently_added_description' },
  // These accordions are nested inside "sharing".
  clusterGroup: { key: 'cluster-group', titleKey: 'people_cluster_group', subtitleKey: 'cluster_group_description' },
  partners: { key: 'partners', titleKey: 'partners', subtitleKey: 'partners_description' },
};

const sectionValues: Record<string, Record<string, string | number>> = { passkeys: { count: 5 } };
const translateSection = (translate: Translate, titleKey: TranslationKey) =>
  translate(titleKey, { values: sectionValues[titleKey] });

const translateTitle = ({ titleKey, titleValues, titleValueKeys }: SettingEntry, translate: Translate) => {
  if (!titleValueKeys) {
    return translate(titleKey, { values: titleValues });
  }
  const translated = Object.entries(titleValueKeys).map(([name, key]) => [name, translate(key)]);
  return translate(titleKey, { values: { ...titleValues, ...Object.fromEntries(translated) } });
};

const translateSubtitle = ({ subtitleKey, subtitleValues }: SettingEntry, translate: Translate) =>
  subtitleKey ? translate(subtitleKey, { values: subtitleValues }) : '';

/** Creates an empty registry. `add` registers an accordion and the settings inside it. */
export const createSettingsRegistry = () => {
  const entries: SettingEntry[] = [];

  /** `parents` are the accordions that `section` is nested in. */
  const add = (section: SettingSection, items: SettingItem[], parents: SettingSection[] = []) => {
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
    for (const { title, subtitle, requires, ...item } of items) {
      entries.push({
        ...base,
        ...item,
        titleKey: title,
        subtitleKey: subtitle,
        requires: requires ?? section.requires,
      });
    }
  };

  return { entries, add };
};

const { entries, add } = createSettingsRegistry();

const enable = (subtitle?: TranslationKey, nth?: number): SettingItem => ({ title: 'enable', subtitle, nth });
const sidebar: SettingItem = { title: 'sidebar', subtitle: 'sidebar_display_description' };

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

// Matches the query case-insensitively against the translated texts. Best matches come first:
// title starts with the query, title contains it, section title contains it, then subtitle contains it.
// Entries with the same rank keep their registry order.
export const searchEntries = (
  registry: readonly SettingEntry[],
  query: string,
  translate: Translate,
  features: SettingFeatures = allFeatures,
): SettingResult[] => {
  const needle = normalize(query);
  if (!needle) {
    return [];
  }

  const ranked: Array<SettingResult & { rank: number; order: number }> = [];
  for (const [order, entry] of registry.entries()) {
    if (entry.requires && !features[entry.requires]) {
      continue;
    }
    const title = translateTitle(entry, translate);
    const sectionTitles = entry.sectionTitleKeys.map((key) => translateSection(translate, key));
    const subtitle = translateSubtitle(entry, translate);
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

    // An accordion is its own section, so its label does not repeat the name. A setting is shown as "Section ›
    // Setting".
    const labelParts = entry.isSection ? sectionTitles.slice(0, -1) : [...sectionTitles];
    // The Apprise rows have the same titles as the email rows, so the label names the channel they belong to.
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
    .slice(0, SETTINGS_SEARCH_LIMIT)
    .map(({ entry, title, sectionLabel, label }) => ({ entry, title, sectionLabel, label }));
};

/** Searches the user settings. */
export const searchSettings = (query: string, translate: Translate, features?: SettingFeatures) =>
  searchEntries(settingsRegistry, query, translate, features);

const text = (element: Element) => normalize(element.textContent ?? '');

const controlSelector = 'input, select, textarea, button, [role="switch"], [role="combobox"]';

const accordionContent = (accordion: Element) => accordion.querySelector(':scope > ul') ?? undefined;

/** Finds an accordion by its translated heading inside `scope`, for example inside an opened parent accordion. */
const findAccordion = (scope: ParentNode, title: string): HTMLElement | undefined => {
  const needle = normalize(title);
  for (const heading of scope.querySelectorAll('h2')) {
    if (text(heading) === needle) {
      return heading.closest('button')?.parentElement ?? undefined;
    }
  }
};

// Finds the element of a setting in the page by its translated title, so no extra data attributes are needed.
// Returns `undefined` while an accordion on the path is still closed or the setting is not rendered.
export const findSettingElement = (
  root: ParentNode,
  entry: SettingEntry,
  translate: Translate,
  { fallbackToSection = false }: { fallbackToSection?: boolean } = {},
): HTMLElement | undefined => {
  let scope: ParentNode = root;
  let accordion: HTMLElement | undefined;
  // With `fallbackToSection`, the closest accordion that is rendered stands in for a setting that is not.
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

  const title = normalize(translateTitle(entry, translate));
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

  const subtitle = normalize(translateSubtitle(entry, translate));
  for (let current: Element | null = match; current && current !== scope; current = current.parentElement) {
    const hasControl = current.matches(controlSelector) || current.querySelector(controlSelector) !== null;
    if (hasControl && (!subtitle || text(current).includes(subtitle))) {
      return current as HTMLElement;
    }
  }
  return match as HTMLElement;
};

/** Resolves with the first result of `find` that is not undefined. `find` runs again after every page change. */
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

// Highlights an element for about 2 seconds with a ring and background in the primary colour.
// It uses inline styles, so no stylesheet is needed. If the user prefers reduced motion, the ring stays still.
// Otherwise it fades in with the Web Animations API.
export const highlightElement = (element: HTMLElement) => {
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
  const timer = setTimeout(clear, HIGHLIGHT_DURATION);
  highlightTimers.set(element, clear);
};

/** Scrolls an element to the middle of the screen, or to its top if it is too tall for that, and highlights it. */
export const revealElement = async (element: HTMLElement) => {
  const reduced = prefersReducedMotion();
  // Wait (at most 300 ms) for an opening accordion to finish sliding in. Otherwise the element moves after we scroll.
  // `animation.finished` is not enough: the slide keeps the old height until Svelte cancels it, shortly afterwards.
  const holdsElement = (animation: Animation) => {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    return target instanceof Element && target.contains(element);
  };
  const deadline = performance.now() + 300;
  while (performance.now() < deadline && document.getAnimations?.().some((animation) => holdsElement(animation))) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  // The margin below 1 allows for the page header, which makes the scroll area shorter than the window.
  const block = element.getBoundingClientRect().height > window.innerHeight * 0.75 ? 'start' : 'center';
  // Keeps room above the element for the highlight ring. The scroll target is fixed at the call, so restore it at once.
  const { scrollMarginTop } = element.style;
  element.style.scrollMarginTop = '0.5rem';
  element.scrollIntoView({ block, behavior: reduced ? 'auto' : 'smooth' });
  element.style.scrollMarginTop = scrollMarginTop;
  highlightElement(element);
};
