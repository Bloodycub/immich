import PersonPhotoPreview from '#lib/components/faces-page/PersonPhotoPreview.svelte';
import { facePreviewManager } from '#lib/managers/face-preview-manager.svelte.ts';
import type { PersonPhoto } from '#lib/utils/person-photo.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const svg = (width: number, height: number) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`)}`;

const photo: PersonPhoto = {
  thumbnailSrc: svg(40, 20),
  src: svg(400, 200),
  box: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
};

describe('PersonPhotoPreview', () => {
  afterEach(() => {
    facePreviewManager.hide();
  });

  it('reveals the image and face box after load, then swaps the thumbnail for the preview', async () => {
    // A viewport large enough for the largest preview.
    await page.viewport(800, 700);
    await render(PersonPhotoPreview);
    facePreviewManager.hovered = { personId: 'person-1', x: 10, y: 10, view: { photo } };

    const popup = page.getByRole('tooltip');
    await expect.element(popup).toBeInTheDocument();
    await expect.poll(() => popup.element().querySelector('img')?.getAttribute('src')).toBe(photo.src);

    // The loading text goes away once the image size is known, and the face box is drawn over the image.
    await expect.element(popup.getByText('loading')).not.toBeInTheDocument();
    await expect.poll(() => popup.element().querySelector('.border-yellow-400')).not.toBeNull();
    expect(popup.element().querySelector('img')?.style.width).toBe('480px');
  });

  it('fits the image into a window narrower than the largest preview', async () => {
    const original = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(300, 700);
    try {
      await render(PersonPhotoPreview);
      facePreviewManager.hovered = { personId: 'person-1', x: 10, y: 10, view: { photo } };

      const popup = page.getByRole('tooltip');
      await expect.poll(() => popup.element().querySelector('img')?.style.width).toBe('280px');
      // The popup adds 12 px of padding and keeps a 4 px margin to each window edge (2 x 4 = 8 px).
      expect(Number.parseInt(popup.element().querySelector('img')!.style.width) + 12 + 8).toBeLessThanOrEqual(
        window.innerWidth,
      );
    } finally {
      await page.viewport(original.width, original.height);
    }
  });
});
