<script lang="ts">
  import { facePreviewManager, type FacePreviewStatus } from '#lib/managers/face-preview-manager.svelte.ts';
  import type { PersonPhoto } from '#lib/utils/person-photo.ts';
  import { t } from 'svelte-i18n';

  // Largest size of the photo inside the popup, in pixels
  const MAX_WIDTH = 480;
  const MAX_HEIGHT = 360;
  // Gap between the mouse pointer and the popup
  const POINTER_OFFSET = 16;
  // Smallest gap kept between the popup and the edges of the window
  const VIEWPORT_MARGIN = 4;
  // Padding around the photo inside the popup: the p-1.5 class is 6 px on each side, so 12 px in total
  const POPUP_PADDING = 12;

  const statusMessages = {
    loading: 'loading',
    photo_failed: 'face_preview_photo_failed',
    no_photo: 'face_preview_no_photo',
    not_ready: 'face_preview_not_ready',
    unauthorized: 'face_preview_not_signed_in',
    busy: 'face_preview_busy',
    unreachable: 'face_preview_server_unreachable',
  } as const satisfies Record<FacePreviewStatus, string>;

  let innerWidth = $state(0);
  let innerHeight = $state(0);
  let popupWidth = $state(0);
  let popupHeight = $state(0);
  let loaded = $state.raw<{ photo: PersonPhoto; width: number; height: number }>();
  let previewReady = $state.raw<PersonPhoto>();

  const hovered = $derived(facePreviewManager.hovered);
  const photo = $derived(hovered?.view.photo);
  const status = $derived(hovered?.view.status);
  // Which image the popup shows. The small thumbnail is usually cached already, so it appears at once and the popup is
  // never empty. The larger preview downloads in the background (see the effect below) and replaces the thumbnail as
  // soon as it has finished loading (previewReady). Photos without a thumbnail show the preview directly.
  const shownSrc = $derived(photo && (photo.thumbnailSrc && previewReady !== photo ? photo.thumbnailSrc : photo.src));
  const size = $derived.by(() => {
    if (!photo || loaded?.photo !== photo) {
      return;
    }
    // Shrink the photo, keeping its shape, so it is at most MAX_WIDTH x MAX_HEIGHT and the whole popup (photo, padding
    // and the margin to each window edge) still fits in a small browser window. innerWidth/innerHeight are 0 until the
    // window has been measured; until then only the MAX_ limits apply. Math.max(…, 1) keeps the scale positive in a
    // window too small for any photo.
    const maxWidth = innerWidth > 0 ? Math.min(MAX_WIDTH, innerWidth - 2 * VIEWPORT_MARGIN - POPUP_PADDING) : MAX_WIDTH;
    const maxHeight =
      innerHeight > 0 ? Math.min(MAX_HEIGHT, innerHeight - 2 * VIEWPORT_MARGIN - POPUP_PADDING) : MAX_HEIGHT;
    const scale = Math.min(Math.max(maxWidth, 1) / loaded.width, Math.max(maxHeight, 1) / loaded.height);
    return { width: Math.round(loaded.width * scale), height: Math.round(loaded.height * scale) };
  });

  const position = $derived.by(() => {
    if (!hovered) {
      return;
    }
    let left = hovered.x + POINTER_OFFSET;
    let top = hovered.y + POINTER_OFFSET;
    if (left + popupWidth > innerWidth - VIEWPORT_MARGIN) {
      left = Math.max(VIEWPORT_MARGIN, hovered.x - popupWidth - POINTER_OFFSET);
    }
    if (top + popupHeight > innerHeight - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, innerHeight - popupHeight - VIEWPORT_MARGIN);
    }
    return { left, top };
  });

  // Download the larger preview only while the face is hovered. Clearing the image source on cleanup cancels the
  // download when the hover ends.
  $effect(() => {
    const current = photo;
    if (!current?.thumbnailSrc) {
      return;
    }
    const image = new Image();
    image.addEventListener('load', () => (previewReady = current));
    image.src = current.src;
    return () => {
      image.src = '';
    };
  });

  const handleLoad = (image: HTMLImageElement) => {
    if (photo && loaded?.photo !== photo) {
      loaded = { photo, width: image.naturalWidth, height: image.naturalHeight };
    }
  };

  const handleError = () => {
    if (hovered && photo) {
      facePreviewManager.reportPhotoFailed(hovered.personId, photo);
    }
  };
</script>

<svelte:window
  bind:innerWidth
  bind:innerHeight
  onkeydowncapture={(event) => facePreviewManager.handleKeydown(event)}
  onscrollcapture={() => facePreviewManager.hide()}
  onblur={() => facePreviewManager.hide()}
/>
<svelte:document
  onpointermove={(event) => facePreviewManager.handlePointerMove(event)}
  onpointerout={(event) => facePreviewManager.handlePointerOut(event)}
  onvisibilitychange={() => document.hidden && facePreviewManager.hide()}
/>

{#if hovered && position}
  <div
    class="pointer-events-none fixed top-0 left-0 z-70 rounded-xl bg-black p-1.5 shadow-2xl will-change-transform"
    style:transform="translate({position.left}px, {position.top}px)"
    bind:offsetWidth={popupWidth}
    bind:offsetHeight={popupHeight}
    role="tooltip"
  >
    {#if photo}
      <div class="relative overflow-hidden rounded-md leading-none" class:hidden={!size}>
        <img
          src={shownSrc}
          alt=""
          class="block"
          style:width={size ? `${size.width}px` : undefined}
          style:height={size ? `${size.height}px` : undefined}
          onload={(event) => handleLoad(event.currentTarget as HTMLImageElement)}
          onerror={handleError}
        />
        {#if size && photo.box}
          <div
            class="absolute rounded-sm border-3 border-yellow-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
            style:left="{photo.box.x * 100}%"
            style:top="{photo.box.y * 100}%"
            style:width="{photo.box.width * 100}%"
            style:height="{photo.box.height * 100}%"
          ></div>
        {/if}
      </div>
      {#if !size}
        <div class="p-2 text-xs text-gray-300">{$t(statusMessages.loading)}</div>
      {/if}
    {:else if status}
      <div class="p-2 text-xs text-gray-300">{$t(statusMessages[status])}</div>
    {/if}
  </div>
{/if}
