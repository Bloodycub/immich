import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import {
  deleteAssets,
  deletePeople,
  getPerson,
  isHttpError,
  searchAssets,
  type BulkIdResponseDto,
  type PeopleResponseDto,
  type PersonResponseDto,
} from '@immich/sdk';
import type { InfiniteData } from '@tanstack/svelte-query';

/** The server accepts at most this many results per search page. */
export const SEARCH_PAGE_SIZE = 1000;
/** Assets are trashed, and people are deleted, in requests of this many ids. */
export const DELETE_BATCH_SIZE = 500;

export type DeletePlan = {
  /** Assets that go to the trash. */
  assetIds: string[];
  /** Assets kept because a named person outside the selection is in them. */
  keptCount: number;
  /** Assets kept because the signed-in user does not own them (shared by a partner). */
  foreignCount: number;
  /** How many of the assets to trash belong to an external library. */
  externalCount: number;
};

export type PeopleBulkDeleteResult = { deletedIds: string[]; trashed: number };

export type DeleteProgress = { stage: 'trash' | 'people'; done: number; total: number };

const isNamed = (person: { name?: string | null }) => !!person.name?.trim();

/** A search can be abandoned although the transport ignores the signal: stop waiting for it as well. */
export const abortable = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise
      .then((value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      })
      .catch((error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error as Error);
      });
  });
};

export const isAbortError = (error: unknown) => error instanceof Error && error.name === 'AbortError';

// A request that gets no answer within `timeoutMs` fails: it is aborted, and the wait for it is dropped too, in case
// nothing along the way reacts to the abort.
export const withTimeout = async <T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> => {
  const request = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`no answer for ${timeoutMs} ms`));
      request.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(request.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

// Finds what deleting `people` would trash.
// One search per person (a personIds filter with several ids means all of them at once), asking for the people of every
// asset in the same answer. An asset is protected when it holds a person with a name who is not being deleted, so
// no second request is needed: the named people are read from the assets themselves. An asset without a people list
// in the answer is protected, never trashed on a guess.
export const collectDeletePlan = async (
  people: Pick<PersonResponseDto, 'id'>[],
  ownerId: string,
  signal?: AbortSignal,
  onProgress?: (assetsSeen: number) => void,
): Promise<DeletePlan> => {
  const selected = new Set(people.map(({ id }) => id));
  const seen = new Set<string>();
  const trash = new Map<string, boolean>();
  let keptCount = 0;
  let foreignCount = 0;

  for (const { id } of people) {
    let page: number | undefined = 1;
    while (page !== undefined) {
      const current: number = page;
      const response = await abortable(
        searchAssets(
          { metadataSearchDto: { personIds: [id], withPeople: true, size: SEARCH_PAGE_SIZE, page: current } },
          { signal },
        ),
        signal,
      );
      for (const asset of response.assets.items) {
        if (seen.has(asset.id)) {
          continue;
        }
        seen.add(asset.id);
        if (asset.ownerId !== ownerId) {
          foreignCount++;
        } else if (!asset.people || asset.people.some((other) => !selected.has(other.id) && isNamed(other))) {
          keptCount++;
        } else {
          trash.set(asset.id, !!asset.libraryId);
        }
      }
      onProgress?.(seen.size);
      const next = Number(response.assets.nextPage);
      page = response.assets.nextPage && next > current ? next : undefined;
    }
  }

  return {
    assetIds: [...trash.keys()],
    keptCount,
    foreignCount,
    externalCount: [...trash.values()].filter(Boolean).length,
  };
};

export class BulkDeleteError extends Error {
  constructor(
    readonly stage: DeleteProgress['stage'],
    /** assets already in the trash */
    readonly trashed: number,
    /** people already deleted */
    readonly deletedIds: string[],
    readonly reason: unknown,
  ) {
    super(reason instanceof Error ? reason.message : String(reason));
  }
}

const chunk = <T>(items: T[]) => {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += DELETE_BATCH_SIZE) {
    chunks.push(items.slice(start, start + DELETE_BATCH_SIZE));
  }
  return chunks;
};

// Moves the assets to the trash (never forced), then deletes the people. The assets go first: once a person is gone,
// nothing finds its assets any more. A failure stops the run and says how far it got.
export const executeBulkDelete = async ({
  assetIds,
  personIds,
  timeoutMs,
  onProgress,
}: {
  assetIds: string[];
  personIds: string[];
  timeoutMs: number;
  onProgress?: (progress: DeleteProgress) => void;
}) => {
  let trashed = 0;
  const deletedIds: string[] = [];
  let stage: DeleteProgress['stage'] = 'trash';

  try {
    onProgress?.({ stage, done: 0, total: assetIds.length });
    for (const ids of chunk(assetIds)) {
      await withTimeout((signal) => deleteAssets({ assetBulkDeleteDto: { ids, force: false } }, { signal }), timeoutMs);
      trashed += ids.length;
      onProgress?.({ stage, done: trashed, total: assetIds.length });
    }

    stage = 'people';
    onProgress?.({ stage, done: 0, total: personIds.length });
    for (const ids of chunk(personIds)) {
      await withTimeout((signal) => deletePeople({ peopleDeleteDto: { ids } }, { signal }), timeoutMs);
      deletedIds.push(...ids);
      onProgress?.({ stage, done: deletedIds.length, total: personIds.length });
    }
  } catch (error) {
    throw new BulkDeleteError(stage, trashed, deletedIds, error);
  }

  return { trashed, deletedIds };
};

/** Takes deleted people out of every cached list, and keeps the totals right. */
export const removeCachedPeople = (removed: PersonResponseDto[]) => {
  if (removed.length === 0) {
    return;
  }
  const ids = new Set(removed.map(({ id }) => id));
  const hiddenCount = removed.filter(({ isHidden }) => isHidden).length;
  const update = (page: PeopleResponseDto): PeopleResponseDto => ({
    ...page,
    people: page.people.filter(({ id }) => !ids.has(id)),
    total: Math.max(0, page.total - removed.length),
    hidden: Math.max(0, page.hidden - hiddenCount),
  });

  queryClient.setQueriesData<PeopleResponseDto>({ queryKey: QueryKeys.peopleList({}) }, (data) => data && update(data));
  queryClient.setQueriesData<InfiniteData<PeopleResponseDto>>(
    { queryKey: QueryKeys.peoplePages({}) },
    (data) => data && { ...data, pages: data.pages.map((page) => update(page)) },
  );
  for (const id of ids) {
    queryClient.removeQueries({ queryKey: QueryKeys.person({ id }) });
  }
  // Pages are numbered, so with people gone from the middle the next page would skip some: the loaded pages are fetched
  // again from the first one. Other views refetch when they are next shown.
  void queryClient.invalidateQueries({ queryKey: QueryKeys.people(), refetchType: 'none' });
  void queryClient.invalidateQueries({ queryKey: QueryKeys.peoplePages({}), refetchType: 'active' });
};

const EXISTENCE_CHECKS_AT_ONCE = 10;

// A delete that got no answer may still have finished on the server, and the server refuses a whole batch when one id in
// it is gone. So before another try, ask which of the people still exist; those that are gone count as deleted.
export const splitExistingPeople = async <T extends Pick<PersonResponseDto, 'id'>>(
  people: T[],
  signal?: AbortSignal,
) => {
  const existing: T[] = [];
  const gone: T[] = [];
  for (let start = 0; start < people.length; start += EXISTENCE_CHECKS_AT_ONCE) {
    const checked = await abortable(
      Promise.all(
        people.slice(start, start + EXISTENCE_CHECKS_AT_ONCE).map(async (person) => {
          try {
            await getPerson({ id: person.id }, { signal });
            return { person, exists: true };
          } catch (error) {
            // a missing person is 404; the access check of the server says 400 for a person that is not there
            if (isHttpError(error) && (error.status === 404 || error.status === 400)) {
              return { person, exists: false };
            }
            throw error;
          }
        }),
      ),
      signal,
    );
    for (const { person, exists } of checked) {
      (exists ? existing : gone).push(person);
    }
  }
  return { existing, gone };
};

// The server merges into the first person the user may merge into, which is not always the one chosen: it drops the
// ones it refuses first. Only the user's own people can be merged; people shared with the user cannot.
export const canMerge = (person: Pick<PersonResponseDto, 'sharedBy'>) => !person.sharedBy?.length;

// The answer of a merge holds the target too. A target that is not a success was refused, and the result is then not
// what was chosen, whatever the sources say. Only the sources count as merged people.
export const summarizeMerge = (results: BulkIdResponseDto[], targetId: string) => {
  const sources = results.filter(({ id }) => id !== targetId);
  return {
    targetMerged: results.some(({ id, success }) => id === targetId && success),
    mergedIds: sources.filter(({ success }) => success).map(({ id }) => id),
    failedIds: sources.filter(({ success }) => !success).map(({ id }) => id),
  };
};
