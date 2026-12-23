import { getAssetMediaUrl } from '#lib/utils.ts';
import { AssetMediaSize, AssetTypeEnum, getFaces, isHttpError, searchAssets, type AssetResponseDto } from '@immich/sdk';

const REQUEST_TIMEOUT_MS = 15_000;
const PROBE_ATTEMPT_TIMEOUT_MS = 5000;
const PROBE_BUDGET_MS = 20_000;
const ORIGINAL_BUDGET_MS = 15_000;
const LIGHT_CANDIDATES = 3;
const DEEP_CANDIDATES = 10;
const ORIGINAL_CANDIDATES = 3;
const BROWSER_VIEWABLE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

export type FaceBox = { x: number; y: number; width: number; height: number };

// thumbnailSrc is the small image already known to load; src (the large one) is only fetched when shown
export type PersonPhoto = { src: string; thumbnailSrc?: string; box: FaceBox | null };

export type TransientFailure = 'unauthorized' | 'busy' | 'unreachable';

export type PersonPhotoFailure = TransientFailure | 'no_photo' | 'not_ready';

export type PersonPhotoResult = { photo: PersonPhoto } | { photo: null; failure: PersonPhotoFailure };

export const isTransientFailure = (failure: PersonPhotoFailure): failure is TransientFailure =>
  failure === 'unauthorized' || failure === 'busy' || failure === 'unreachable';

export type ImageLoadOutcome = 'loaded' | 'missing' | 'timeout';

export type ImageLoader = (src: string, timeoutMs: number, signal?: AbortSignal) => Promise<ImageLoadOutcome>;

export class PersonPhotoLookupError extends Error {
  constructor(
    readonly failure: TransientFailure,
    options?: ErrorOptions,
  ) {
    super(failure, options);
  }
}

export const loadImageWithTimeout: ImageLoader = (src, timeoutMs, signal) =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve('missing');
      return;
    }
    const image = new Image();
    const finish = (outcome: ImageLoadOutcome) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(outcome);
    };
    const onAbort = () => {
      image.src = '';
      finish('missing');
    };
    const timer = setTimeout(
      () => {
        image.src = '';
        finish('timeout');
      },
      Math.max(1, timeoutMs),
    );
    image.addEventListener('load', () => finish('loaded'));
    image.addEventListener('error', () => finish('missing'));
    signal?.addEventListener('abort', onAbort, { once: true });
    image.src = src;
  });

const requestSignal = (signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS);

const toFailure = (error: unknown): TransientFailure => {
  if (error instanceof PersonPhotoLookupError) {
    return error.failure;
  }
  if (isHttpError(error) && error.status === 401) {
    return 'unauthorized';
  }
  if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return 'busy';
  }
  return 'unreachable';
};

const isViewableOriginal = (asset: AssetResponseDto) =>
  asset.type === AssetTypeEnum.Image && BROWSER_VIEWABLE_MIME_TYPES.has(asset.originalMimeType ?? '');

const loadFaceBox = async (assetId: string, personId: string, signal?: AbortSignal): Promise<FaceBox | null> => {
  try {
    const faces = await getFaces({ id: assetId }, { signal: requestSignal(signal) });
    const face = faces.find((candidate) => candidate.person?.id === personId);
    // faces without recorded dimensions (0/missing) would turn the fractions into NaN/Infinity styles
    if (!face || !face.imageWidth || !face.imageHeight) {
      return null;
    }
    return {
      x: face.boundingBoxX1 / face.imageWidth,
      y: face.boundingBoxY1 / face.imageHeight,
      width: (face.boundingBoxX2 - face.boundingBoxX1) / face.imageWidth,
      height: (face.boundingBoxY2 - face.boundingBoxY1) / face.imageHeight,
    };
  } catch (error) {
    // an abort must not be cached as "photo without a box"
    if (signal?.aborted) {
      throw error;
    }
    return null;
  }
};

type FindOptions = { deep: boolean; signal?: AbortSignal; loadImage?: ImageLoader; now?: () => number };

export const findPersonPhoto = async (
  personId: string,
  { deep, signal, loadImage = loadImageWithTimeout, now = Date.now }: FindOptions,
): Promise<PersonPhotoResult> => {
  try {
    return await lookUp(personId, { deep, signal, loadImage, now });
  } catch (error) {
    // the caller gave up on purpose; that is not a server failure
    if (signal?.aborted) {
      throw error;
    }
    return { photo: null, failure: toFailure(error) };
  }
};

const lookUp = async (
  personId: string,
  { deep, signal, loadImage, now }: FindOptions & Required<Pick<FindOptions, 'loadImage' | 'now'>>,
): Promise<PersonPhotoResult> => {
  const { assets } = await searchAssets(
    { metadataSearchDto: { personIds: [personId], size: deep ? DEEP_CANDIDATES : LIGHT_CANDIDATES } },
    { signal: requestSignal(signal) },
  );
  if (assets.items.length === 0) {
    return { photo: null, failure: 'no_photo' };
  }

  let timedOut = false;
  const tryLoad = async (asset: AssetResponseDto, src: string, timeoutMs: number, deadline: number) => {
    const outcome = await loadImage(src, Math.min(timeoutMs, deadline - now()), signal);
    signal?.throwIfAborted();
    timedOut ||= outcome === 'timeout';
    return outcome === 'loaded' ? { asset, src } : undefined;
  };

  let found: { asset: AssetResponseDto; src: string; thumbnailSrc?: string } | undefined;
  // Probe with the small thumbnail only; the large preview is left for the popup to fetch on hover
  const probeDeadline = now() + PROBE_BUDGET_MS;
  for (const asset of assets.items) {
    if (now() > probeDeadline) {
      break;
    }
    const mediaUrl = (size: AssetMediaSize) =>
      getAssetMediaUrl({ id: asset.id, size, cacheKey: asset.thumbhash, edited: false });
    const thumbnailSrc = mediaUrl(AssetMediaSize.Thumbnail);
    if (await tryLoad(asset, thumbnailSrc, PROBE_ATTEMPT_TIMEOUT_MS, probeDeadline)) {
      found = { asset, src: mediaUrl(AssetMediaSize.Preview), thumbnailSrc };
      break;
    }
  }

  if (!found && deep) {
    const originalDeadline = now() + ORIGINAL_BUDGET_MS;
    for (const asset of assets.items.filter((item) => isViewableOriginal(item)).slice(0, ORIGINAL_CANDIDATES)) {
      if (now() > originalDeadline) {
        break;
      }
      const src = getAssetMediaUrl({ id: asset.id, size: 'original', cacheKey: asset.thumbhash, edited: false });
      found = await tryLoad(asset, src, REQUEST_TIMEOUT_MS, originalDeadline);
      if (found) {
        break;
      }
    }
  }

  if (!found) {
    if (timedOut) {
      throw new PersonPhotoLookupError('busy');
    }
    return { photo: null, failure: 'not_ready' };
  }

  return {
    photo: {
      src: found.src,
      thumbnailSrc: found.thumbnailSrc,
      box: await loadFaceBox(found.asset.id, personId, signal),
    },
  };
};
