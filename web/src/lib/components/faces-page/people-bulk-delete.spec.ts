import {
  BulkDeleteError,
  canMerge,
  collectDeletePlan,
  executeBulkDelete,
  removeCachedPeople,
  splitExistingPeople,
  summarizeMerge,
  withTimeout,
} from '#lib/components/faces-page/people-bulk-delete.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getAllPeoplePagesQuery } from '#lib/queries/person.query.ts';
import { adminUserId } from '#test/common/factories.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import type { Mock } from '#test/unit/mocks/mock.ts';
import type { AssetResponseDto, PersonResponseDto } from '@immich/sdk';
import { expect } from 'vitest';

type Api = Mock['api'];

const respondWith = (assetsByPerson: Record<string, AssetResponseDto[]>) => (api: Api) =>
  api.on({
    searchAssets: ({ body }) => {
      const [id] = body.personIds ?? [];
      const all = assetsByPerson[id] ?? [];
      const { page = 1, size = 250 } = body;
      const items = all.slice((page - 1) * size, page * size);
      return {
        json: {
          assets: {
            count: items.length,
            items,
            nextPage: all.length > page * size ? String(page + 1) : null,
            nextCursor: null,
          },
        },
      };
    },
  });

const asset = (people: PersonResponseDto[], overrides: Partial<AssetResponseDto> = {}) =>
  factory.asset({ people, ...overrides });

describe('collectDeletePlan', () => {
  test('keeps an asset a named person outside the selection is in', async ({ api }) => {
    const junk = factory.person({ name: '' });
    const nina = factory.person({ name: 'Nina' });
    const alone = asset([junk]);
    const withNina = asset([junk, nina]);
    respondWith({ [junk.id]: [alone, withNina] })(api);

    const plan = await collectDeletePlan([junk], adminUserId);

    expect(plan.assetIds).toEqual([alone.id]);
    expect(plan.keptCount).toBe(1);
    expect(api.searchAssets.calls[0]).toEqual({
      body: { personIds: [junk.id], withPeople: true, size: 1000, page: 1 },
    });
  });

  test('a named person inside the selection does not protect the asset', async ({ api }) => {
    const junk = factory.person({ name: '' });
    const marie = factory.person({ name: 'Marie' });
    const both = asset([junk, marie]);
    respondWith({ [junk.id]: [both], [marie.id]: [both] })(api);

    const plan = await collectDeletePlan([junk, marie], adminUserId);

    expect(plan.assetIds).toEqual([both.id]);
    expect(plan.keptCount).toBe(0);
  });

  test('a person whose name is only whitespace, or unnamed, does not protect', async ({ api }) => {
    const junk = factory.person({ name: '' });
    const blank = factory.person({ name: ' '.repeat(3) });
    const other = factory.person({ name: '' });
    const shared = asset([junk, blank, other]);
    respondWith({ [junk.id]: [shared] })(api);

    const plan = await collectDeletePlan([junk], adminUserId);

    expect(plan.assetIds).toEqual([shared.id]);
  });

  test('an asset of two selected people is counted once', async ({ api }) => {
    const a = factory.person({ name: '' });
    const b = factory.person({ name: '' });
    const both = asset([a, b]);
    respondWith({ [a.id]: [both], [b.id]: [both, asset([b])] })(api);

    const plan = await collectDeletePlan([a, b], adminUserId);

    expect(plan.assetIds).toHaveLength(2);
    expect(plan.assetIds.filter((id) => id === both.id)).toHaveLength(1);
  });

  test('reads every search page of a person, at the largest size', async ({ api }) => {
    const junk = factory.person({ name: '' });
    const assets = Array.from({ length: 2300 }, () => asset([junk]));
    respondWith({ [junk.id]: assets })(api);

    const plan = await collectDeletePlan([junk], adminUserId);

    expect(plan.assetIds).toHaveLength(2300);
    expect(api.searchAssets.calls.map((call) => [call.body.page, call.body.size])).toEqual([
      [1, 1000],
      [2, 1000],
      [3, 1000],
    ]);
  });

  test('never trashes what another user owns, or what has no people list', async ({ api }) => {
    const junk = factory.person({ name: '' });
    const partners = asset([junk], { ownerId: crypto.randomUUID() });
    const unknown = factory.asset();
    delete unknown.people;
    const external = asset([junk], { libraryId: crypto.randomUUID() });
    respondWith({ [junk.id]: [partners, unknown, external] })(api);

    const plan = await collectDeletePlan([junk], adminUserId);

    expect(plan).toEqual({ assetIds: [external.id], keptCount: 1, foreignCount: 1, externalCount: 1 });
  });

  test('stops waiting when cancelled, although the answer never comes', async ({ api }) => {
    const junk = factory.person({ name: '' });
    let release = () => {};
    const stalled = new Promise<void>((resolve) => (release = resolve));
    api.on({
      searchAssets: async () => {
        await stalled;
        return { json: { assets: { count: 0, items: [], nextPage: null, nextCursor: null } } };
      },
    });
    const controller = new AbortController();

    const plan = collectDeletePlan([junk], adminUserId, controller.signal);
    controller.abort();

    await expect(plan).rejects.toMatchObject({ name: 'AbortError' });
    release();
  });
});

describe('executeBulkDelete', () => {
  const ids = (count: number) => Array.from({ length: count }, () => crypto.randomUUID());

  test('trashes in batches of 500 without force, then deletes the people', async ({ api }) => {
    const order: string[] = [];
    api.on({
      deleteAssets: () => {
        order.push('assets');
        return { status: 204 };
      },
      deletePeople: () => {
        order.push('people');
        return { status: 204 };
      },
    });
    const assetIds = ids(1203);
    const personIds = ids(3);
    const progress: string[] = [];

    const result = await executeBulkDelete({
      assetIds,
      personIds,
      timeoutMs: 5000,
      onProgress: ({ stage, done, total }) => {
        progress.push(`${stage} ${done}/${total}`);
      },
    });

    expect(result).toEqual({ trashed: 1203, deletedIds: personIds });
    for (const [start, end] of [
      [0, 500],
      [500, 1000],
      [1000, 1203],
    ]) {
      expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: assetIds.slice(start, end), force: false } });
    }
    expect(api.deleteAssets.calls).toHaveLength(3);
    expect(api.deleteAssets.calls.every((call) => call.body.force === false)).toBe(true);
    expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: personIds } });
    expect(order).toEqual(['assets', 'assets', 'assets', 'people']);
    expect(progress).toEqual([
      'trash 0/1203',
      'trash 500/1203',
      'trash 1000/1203',
      'trash 1203/1203',
      'people 0/3',
      'people 3/3',
    ]);
  });

  test('a failing batch stops the run and says how far it got', async ({ api }) => {
    let calls = 0;
    api.on({
      deleteAssets: () =>
        ++calls === 2 ? { status: 500, json: { message: 'boom', statusCode: 500 } } : { status: 204 },
    });
    const assetIds = ids(1200);

    const failure = await executeBulkDelete({ assetIds, personIds: ids(2), timeoutMs: 5000 }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(BulkDeleteError);
    expect(failure).toMatchObject({ stage: 'trash', trashed: 500, deletedIds: [] });
    expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: assetIds.slice(0, 500), force: false } });
    expect(api.deleteAssets).toHaveBeenCalledWith({ body: { ids: assetIds.slice(500, 1000), force: false } });
    expect(api.deleteAssets.calls).toHaveLength(2);
    expect(api.deletePeople.calls).toHaveLength(0);
  });

  test('deletes people alone when no asset is to be trashed', async ({ api }) => {
    api.on({ deletePeople: () => ({ status: 204 }) });
    const personIds = ids(2);

    await executeBulkDelete({ assetIds: [], personIds, timeoutMs: 5000 });

    expect(api.deleteAssets.calls).toHaveLength(0);
    expect(api.deletePeople).toHaveBeenCalledWith({ body: { ids: personIds } });
  });
});

describe('withTimeout', () => {
  test('fails a request that gets no answer, and aborts it', async () => {
    let signal: AbortSignal | undefined;

    const result = withTimeout((requestSignal) => {
      signal = requestSignal;
      return new Promise<never>(() => {});
    }, 20);

    await expect(result).rejects.toThrow('no answer for 20 ms');
    expect(signal?.aborted).toBe(true);
  });

  test('returns the answer of a request in time', async () => {
    await expect(withTimeout(() => Promise.resolve('ok'), 1000)).resolves.toBe('ok');
  });
});

describe('removeCachedPeople', () => {
  test('takes the people out of the cached pages and keeps the totals right', async ({ data, api }) => {
    const [a, b, c] = [
      factory.person({ name: 'A' }),
      factory.person({ name: 'B', isHidden: true }),
      factory.person({ name: 'C' }),
    ];
    data.addPeople([a, b, c]);
    const params = { withHidden: true } as const;
    await queryClient.fetchInfiniteQuery(getAllPeoplePagesQuery(params));

    removeCachedPeople([a, b]);

    const cached = queryClient.getQueryData(getAllPeoplePagesQuery(params).queryKey);
    expect(cached?.pages[0].people.map(({ id }) => id)).toEqual([c.id]);
    expect(cached?.pages[0].total).toBe(1);
    expect(cached?.pages[0].hidden).toBe(0);
    expect(api.getAllPeople.calls).toHaveLength(1);
  });
});

describe('summarizeMerge', () => {
  test('counts only the sources, not the target the server answers with', () => {
    const result = summarizeMerge(
      [
        { id: 'target', success: true },
        { id: 'a', success: true },
        { id: 'b', success: true },
        { id: 'c', success: false },
      ],
      'target',
    );

    expect(result).toEqual({ targetMerged: true, mergedIds: ['a', 'b'], failedIds: ['c'] });
  });

  test('a target that was refused, or is missing from the answer, is not merged', () => {
    const refused = summarizeMerge(
      [
        { id: 'target', success: false },
        { id: 'a', success: true },
      ],
      'target',
    );
    const missing = summarizeMerge([{ id: 'a', success: true }], 'target');

    expect(refused.targetMerged).toBe(false);
    expect(missing.targetMerged).toBe(false);
  });
});

describe('splitExistingPeople', () => {
  test('tells the people still there from the ones the server no longer has', async ({ data }) => {
    const [here, gone] = [factory.person({ name: 'Here' }), factory.person({ name: 'Gone' })];
    data.addPeople(here);

    const result = await splitExistingPeople([here, gone]);

    expect(result.existing).toEqual([here]);
    expect(result.gone).toEqual([gone]);
  });

  test('a failure that does not mean gone is not taken for it', async ({ api }) => {
    api.on({ getPerson: () => ({ status: 500, json: { message: 'boom', statusCode: 500 } }) });

    await expect(splitExistingPeople([factory.person()])).rejects.toBeDefined();
  });
});

describe('canMerge', () => {
  test('a person shared with the user cannot be merged', () => {
    const shared = factory.person({ sharedBy: [{ id: crypto.randomUUID() } as never] });

    expect(canMerge(shared)).toBe(false);
    expect(canMerge(factory.person())).toBe(true);
  });
});
