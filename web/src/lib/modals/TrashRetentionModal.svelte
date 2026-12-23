<script lang="ts">
  import { executeMutation } from '#lib/queries/client.ts';
  import { updateAdminConfigMutation } from '#lib/queries/config-admin.query.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import { getAdminConfig } from '@immich/sdk';
  import { ListButton, Modal, ModalBody, Stack, Text } from '@immich/ui';
  import { t } from 'svelte-i18n';

  type Props = {
    days: number;
    onClose: () => void;
  };

  let { days, onClose }: Props = $props();

  const presets = [1, 7, 14, 30];

  const getLabel = (value: number) => {
    switch (value) {
      case 1: {
        return $t('shared_link_edit_expire_after_option_day');
      }
      case 14: {
        return $t('trash_retention_two_weeks');
      }
      case 30: {
        return $t('trash_retention_one_month');
      }
      default: {
        return $t('shared_link_edit_expire_after_option_days', { values: { count: value } });
      }
    }
  };

  const options = $derived(presets.includes(days) ? presets : [days, ...presets].sort((a, b) => a - b));

  const handleSelect = async (value: number) => {
    if (value === days) {
      return;
    }

    try {
      const config = await getAdminConfig();
      await executeMutation(
        updateAdminConfigMutation,
        { trash: { ...config.trash, days: value } },
        { onSuccess: () => onClose() },
      );
    } catch (error) {
      handleError(error, $t('errors.unable_to_save_settings'));
    }
  };
</script>

<Modal title={$t('admin.trash_settings')} {onClose} size="small">
  <ModalBody>
    <Stack gap={2}>
      <Text size="small" color="muted">{$t('admin.trash_number_of_days_description')}</Text>
      {#each options as value (value)}
        <ListButton selected={value === days} disabled={!presets.includes(value)} onclick={() => handleSelect(value)}>
          {getLabel(value)}
        </ListButton>
      {/each}
    </Stack>
  </ModalBody>
</Modal>
