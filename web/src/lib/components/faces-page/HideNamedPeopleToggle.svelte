<script lang="ts">
  import ToolbarCheckbox from '#lib/components/faces-page/ToolbarCheckbox.svelte';
  import { hideNamedPeople } from '#lib/managers/hide-named-people.svelte.ts';
  import { t } from 'svelte-i18n';
</script>

<ToolbarCheckbox
  label={$t('hide_named_people')}
  checked={hideNamedPeople.enabled}
  onCheckedChange={(checked) => (hideNamedPeople.enabled = checked)}
/>
