import en from '#i18n/en.json';
import { adminSettingsRegistry, searchAdminSettings } from '#lib/utils/admin-settings-search.ts';
import type { SettingEntry, Translate } from '#lib/utils/settings-search.ts';
import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';

const lookup = (key: string) => {
  let node: unknown = en;
  for (const part of key.split('.')) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  return node;
};
// Like svelte-i18n: a message is only formatted when there are values, and tags are plain text.
const translate: Translate = (key, options) => {
  const message = lookup(key) as string;
  return options?.values
    ? (new IntlMessageFormat(message, 'en', undefined, { ignoreTag: true }).format(options.values) as string)
    : message;
};

const sources = import.meta.glob<string>(
  ['/src/routes/admin/system-settings/*.svelte', '/src/lib/components/admin-settings/StorageTemplateSettings.svelte'],
  { query: '?raw', import: 'default', eager: true },
);
const source = Object.values(sources).join('\n');
const pageSource = sources['/src/routes/admin/system-settings/+page.svelte'];
const pageKeys = [...pageSource.matchAll(/^\s*key: '([^']+)',$/gm)].map((match) => match[1]);
const accordionKeys = [...source.matchAll(/<SettingAccordion\s+key="([^"]+)"/g)].map((match) => match[1]);

const sectionEntries = adminSettingsRegistry.filter(({ isSection }) => isSection);
const identity = ({ path, titleKey, titleValueKeys, nth }: SettingEntry) =>
  [...path, titleKey, JSON.stringify(titleValueKeys), nth].join(':');

describe('admin settings registry', () => {
  it('only references translation keys that exist in en.json', () => {
    const keys = adminSettingsRegistry.flatMap((entry) => [
      entry.titleKey,
      ...(entry.subtitleKey ? [entry.subtitleKey] : []),
      ...entry.sectionTitleKeys,
      ...Object.values(entry.titleValueKeys ?? {}),
    ]);

    expect(keys.filter((key) => typeof lookup(key) !== 'string')).toEqual([]);
  });

  it('shows every title and subtitle without rich text tags or unfilled placeholders', () => {
    for (const { titleKey, titleValueKeys, subtitleKey, subtitleValues } of adminSettingsRegistry) {
      const values =
        titleValueKeys &&
        Object.fromEntries(Object.entries(titleValueKeys).map(([name, key]) => [name, translate(key)]));
      expect(translate(titleKey, { values })).not.toMatch(/<\/|\{\w/);
      if (subtitleKey) {
        expect(translate(subtitleKey, { values: subtitleValues })).not.toMatch(/<\/|\{\w/);
      }
    }
  });

  it('has one section entry for every section of the page and every nested accordion', () => {
    expect(pageKeys).toHaveLength(19);
    const keys = sectionEntries.map(({ path }) => path.at(-1));

    const compare = (a = '', b = '') => a.localeCompare(b);
    expect([...keys].sort(compare)).toEqual([...pageKeys, ...accordionKeys].sort(compare));
  });

  it('has an entry for every labelled setting of the page', () => {
    const registered = new Set<string>(
      adminSettingsRegistry.flatMap(({ titleKey, titleValueKeys }) => [
        titleKey,
        ...Object.values(titleValueKeys ?? {}),
      ]),
    );
    // Labels on the page that are not settings: a remove button, a hint, a preview and a help heading.
    const notSettings = new Set([
      'remove',
      'admin.job_not_concurrency_safe',
      'admin.template_email_preview',
      'admin.storage_template_variables',
    ]);
    const labels = [...source.matchAll(/(?:\b(?:label|title)=\{(?:i === 0 \? )?|\blabel: )\$t\(\s*'([^']+)'/g)].map(
      (match) => match[1],
    );

    expect(labels.length).toBeGreaterThan(150);
    expect(labels.filter((key) => !registered.has(key) && !notSettings.has(key))).toEqual([]);
  });

  it('only uses paths of registered sections, starting with a section of the page', () => {
    const paths = new Set(sectionEntries.map(({ path }) => path.join('/')));
    for (const { path, sectionTitleKeys } of adminSettingsRegistry) {
      expect(pageKeys).toContain(path[0]);
      expect(paths).toContain(path.join('/'));
      expect(sectionTitleKeys).toHaveLength(path.length);
    }
  });

  it('has no duplicate entries', () => {
    const ids = adminSettingsRegistry.map((entry) => `${identity(entry)}:${entry.isSection}`);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('finds a nested setting with its path and label', () => {
    const [first] = searchAdminSettings('temporal', translate);

    expect(first.entry.path).toEqual(['video-transcoding', 'hardware-acceleration']);
    expect(first.label).toBe('Video Transcoding Settings › Hardware Acceleration › Temporal AQ');
  });

  it('tells the job concurrency fields apart', () => {
    const titles = searchAdminSettings('migration concurrency', translate).map(({ title }) => title);

    expect(titles).toContain('Migration concurrency');
    expect(titles).toContain('Storage template migration concurrency');
  });
});
