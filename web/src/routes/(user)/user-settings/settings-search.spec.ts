import { QueryParameter } from '#lib/constants.ts';
import { Route } from '#lib/route.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import AlbumsPage from '../albums/+page.svelte';
import { load as loadAlbums } from '../albums/+page.ts';
import Page from './+page.svelte';
import { load } from './+page.ts';

const highlightSelector = '[data-settings-highlight]';
// The unit tests run without translations, so every text is its own translation (i18n) key.
const settingsSearch = () => page.getByRole('combobox', { name: 'search_settings', exact: true });
const photoSearch = () => page.getByRole('combobox', { name: 'search_your_photos', exact: true });

test('shows the settings search instead of the photo search on /user-settings', async ({ router, render }) => {
  await router.goto(Route.userSettings());
  await render(Page, load);

  await expect.element(settingsSearch()).toBeVisible();
  await expect.element(settingsSearch()).toHaveAttribute('placeholder', 'search_settings');
  await expect.element(photoSearch()).not.toBeInTheDocument();
});

test('keeps the photo search on other routes', async ({ router, render }) => {
  await router.goto(Route.albums());
  await render(AlbumsPage, loadAlbums);

  await expect.element(photoSearch()).toBeVisible();
  await expect.element(settingsSearch()).not.toBeInTheDocument();
});

test('opens the section, scrolls to the setting and highlights it', async ({ router, render, settle }) => {
  await router.goto(Route.userSettings());
  await render(Page, load);

  await settingsSearch().fill('embedded');
  const option = page.getByRole('option', { name: /download_include_embedded_motion_videos/ });
  await expect.element(option).toBeVisible();
  await expect.element(settingsSearch()).toHaveAttribute('aria-activedescendant', expect.stringContaining('option-0'));
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)).toBe('download-settings');
  const label = page.getByText('download_include_embedded_motion_videos', { exact: true });
  await expect.element(label).toBeVisible();
  await expect.poll(() => document.querySelector(highlightSelector)).not.toBeNull();
  const highlighted = document.querySelector(highlightSelector);
  expect(highlighted?.textContent).toContain('download_include_embedded_motion_videos');
  expect(highlighted?.querySelector('[role="switch"]')).not.toBeNull();
  await expect.poll(() => document.querySelector(highlightSelector), { timeout: 4000 }).toBeNull();
});

test('opens nested accordions together with their parent', async ({ router, render, settle }) => {
  await router.goto(Route.userSettings());
  await render(Page, load);

  await settingsSearch().fill('albums_default_sort_order');
  await page.getByRole('option').first().click();
  await settle();

  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)?.split(' ')).toEqual(
    expect.arrayContaining(['feature', 'albums']),
  );
  await expect
    .poll(() => document.querySelector(highlightSelector)?.textContent)
    .toContain('albums_default_sort_order');
});

test('moves with the arrow keys and closes with Escape', async ({ router, render }) => {
  await router.goto(Route.userSettings());
  await render(Page, load);

  await settingsSearch().fill('enable');
  await expect.element(settingsSearch()).toHaveAttribute('aria-expanded', 'true');
  await userEvent.keyboard('{ArrowDown}');
  await expect.element(settingsSearch()).toHaveAttribute('aria-activedescendant', expect.stringContaining('option-1'));
  await userEvent.keyboard('{Escape}');
  await expect.element(settingsSearch()).toHaveAttribute('aria-expanded', 'false');
  await expect.element(settingsSearch()).toHaveValue('');
});

test('shows a no-results row for a query without matches', async ({ router, render }) => {
  await router.goto(Route.userSettings());
  await render(Page, load);

  await settingsSearch().fill('zzqxkj nonsense');

  await expect.element(page.getByRole('option', { name: 'no_results' })).toBeVisible();
  await expect.element(settingsSearch()).not.toHaveAttribute('aria-activedescendant');
});

test('does not list settings of disabled server features', async ({ router, render, data }) => {
  data.userConfig.oauth.enabled = false;
  data.userConfig.passkey.enabled = false;
  await router.goto(Route.userSettings());
  await render(Page, load);

  await settingsSearch().fill('oauth');
  await expect.element(page.getByRole('option', { name: 'no_results' })).toBeVisible();
  await settingsSearch().fill('passkeys');
  await expect.element(page.getByRole('option', { name: 'no_results' })).toBeVisible();
});

test('lists settings of enabled server features', async ({ router, render, data }) => {
  data.userConfig.oauth.enabled = true;
  await router.goto(Route.userSettings());
  await render(Page, load);

  await settingsSearch().fill('link_to_oauth');
  await expect.element(page.getByRole('option', { name: /link_to_oauth/ }).first()).toBeVisible();
});

test('falls back to the nearest rendered parent when the setting is not rendered', async ({
  router,
  render,
  settle,
}) => {
  await router.goto(Route.userSettings());
  await render(Page, load);

  // "Show in timeline" is only rendered for partners who share with you, and the test user has none.
  await settingsSearch().fill('show_in_timeline');
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)?.split(' ')).toEqual(
    expect.arrayContaining(['sharing', 'partners']),
  );
  await expect
    .poll(() => document.querySelector(highlightSelector)?.textContent, { timeout: 4000 })
    .toContain('partners_description');
});

test('ignores Enter that confirms an IME composition', async ({ router, render, settle }) => {
  await router.goto(Route.userSettings());
  await render(Page, load);

  await settingsSearch().fill('embedded');
  await expect.element(page.getByRole('option').first()).toBeVisible();
  const input = settingsSearch().element();
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true }));
  await settle();

  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)).toBeNull();
  await expect.element(settingsSearch()).toHaveValue('embedded');
});

test('collapse all closes every open section, nested ones included, and search still works afterwards', async ({
  router,
  render,
  settle,
}) => {
  await router.goto(Route.userSettings({ isOpen: 'download-settings feature albums' } as never));
  await render(Page, load);
  // The test screen is narrower than the `md` breakpoint, so the overflow menu shows the same action too.
  // Use the first match.
  const button = page.getByRole('button', { name: 'collapse_all', exact: true }).first();
  // The button belongs in the page header next to "Show keyboard shortcuts", not in the top navigation bar.
  expect(button.element().closest('main')?.querySelector('#user-page-header')).not.toBeNull();
  expect(button.element().closest('nav')).toBeNull();
  await expect.element(page.getByRole('button', { name: 'show_keyboard_shortcuts', exact: true })).toBeVisible();
  await expect.element(button).toBeEnabled();
  await expect.element(page.getByText('albums_default_sort_order', { exact: true })).toBeVisible();

  await button.click();
  await settle();

  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)).toBeNull();
  await expect.element(page.getByText('albums_default_sort_order', { exact: true })).not.toBeInTheDocument();
  await expect.element(button).toBeDisabled();

  await settingsSearch().fill('embedded');
  await userEvent.keyboard('{Enter}');
  await settle();
  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)).toBe('download-settings');
  await expect
    .poll(() => document.querySelector(highlightSelector)?.textContent, { timeout: 4000 })
    .toContain('download_include_embedded_motion_videos');
  await expect.element(button).toBeEnabled();
});
