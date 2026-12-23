import { Route } from '#lib/route.ts';
import { test } from '#test/unit/fixtures.ts';
import { ConfigSource } from '@immich/sdk';
import { modalManager } from '@immich/ui';
import { addMessages } from 'svelte-i18n';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

beforeAll(() => {
  addMessages('dev', {
    trashed_items_will_be_permanently_deleted_after: 'Deleted after {days} days',
    shared_link_edit_expire_after_option_days: '{count} days',
    shared_link_edit_expire_after_option_day: '1 day',
    trash_retention_two_weeks: '2 weeks',
    trash_retention_one_month: '1 month',
  });
});

afterEach(() => modalManager.closeAll());

const settingsButton = page.getByRole('button', { name: 'admin.trash_settings', exact: true });
const option = (name: string) => page.getByRole('button', { name });
const checkedOption = (name: string) => option(name).filter({ has: page.getByRole('img') });
const text = (days: number) => page.getByText(`Deleted after ${days} days`, { exact: true });

const lockedField = (source: ConfigSource) => ({
  key: 'trash.days',
  envName: 'IMMICH_CONFIG_TRASH_DAYS',
  value: 30,
  sources: [{ source, value: 30 }],
  isEditable: false,
});

test('hides the retention button from non-admins', async ({ data, router, render, settle }) => {
  data.user.isAdmin = false;
  await router.goto(Route.trash());
  await render(Page, load);
  await settle();

  await expect.element(text(30)).toBeVisible();
  await expect.element(settingsButton).not.toBeInTheDocument();
});

test('shows the retention button to admins, even with an empty trash', async ({ router, render, settle }) => {
  await router.goto(Route.trash());
  await render(Page, load);
  await settle();

  await expect.element(settingsButton).toBeVisible();
  await expect.element(settingsButton).toBeEnabled();
});

test('marks the current retention as checked', async ({ data, router, render, settle }) => {
  data.userConfig.trash.days = 14;
  data.adminConfig.trash.days = 14;
  await router.goto(Route.trash());
  await render(Page, load);
  await settle();

  await settingsButton.click();

  await expect.element(option('1 day')).toBeVisible();
  await expect.element(checkedOption('2 weeks')).toBeVisible();
  await expect.element(checkedOption('1 day')).not.toBeInTheDocument();
  await expect.element(checkedOption('7 days')).not.toBeInTheDocument();
  await expect.element(checkedOption('1 month')).not.toBeInTheDocument();
});

test('shows a custom retention as checked and unselectable', async ({ data, router, render, settle, api }) => {
  data.userConfig.trash.days = 10;
  data.adminConfig.trash.days = 10;
  await router.goto(Route.trash());
  await render(Page, load);
  await settle();

  await settingsButton.click();

  await expect.element(checkedOption('10 days')).toBeVisible();
  await expect.element(option('10 days')).toBeDisabled();
  expect(api.updateAdminConfig).not.toHaveBeenCalled();
});

test('saves the full config with only trash.days changed and updates the text', async ({
  data,
  router,
  render,
  settle,
  api,
}) => {
  data.adminConfig.trash = { enabled: true, days: 30 };
  const expected = structuredClone(data.adminConfig);
  expected.trash.days = 7;
  const saved: unknown[] = [];
  api.on({
    updateAdminConfig: ({ body }) => {
      saved.push(body);
      data.userConfig.trash.days = body.trash.days;
      return { json: data.updateAdminConfig(body) };
    },
  });
  await router.goto(Route.trash());
  await render(Page, load);
  await settle();
  await expect.element(text(30)).toBeVisible();

  await settingsButton.click();
  await option('7 days').click();
  await settle();

  expect(saved).toEqual([expected]);
  expect(api.updateAdminConfig).toHaveBeenCalledWith({ body: expected });
  await expect.element(text(7)).toBeVisible();
  await expect.element(text(30)).not.toBeInTheDocument();
});

test('reports an error when saving fails', async ({ router, render, settle, api, logger }) => {
  let attempts = 0;
  api.on({
    updateAdminConfig: () => {
      attempts++;
      return { status: 500, json: { message: 'nope' } };
    },
  });
  await router.goto(Route.trash());
  await render(Page, load);
  await settle();

  await settingsButton.click();
  await option('1 day').click();
  await settle();

  expect(attempts).toBe(1);
  expect(api.updateAdminConfig).toHaveBeenCalledWith({
    body: expect.objectContaining({ trash: { enabled: true, days: 1 } }),
  });
  expect(logger.error).toHaveBeenCalledWith(/\[handleError\].*500/);
  await expect.element(text(30)).toBeVisible();
});

test.for([
  [ConfigSource.File, 'admin.config_set_by_config_file'],
  [ConfigSource.Env, 'admin.config_set_by_env'],
] as const)(
  'disables the retention button when set via %s',
  async ([source, reason], { data, router, render, settle }) => {
    data.adminConfigFields = [lockedField(source)];
    await router.goto(Route.trash());
    await render(Page, load);
    await settle();

    await expect.element(settingsButton).toBeDisabled();
    await expect.element(page.getByTitle(reason)).toBeVisible();
  },
);
