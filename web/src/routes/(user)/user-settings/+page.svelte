<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import { accordionManager } from '#lib/managers/accordion-manager.svelte.ts';
  import { getKeyboardActions } from '#lib/services/keyboard.service.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { Button, Container, type ActionItem } from '@immich/ui';
  import { mdiCollapseAllOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import type { PageData } from './$types';
  import UserSettingsList from './UserSettingsList.svelte';

  type Props = {
    data: PageData;
  };

  let { data }: Props = $props();

  const { KeyboardShortcuts } = $derived(getKeyboardActions($t));

  // desktop: a button in the header bar (it can be disabled); small screens: an entry of the overflow menu
  const CollapseAll: ActionItem = $derived({
    title: $t('collapse_all'),
    icon: mdiCollapseAllOutline,
    onAction: () => accordionManager.closeAll(),
    $if: () => mediaQueryManager.maxMd && accordionManager.hasOpen,
  });
</script>

<UserPageLayout title={data.meta.title} actions={[CollapseAll, KeyboardShortcuts]}>
  {#snippet buttons()}
    <Button
      variant="ghost"
      size="small"
      color="secondary"
      class="ms-auto hidden md:inline-flex"
      leadingIcon={mdiCollapseAllOutline}
      disabled={!accordionManager.hasOpen}
      onclick={() => accordionManager.closeAll()}
    >
      {$t('collapse_all')}
    </Button>
  {/snippet}
  <Container size="medium" center>
    <UserSettingsList />
  </Container>
</UserPageLayout>
