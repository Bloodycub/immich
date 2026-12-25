import { QueryParameter } from '#lib/constants.ts';
import { Route } from '#lib/route.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

const highlighted = () => document.querySelector('[data-settings-highlight]');
// The unit tests run without translations, so every text is its own translation (i18n) key.
const settingsSearch = () => page.getByRole('combobox', { name: 'search_settings', exact: true });

test.beforeEach(async ({ router, render }) => {
  await router.goto(Route.systemSettings());
  await render(Page, load);
});

test('has the settings search in the page, next to the photo search of the top bar', async () => {
  await expect.element(settingsSearch()).toHaveAttribute('placeholder', 'search_settings');
  await expect.element(page.getByRole('combobox', { name: 'search_your_photos' })).toBeInTheDocument();
});

test('lists a setting, opens its section with Enter and highlights it', async ({ router, settle }) => {
  await settingsSearch().fill('admin.trash_number_of_days');
  await expect.element(page.getByRole('option', { name: /admin\.trash_number_of_days/ })).toBeVisible();
  // Searching does not hide any section.
  await expect.element(page.getByRole('button', { name: /^admin\.user_settings/ })).toBeVisible();
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)).toBe('trash');
  await expect.poll(() => highlighted()?.textContent).toContain('admin.trash_number_of_days');
  expect(highlighted()?.querySelector('input')).not.toBeNull();
  await expect.element(settingsSearch()).toHaveValue('');
});

test('opens a nested section together with its parent on click', async ({ router, settle }) => {
  await settingsSearch().fill('admin.transcoding_temporal_aq');
  await page.getByRole('option').first().click();
  await settle();

  expect(router.url.searchParams.get(QueryParameter.IS_OPEN)?.split(' ')).toEqual(
    expect.arrayContaining(['video-transcoding', 'hardware-acceleration']),
  );
  await expect.poll(() => highlighted()?.textContent).toContain('admin.transcoding_temporal_aq');
  expect(highlighted()?.querySelector('[role="switch"]')).not.toBeNull();
});

test('shows a no-results row for gibberish', async () => {
  await settingsSearch().fill('zzqxkj nonsense');

  await expect.element(page.getByRole('option', { name: 'no_results' })).toBeVisible();
});

test('clears the query with the clear button', async () => {
  await settingsSearch().fill('admin.trash');
  await page.getByRole('button', { name: 'clear_value', exact: true }).click();

  await expect.element(settingsSearch()).toHaveValue('');
  await expect.element(settingsSearch()).toHaveFocus();
  await expect.element(settingsSearch()).toHaveAttribute('aria-expanded', 'false');
});
