import PeopleBulkDeleteModal from '#lib/modals/PeopleBulkDeleteModal.svelte';
import { adminUserId } from '#test/common/factories.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

test('a failure after a full batch reports the total of the whole run', async ({ api, logger, settle }) => {
  const people = Array.from({ length: 501 }, () => factory.person({ name: '' }));
  let calls = 0;
  api.on({
    searchAssets: () => ({ json: { assets: { count: 0, items: [], nextPage: null, nextCursor: null } } }),
    deletePeople: () => (++calls === 1 ? { status: 204 } : { status: 500, json: { message: 'boom', statusCode: 500 } }),
  });
  await render(PeopleBulkDeleteModal, { people, ownerId: adminUserId, onClose: vi.fn() });

  await page.getByRole('button', { name: 'delete', exact: true }).click();
  await settle();

  const failure = page.getByTestId('delete-failure');
  await expect.element(failure).toHaveAttribute('data-done', '500');
  await expect.element(failure).toHaveAttribute('data-total', '501');
  expect(logger.error).toHaveBeenCalledWith(/bulk delete failed/);
  expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: people.slice(0, 500).map(({ id }) => id) } });
  expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: [people[500].id] } });
});
