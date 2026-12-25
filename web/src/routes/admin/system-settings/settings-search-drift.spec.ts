import en from '#i18n/en.json';
import { accordionManager } from '#lib/managers/accordion-manager.svelte.ts';
import { Route } from '#lib/route.ts';
import { adminSettingsRegistry } from '#lib/utils/admin-settings-search.ts';
import { findSettingElement, type SettingEntry, type Translate } from '#lib/utils/settings-search.ts';
import { test } from '#test/unit/fixtures.ts';
import { addMessages, locale, t } from 'svelte-i18n';
import { get } from 'svelte/store';
import { expect } from 'vitest';
import Page from './+page.svelte';
import { load } from './+page.ts';

// Unlike the other unit tests, this one uses the English texts: several fields share one translation key with
// different values (the job concurrency fields), so only the translated texts tell them apart.
const control = 'input, select, textarea, button, [role="switch"], [role="combobox"]';
const normalize = (value: string | null) => (value ?? '').replaceAll(/\s+/g, ' ').trim();

const describeEntry = ({ path, titleKey, titleValueKeys }: SettingEntry) =>
  [path.join('/'), titleKey, ...Object.values(titleValueKeys ?? {})].join(' ');

/** Says what is wrong with the element that the search would highlight for `entry`, if anything. */
const problem = (entry: SettingEntry, neighbours: SettingEntry[], translate: Translate) => {
  const element = findSettingElement(document.body, entry, translate);
  if (!element) {
    return 'not found';
  }
  if (entry.isSection) {
    return;
  }
  if (!element.matches(control) && !element.querySelector(control)) {
    return 'no control next to the title';
  }
  if (entry.subtitleKey) {
    const subtitle = translate(entry.subtitleKey, { values: entry.subtitleValues });
    if (!normalize(element.textContent).includes(normalize(subtitle))) {
      return 'subtitle not shown with the setting';
    }
  }
  // A wrong subtitle makes the search climb to an element that holds other settings too.
  const labels = new Set([...element.querySelectorAll('label')].map((label) => normalize(label.textContent)));
  const title = (other: SettingEntry) =>
    normalize(
      translate(other.titleKey, {
        values:
          other.titleValueKeys &&
          Object.fromEntries(Object.entries(other.titleValueKeys).map(([name, key]) => [name, translate(key)])),
      }),
    );
  if (neighbours.some((other) => !other.isSection && title(other) !== title(entry) && labels.has(title(other)))) {
    return 'highlights other settings too';
  }
};

test('every entry of the admin settings registry is on the page', async ({ data, router, render, settle }) => {
  // Turn on everything that hides settings while it is off.
  data.adminConfig.oauth.enabled = true;
  data.adminConfig.oauth.clientSecret = 'secret';
  data.adminConfig.oauth.mobileOverrideEnabled = true;
  data.adminConfig.passkey.additionalDomains = ['https://photos.example.com'];
  data.adminConfig.storageTemplate.enabled = true;
  data.adminConfig.storageTemplate.template = '{{y}}/{{filename}}';
  addMessages('en', en);
  await locale.set('en');

  await router.goto(Route.systemSettings());
  await render(Page, load);
  const translate = get(t) as Translate;

  const byPath = Map.groupBy(adminSettingsRegistry, ({ path }) => path.join(' '));
  const failures: string[] = [];
  for (const entries of byPath.values()) {
    accordionManager.closeAll();
    accordionManager.openMany(entries[0].path);
    await settle();
    const check = () =>
      entries
        .map((entry) => ({ entry, reason: problem(entry, entries, translate) }))
        .filter(({ reason }) => reason)
        .map(({ entry, reason }) => `${describeEntry(entry)}: ${reason}`);
    // Some settings appear only after another request, for example the storage template options.
    try {
      await expect.poll(check, { timeout: 1000 }).toEqual([]);
    } catch {
      for (const failure of check()) {
        failures.push(failure);
      }
    }
  }

  expect(failures).toEqual([]);
  expect(byPath.size).toBe(adminSettingsRegistry.filter(({ isSection }) => isSection).length);
}, 60_000);
