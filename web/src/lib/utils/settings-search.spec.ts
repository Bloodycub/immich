import en from '#i18n/en.json';
import { revealElement, searchSettings, settingsRegistry, type Translate } from '#lib/utils/settings-search.ts';
import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it, vi } from 'vitest';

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
    searchSettings(query, translate, features).map(({ entry }) => entry.path.at(-1));

  it('hides oauth, passkey and apprise entries when the feature is disabled', () => {
    expect(sectionKeys('oauth')).not.toContain('oauth');
    expect(sectionKeys('passkey')).not.toContain('passkeys');
    expect(searchSettings('apprise', translate, off)).toEqual([]);
  });

  it('lists them when the feature is enabled', () => {
    expect(sectionKeys('oauth', { ...off, oauth: true })).toContain('oauth');
    expect(sectionKeys('passkey', { ...off, passkey: true })).toContain('passkeys');
    expect(searchSettings('apprise', translate, { ...off, apprise: true }).length).toBeGreaterThan(0);
  });

  it('tells the Apprise rows from the email rows that share their title', () => {
    const labels = searchSettings('album added', translate, { ...off, apprise: true }).map(({ label }) => label);

    expect(labels).toEqual(['Notifications › Album added', 'Notifications › Apprise › Album added']);
  });
});

describe(revealElement.name, () => {
  it('scrolls only after a filled animation around the element is cancelled', async () => {
    const parent = document.createElement('div');
    const element = document.createElement('div');
    parent.append(element);
    document.body.append(parent);
    // Like Svelte's slide: the last frame stays applied until `onfinish` cancels the animation.
    const animation = parent.animate([{ height: '0px' }, { height: '10px' }], { duration: 50, fill: 'forwards' });
    animation.onfinish = () => animation.cancel();
    let heldWhenScrolled: boolean | undefined;
    const scroll = vi.spyOn(element, 'scrollIntoView').mockImplementation(() => {
      heldWhenScrolled = document.getAnimations().includes(animation);
    });

    await revealElement(element);
    parent.remove();

    expect(scroll).toHaveBeenCalledOnce();
    expect(heldWhenScrolled).toBe(false);
  });

  it.each([
    ['taller than the screen', 'start', () => window.innerHeight + 100],
    ['short', 'center', () => 40],
  ])('scrolls an element that is %s with block %s', async (_, block, height) => {
    const element = document.createElement('div');
    element.style.height = `${height()}px`;
    document.body.append(element);
    let margin: string | undefined;
    const scroll = vi.spyOn(element, 'scrollIntoView').mockImplementation(() => {
      margin = element.style.scrollMarginTop;
    });

    await revealElement(element);
    element.remove();

    expect(scroll).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ block }));
    expect(margin).toBe('0.5rem');
    expect(element.style.scrollMarginTop).toBe('');
  });
});
