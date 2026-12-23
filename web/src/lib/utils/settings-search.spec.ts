import en from '#i18n/en.json';
import { searchSettings, settingsRegistry, type Translate } from '#lib/utils/settings-search.ts';
import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';

const messages = en as unknown as Record<string, string>;
const translate: Translate = (key, options) =>
  new IntlMessageFormat(messages[key], 'en').format(options?.values) as string;

describe(searchSettings.name, () => {
  it('finds "Embedded videos" from a partial query', () => {
    const [first] = searchSettings('embe', translate);

    expect(first.title).toBe('Embedded videos');
    expect(first.entry.path).toEqual(['download-settings']);
    expect(first.label).toBe('Download › Embedded videos');
  });

  it('is case-insensitive and matches the full title', () => {
    expect(searchSettings('EMBEDDED VIDEOS', translate)[0].title).toBe('Embedded videos');
  });

  it('returns the nested accordion path outer to inner', () => {
    const result = searchSettings('default album sort', translate).find(
      ({ entry }) => entry.titleKey === 'albums_default_sort_order',
    );

    expect(result?.entry.path).toEqual(['feature', 'albums']);
    expect(result?.label).toBe('Features › Albums › Default album sort order');
  });

  it('ranks title prefixes before other title matches, section matches and subtitle matches', () => {
    const results = searchSettings('pass', translate);
    const first = results[0];

    expect(first.title.toLowerCase().startsWith('pass')).toBe(true);
    const ranks = results.map(({ title }) => title.toLowerCase().startsWith('pass'));
    expect(ranks).toEqual([...ranks].sort((a, b) => Number(b) - Number(a)));
  });

  it('matches subtitles and section titles', () => {
    expect(searchSettings('hover', translate).some(({ title }) => title === 'Play video thumbnail on hover')).toBe(
      true,
    );
    expect(searchSettings('authorized', translate).some(({ entry }) => entry.path[0] === 'authorized-devices')).toBe(
      true,
    );
  });

  it('returns nothing for an empty or unmatched query and at most 8 results', () => {
    expect(searchSettings(' '.repeat(3), translate)).toEqual([]);
    expect(searchSettings('zzzzqqqq', translate)).toEqual([]);
    expect(searchSettings('e', translate)).toHaveLength(8);
  });

  it('only references keys that exist in en.json', () => {
    const keys = new Set(
      settingsRegistry.flatMap(({ titleKey, subtitleKey, sectionTitleKeys }) => [
        titleKey,
        ...(subtitleKey ? [subtitleKey] : []),
        ...sectionTitleKeys,
      ]),
    );
    expect([...keys].filter((key) => !Object.hasOwn(messages, key))).toEqual([]);
  });
});

describe('config-gated settings', () => {
  const off = { oauth: false, passkey: false, apprise: false };
  const sectionKeys = (query: string, features = off) =>
    searchSettings(query, translate, 8, features).map(({ entry }) => entry.path.at(-1));

  it('hides oauth, passkey and apprise entries when the feature is disabled', () => {
    expect(sectionKeys('oauth')).not.toContain('oauth');
    expect(sectionKeys('passkey')).not.toContain('passkeys');
    expect(searchSettings('apprise', translate, 8, off)).toEqual([]);
  });

  it('lists them when the feature is enabled', () => {
    expect(sectionKeys('oauth', { ...off, oauth: true })).toContain('oauth');
    expect(sectionKeys('passkey', { ...off, passkey: true })).toContain('passkeys');
    expect(searchSettings('apprise', translate, 8, { ...off, apprise: true }).length).toBeGreaterThan(0);
  });

  it('tells the Apprise rows from the email rows that share their title', () => {
    const labels = searchSettings('album added', translate, 8, { ...off, apprise: true }).map(({ label }) => label);

    expect(labels).toEqual(['Notifications › Album added', 'Notifications › Apprise › Album added']);
  });
});
