import { MANAGE_PEOPLE_PARAMS } from '#lib/managers/people-manage-settings.svelte.ts';
import { peopleViewFilter } from '#lib/managers/people-view-filter.svelte.ts';
import { fetchFirstPeoplePage } from '#lib/queries/person.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  // Preload the first pages the page needs for the current view filter. When everything is hidden, nothing is needed.
  if (peopleViewFilter.everything) {
    return;
  }
  await (peopleViewFilter.hideUnnamed
    ? Promise.all([
        fetchFirstPeoplePage(MANAGE_PEOPLE_PARAMS.visible),
        fetchFirstPeoplePage(MANAGE_PEOPLE_PARAMS.hidden),
      ])
    : fetchFirstPeoplePage(MANAGE_PEOPLE_PARAMS.all));
}) satisfies PageLoad;
