<script lang="ts">
  import { Checkbox, Label } from '@immich/ui';

  interface Props {
    label: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
  }

  let { label, checked, onCheckedChange }: Props = $props();

  const id = $props.id();
</script>

<div class="flex items-center gap-2">
  <Checkbox {id} size="tiny" {checked} {onCheckedChange} />
  <Label {label} for={id} size="small" color="secondary" class="whitespace-nowrap" />
</div>
