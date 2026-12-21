<script lang="ts">
  import { facePreviewManager, type FacePreviewStatus } from '#lib/managers/face-preview-manager.svelte.ts';
  import { t } from 'svelte-i18n';

  const MAX_WIDTH = 480;
  const MAX_HEIGHT = 360;
  const POINTER_OFFSET = 16;
  const VIEWPORT_MARGIN = 4;

  const statusMessages = {
    loading: 'face_preview_loading',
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
  let loaded = $state<{ src: string; width: number; height: number }>();

  const hovered = $derived(facePreviewManager.hovered);
  const photo = $derived(hovered?.view.photo);
  const status = $derived(hovered?.view.status);
  const size = $derived.by(() => {
    if (!photo || loaded?.src !== photo.src) {
      return;
    }
    const scale = Math.min(MAX_WIDTH / loaded.width, MAX_HEIGHT / loaded.height);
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

  const handleLoad = (image: HTMLImageElement) => {
    if (photo) {
      loaded = { src: photo.src, width: image.naturalWidth, height: image.naturalHeight };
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
          src={photo.src}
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
