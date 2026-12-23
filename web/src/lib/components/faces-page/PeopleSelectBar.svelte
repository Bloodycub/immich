<script lang="ts">
  import ControlAppBar from '#lib/components/shared-components/ControlAppBar.svelte';
  import { Button } from '@immich/ui';
  import { mdiDeleteOutline, mdiMerge } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    count: number;
    /** Tooltip that explains why Delete is disabled. */
    deleteBlockedReason?: string;
    onMerge: () => void;
    onDelete: () => void;
    onCancel: () => void;
  };

  let { count, deleteBlockedReason, onMerge, onDelete, onCancel }: Props = $props();
</script>

<ControlAppBar onClose={onCancel}>
  {#snippet leading()}
    <div class="font-medium text-primary">
      <p class="block sm:hidden">{count}</p>
      <p class="hidden sm:block">{$t('selected_count', { values: { count } })}</p>
    </div>
  {/snippet}
  {#snippet trailing()}
    <Button leadingIcon={mdiMerge} size="small" shape="round" onclick={onMerge}>
      {$t('merge')}
    </Button>
    <Button
      leadingIcon={mdiDeleteOutline}
      size="small"
      shape="round"
      color="danger"
      title={deleteBlockedReason}
      disabled={!!deleteBlockedReason}
      onclick={onDelete}
    >
      {$t('delete')}
    </Button>
    <Button size="small" shape="round" variant="ghost" color="secondary" onclick={onCancel}>
      {$t('cancel')}
    </Button>
  {/snippet}
</ControlAppBar>
