import { facePreviewManager } from '#lib/managers/face-preview-manager.svelte.ts';
import type { Attachment } from 'svelte/attachments';

export const facePreview =
  (personId: string): Attachment<HTMLElement> =>
  (element) => {
    element.dataset.personId = personId;
    facePreviewManager.observe(element, personId);

    return () => {
      delete element.dataset.personId;
      facePreviewManager.unobserve(element);
      facePreviewManager.hideFor(personId);
    };
  };
