import {
  findPersonPhoto,
  isTransientFailure,
  loadImageWithTimeout,
  type ImageLoader,
} from '#lib/utils/person-photo.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { describe, expect, vi } from 'vitest';

const searchResult = (items: ReturnType<typeof factory.asset>[]) => ({
  json: { assets: { count: items.length, items, nextCursor: null, nextPage: null } },
});

const loaderFor =
  (outcomes: (src: string) => 'loaded' | 'missing' | 'timeout'): ImageLoader =>
  (src) =>
    Promise.resolve(outcomes(src));

describe('findPersonPhoto', () => {
  test('returns the first loadable preview with the face box as fractions of the photo', async ({ api }) => {
    const person = factory.person();
    const assets = [factory.asset(), factory.asset()];
    api.on({
      searchAssets: () => searchResult(assets),
      getFaces: () => ({ json: [factory.face({ person })] }),
    });

    const result = await findPersonPhoto(person.id, {
      deep: false,
      loadImage: loaderFor((src) => (src.includes(assets[0].id) ? 'missing' : 'loaded')),
    });

    expect(result.photo?.src).toContain(`/assets/${assets[1].id}/thumbnail`);
    expect(result.photo?.src).toContain('size=preview');
    expect(result.photo?.src).toContain('edited=false');
    expect(result.photo?.thumbnailSrc).toContain(`/assets/${assets[1].id}/thumbnail`);
    expect(result.photo?.thumbnailSrc).toContain('size=thumbnail');
    expect(result.photo?.box).toEqual({ x: 0.25, y: 800 / 3000, width: 0.15, height: 700 / 3000 });
  });

  test('only loads thumbnails while looking up, never the large preview', async ({ api }) => {
    const person = factory.person();
    api.on({ searchAssets: () => searchResult([factory.asset()]), getFaces: () => ({ json: [] }) });
    const loaded: string[] = [];
    const loadImage: ImageLoader = (src) => {
      loaded.push(src);
      return Promise.resolve('loaded');
    };

    await findPersonPhoto(person.id, { deep: false, loadImage });

    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toContain('size=thumbnail');
  });

  test('rejects instead of reporting a failure when the caller aborts', async ({ api }) => {
    api.on({ searchAssets: () => searchResult([factory.asset()]), getFaces: () => ({ json: [] }) });
    const controller = new AbortController();
    const loadImage: ImageLoader = (_src, _timeout, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () => resolve('missing'));
        controller.abort();
      });

    await expect(
      findPersonPhoto(factory.person().id, { deep: true, signal: controller.signal, loadImage }),
    ).rejects.toThrow();
  });

  test('looks at 3 candidate assets for a light lookup and 10 for a deep one', async ({ api }) => {
    const person = factory.person();
    api.on({ searchAssets: () => searchResult([]) });

    await findPersonPhoto(person.id, { deep: false });
    await findPersonPhoto(person.id, { deep: true });

    expect(api.searchAssets).toHaveBeenCalledWith({ body: { personIds: [person.id], size: 3 } });
    expect(api.searchAssets).toHaveBeenCalledWith({ body: { personIds: [person.id], size: 10 } });
  });

  test('reports no photo when the person has no assets', async ({ api }) => {
    api.on({ searchAssets: () => searchResult([]) });

    const result = await findPersonPhoto(factory.person().id, { deep: true });

    expect(result).toEqual({ photo: null, failure: 'no_photo' });
  });

  test('still shows the photo without a box when the faces request fails', async ({ api }) => {
    const asset = factory.asset();
    api.on({
      searchAssets: () => searchResult([asset]),
      getFaces: () => ({ status: 500, json: { message: 'boom' } }),
    });

    const result = await findPersonPhoto(factory.person().id, { deep: false, loadImage: loaderFor(() => 'loaded') });

    expect(result.photo?.box).toBeNull();
  });

  for (const size of [
    { imageWidth: 0, imageHeight: 3000 },
    { imageWidth: 4000, imageHeight: 0 },
  ]) {
    test(`shows the photo without a box when the face has no usable dimensions ${JSON.stringify(size)}`, async ({
      api,
    }) => {
      const asset = factory.asset();
      const person = factory.person();
      api.on({
        searchAssets: () => searchResult([asset]),
        getFaces: () => ({ json: [factory.face({ person, ...size })] }),
      });

      const result = await findPersonPhoto(person.id, { deep: false, loadImage: loaderFor(() => 'loaded') });

      expect(result.photo?.src).toBeTruthy();
      expect(result.photo?.box).toBeNull();
    });
  }

  test('falls back to a browser-viewable original on a deep lookup only', async ({ api }) => {
    const heic = factory.asset({ originalMimeType: 'image/heic' });
    const jpeg = factory.asset({ originalMimeType: 'image/jpeg' });
    const video = factory.asset({ type: AssetTypeEnum.Video, originalMimeType: 'video/mp4' });
    api.on({ searchAssets: () => searchResult([heic, video, jpeg]), getFaces: () => ({ json: [] }) });
    const loadImage = loaderFor((src) => (src.includes('/original') ? 'loaded' : 'missing'));
    const personId = factory.person().id;

    const light = await findPersonPhoto(personId, { deep: false, loadImage });
    const deep = await findPersonPhoto(personId, { deep: true, loadImage });

    expect(light).toEqual({ photo: null, failure: 'not_ready' });
    expect(deep.photo?.src).toContain(`/assets/${jpeg.id}/original`);
    expect(deep.photo?.src).toContain('edited=false');
  });

  test('reports not ready when no preview exists and no original is viewable', async ({ api }) => {
    api.on({ searchAssets: () => searchResult([factory.asset({ originalMimeType: 'image/heic' })]) });

    const result = await findPersonPhoto(factory.person().id, { deep: true, loadImage: loaderFor(() => 'missing') });

    expect(result).toEqual({ photo: null, failure: 'not_ready' });
  });

  test('treats timeouts as a busy server instead of a missing photo', async ({ api }) => {
    api.on({ searchAssets: () => searchResult([factory.asset()]) });

    const result = await findPersonPhoto(factory.person().id, { deep: true, loadImage: loaderFor(() => 'timeout') });

    expect(result).toEqual({ photo: null, failure: 'busy' });
  });

  test('stops trying previews once the time budget is spent', async ({ api }) => {
    const assets = [factory.asset(), factory.asset(), factory.asset()];
    api.on({ searchAssets: () => searchResult(assets) });
    let clock = 0;
    const attempted: string[] = [];
    const loadImage: ImageLoader = (src) => {
      attempted.push(src);
      clock += 30_000;
      return Promise.resolve('missing');
    };

    await findPersonPhoto(factory.person().id, { deep: false, loadImage, now: () => clock });

    expect(attempted).toHaveLength(1);
  });

  test('maps request errors to failures', async ({ api }) => {
    const personId = factory.person().id;

    api.on({ searchAssets: () => ({ status: 401, json: { message: 'Unauthorized', statusCode: 401 } }) });
    expect(await findPersonPhoto(personId, { deep: true })).toEqual({ photo: null, failure: 'unauthorized' });

    api.on({ searchAssets: () => ({ status: 502, json: { message: 'Bad gateway', statusCode: 502 } }) });
    expect(await findPersonPhoto(personId, { deep: true })).toEqual({ photo: null, failure: 'unreachable' });
  });
});

describe('loadImageWithTimeout', () => {
  test('does not start loading when already aborted', async () => {
    const image = vi.spyOn(globalThis, 'Image');

    const outcome = await loadImageWithTimeout('photo.jpg', 5000, AbortSignal.abort());

    expect(outcome).toBe('missing');
    expect(image).not.toHaveBeenCalled();
    image.mockRestore();
  });
});

describe('isTransientFailure', () => {
  test('only server-side failures are transient', () => {
    expect(['unauthorized', 'busy', 'unreachable'].every((f) => isTransientFailure(f as never))).toBe(true);
    expect(isTransientFailure('no_photo')).toBe(false);
    expect(isTransientFailure('not_ready')).toBe(false);
  });
});
