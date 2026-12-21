import { facePreviewManager } from '#lib/managers/face-preview-manager.svelte.ts';
import type { Attachment } from 'svelte/attachments';

export const facePreview =
  (personId: string): Attachment<HTMLElement> =>
  (element) => {
    const handleEnter = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') {
        facePreviewManager.show(personId, event.clientX, event.clientY);
      }
    };

    const handleMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        return;
      }
      if (facePreviewManager.hovered?.personId === personId) {
        facePreviewManager.move(event.clientX, event.clientY);
      } else {
        facePreviewManager.show(personId, event.clientX, event.clientY);
      }
    };

    const handleLeave = () => facePreviewManager.hideFor(personId);

    element.addEventListener('pointerenter', handleEnter);
    element.addEventListener('pointermove', handleMove, { passive: true });
    element.addEventListener('pointerleave', handleLeave);
    facePreviewManager.observe(element, personId);

    return () => {
      element.removeEventListener('pointerenter', handleEnter);
      element.removeEventListener('pointermove', handleMove);
      element.removeEventListener('pointerleave', handleLeave);
      facePreviewManager.unobserve(element);
      facePreviewManager.hideFor(personId);
    };
  };
