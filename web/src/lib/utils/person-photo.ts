import { getAssetMediaUrl } from '#lib/utils.ts';
import { AssetMediaSize, AssetTypeEnum, getFaces, isHttpError, searchAssets, type AssetResponseDto } from '@immich/sdk';

const REQUEST_TIMEOUT_MS = 15_000;
const PREVIEW_ATTEMPT_TIMEOUT_MS = 5000;
const PREVIEW_BUDGET_MS = 20_000;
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

export type PersonPhoto = { src: string; box: FaceBox | null };

export type TransientFailure = 'unauthorized' | 'busy' | 'unreachable';

export type PersonPhotoFailure = TransientFailure | 'no_photo' | 'not_ready';

export type PersonPhotoResult = { photo: PersonPhoto } | { photo: null; failure: PersonPhotoFailure };

export const isTransientFailure = (failure: PersonPhotoFailure): failure is TransientFailure =>
  failure === 'unauthorized' || failure === 'busy' || failure === 'unreachable';

export type ImageLoadOutcome = 'loaded' | 'missing' | 'timeout';

export type ImageLoader = (src: string, timeoutMs: number) => Promise<ImageLoadOutcome>;

export class PersonPhotoLookupError extends Error {
  constructor(
    readonly failure: TransientFailure,
    options?: ErrorOptions,
  ) {
    super(failure, options);
  }
}

export const loadImageWithTimeout: ImageLoader = (src, timeoutMs) =>
  new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(
      () => {
        image.src = '';
        resolve('timeout');
      },
      Math.max(1, timeoutMs),
    );
    image.addEventListener('load', () => {
      clearTimeout(timer);
      resolve('loaded');
    });
    image.addEventListener('error', () => {
      clearTimeout(timer);
      resolve('missing');
    });
    image.src = src;
  });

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

const loadFaceBox = async (assetId: string, personId: string): Promise<FaceBox | null> => {
  try {
    const faces = await getFaces({ id: assetId }, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const face = faces.find((candidate) => candidate.person?.id === personId);
    if (!face) {
      return null;
    }
    return {
      x: face.boundingBoxX1 / face.imageWidth,
      y: face.boundingBoxY1 / face.imageHeight,
      width: (face.boundingBoxX2 - face.boundingBoxX1) / face.imageWidth,
      height: (face.boundingBoxY2 - face.boundingBoxY1) / face.imageHeight,
    };
  } catch {
    return null;
  }
};

type FindOptions = { deep: boolean; loadImage?: ImageLoader; now?: () => number };

export const findPersonPhoto = async (
  personId: string,
  { deep, loadImage = loadImageWithTimeout, now = Date.now }: FindOptions,
): Promise<PersonPhotoResult> => {
  try {
    return await lookUp(personId, { deep, loadImage, now });
  } catch (error) {
    return { photo: null, failure: toFailure(error) };
  }
};

const lookUp = async (
  personId: string,
  { deep, loadImage, now }: Required<FindOptions>,
): Promise<PersonPhotoResult> => {
  const { assets } = await searchAssets(
    { metadataSearchDto: { personIds: [personId], size: deep ? DEEP_CANDIDATES : LIGHT_CANDIDATES } },
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );
  if (assets.items.length === 0) {
    return { photo: null, failure: 'no_photo' };
  }

  let timedOut = false;
  const tryLoad = async (asset: AssetResponseDto, src: string, timeoutMs: number, deadline: number) => {
    const outcome = await loadImage(src, Math.min(timeoutMs, deadline - now()));
    timedOut ||= outcome === 'timeout';
    return outcome === 'loaded' ? { asset, src } : undefined;
  };

  let found: { asset: AssetResponseDto; src: string } | undefined;
  const previewDeadline = now() + PREVIEW_BUDGET_MS;
  for (const asset of assets.items) {
    if (now() > previewDeadline) {
      break;
    }
    const src = getAssetMediaUrl({
      id: asset.id,
      size: AssetMediaSize.Preview,
      cacheKey: asset.thumbhash,
      edited: false,
    });
    found = await tryLoad(asset, src, PREVIEW_ATTEMPT_TIMEOUT_MS, previewDeadline);
    if (found) {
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

  return { photo: { src: found.src, box: await loadFaceBox(found.asset.id, personId) } };
};
