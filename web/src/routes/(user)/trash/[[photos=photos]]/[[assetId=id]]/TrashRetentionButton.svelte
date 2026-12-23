<script lang="ts">
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import TrashRetentionModal from '#lib/modals/TrashRetentionModal.svelte';
  import { createAdminConfigField } from '#lib/queries/config-admin.query.ts';
  import { ConfigSource } from '@immich/sdk';
  import { IconButton, modalManager } from '@immich/ui';
  import { mdiCogOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    days: number;
  };

  let { days }: Props = $props();

  const isAdmin = $derived(authManager.authenticated && authManager.user.isAdmin);
  const daysField = createAdminConfigField(() => (isAdmin ? 'trash.days' : undefined));

  const lockedReason = $derived.by(() => {
    if (!daysField.isLocked) {
      return;
    }

    return daysField.field?.sources.at(-1)?.source === ConfigSource.Env
      ? $t('admin.config_set_by_env')
      : $t('admin.config_set_by_config_file');
  });
</script>

{#if isAdmin}
  <span class="inline-flex" title={lockedReason}>
    <IconButton
      shape="round"
      variant="ghost"
      color="secondary"
      size="medium"
      icon={mdiCogOutline}
      aria-label={$t('admin.trash_settings')}
      title={$t('admin.trash_settings')}
      disabled={daysField.isLocked}
      onclick={() => modalManager.show(TrashRetentionModal, { days })}
    />
  </span>
{/if}
