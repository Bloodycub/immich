<script lang="ts">
  import ToolbarCheckbox from '#lib/components/faces-page/ToolbarCheckbox.svelte';
  import { facePreviewManager } from '#lib/managers/face-preview-manager.svelte.ts';
  import { t } from 'svelte-i18n';
</script>

{#if facePreviewManager.supported}
  <ToolbarCheckbox
    label={$t('face_preview')}
    checked={facePreviewManager.enabled}
    onCheckedChange={(checked) => (facePreviewManager.enabled = checked)}
  />
{/if}
