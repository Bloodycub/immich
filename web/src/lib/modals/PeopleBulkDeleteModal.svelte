<script lang="ts">
  import {
    BulkDeleteError,
    collectDeletePlan,
    executeBulkDelete,
    isAbortError,
    splitExistingPeople,
    type DeletePlan,
    type DeleteProgress,
    type PeopleBulkDeleteResult,
  } from '#lib/components/faces-page/people-bulk-delete.ts';
  import { peopleManageSettings } from '#lib/managers/people-manage-settings.svelte.ts';
  import { type PersonResponseDto } from '@immich/sdk';
  import { Alert, Button, HStack, LoadingSpinner, Modal, ModalBody, ModalFooter } from '@immich/ui';
  import { mdiDeleteOutline } from '@mdi/js';
  import { onDestroy, onMount } from 'svelte';
  import { t } from 'svelte-i18n';

  type Props = {
    people: PersonResponseDto[];
    /** Only assets owned by this user can be trashed. */
    ownerId: string;
    onClose: (result?: PeopleBulkDeleteResult) => void;
  };

  let { people, ownerId, onClose }: Props = $props();

  type Phase = 'counting' | 'confirm' | 'running' | 'failed';
  type Failure = { kind: 'count' } | { kind: 'trash' | 'people'; done: number; total: number };

  let phase = $state<Phase>('counting');
  let counted = $state(0);
  // Raw state: it is only ever replaced as a whole, and it can hold around 100,000 asset ids, which a deep reactive
  // proxy would slow down.
  let plan = $state.raw<DeletePlan>();
  let progress = $state<DeleteProgress>();
  let failure = $state<Failure>();
  // What earlier tries already did, so that a retry continues from there.
  let deletedIds = $state.raw<string[]>([]);
  let trashed = $state(0);
  let counting: AbortController | undefined;
  let retried = false;

  const deletedSet = $derived(new Set(deletedIds));
  const remaining = $derived(people.filter(({ id }) => !deletedSet.has(id)));
  const busy = $derived(phase === 'running');

  const count = async () => {
    counting?.abort();
    const controller = new AbortController();
    counting = controller;
    phase = 'counting';
    counted = 0;
    plan = undefined;
    failure = undefined;
    try {
      if (retried) {
        // The last try may have deleted some people even though it failed. They are done and must not be sent again.
        const { existing, gone } = await splitExistingPeople(remaining, controller.signal);
        deletedIds = [...deletedIds, ...gone.map(({ id }) => id)];
        if (existing.length === 0 && !controller.signal.aborted) {
          onClose({ deletedIds, trashed });
          return;
        }
      }
      const result = await collectDeletePlan(remaining, ownerId, controller.signal, (seen) => (counted = seen));
      if (!controller.signal.aborted) {
        plan = result;
        phase = 'confirm';
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      console.error('[people] counting assets failed', error);
      failure = { kind: 'count' };
      phase = 'failed';
    }
  };

  const run = async () => {
    if (!plan || busy) {
      return;
    }
    phase = 'running';
    failure = undefined;
    // Read this before the run starts, because people deleted during the run drop out of `remaining`.
    const peopleTotal = remaining.length;
    try {
      const result = await executeBulkDelete({
        assetIds: plan.assetIds,
        personIds: remaining.map(({ id }) => id),
        timeoutMs: peopleManageSettings.saveBatchTimeoutMs,
        onProgress: (value) => (progress = value),
      });
      trashed += result.trashed;
      deletedIds = [...deletedIds, ...result.deletedIds];
      onClose({ deletedIds, trashed });
    } catch (error) {
      console.error('[people] bulk delete failed', error);
      if (error instanceof BulkDeleteError) {
        trashed += error.trashed;
        deletedIds = [...deletedIds, ...error.deletedIds];
        failure =
          error.stage === 'trash'
            ? { kind: 'trash', done: error.trashed, total: plan.assetIds.length }
            : { kind: 'people', done: error.deletedIds.length, total: peopleTotal };
      } else {
        failure = { kind: 'trash', done: 0, total: plan.assetIds.length };
      }
      retried = true;
      phase = 'failed';
    } finally {
      progress = undefined;
    }
  };

  const cancel = () => {
    if (busy) {
      return;
    }
    counting?.abort();
    // Report what an earlier try already did, so the page can update.
    onClose(trashed > 0 || deletedIds.length > 0 ? { deletedIds, trashed } : undefined);
  };

  onMount(() => {
    void count();
  });

  onDestroy(() => counting?.abort());
</script>

<Modal
  title={$t('people_delete_title', { values: { count: remaining.length } })}
  icon={mdiDeleteOutline}
  size="small"
  closeOnEsc={!busy}
  onClose={cancel}
>
  <ModalBody>
    <div class="flex flex-col gap-3">
      {#if phase === 'counting'}
        <div class="flex items-center gap-3" data-testid="delete-counting">
          <LoadingSpinner />
          <p>{$t('people_delete_counting', { values: { count: counted } })}</p>
        </div>
      {:else if phase === 'confirm' && plan}
        <p>{$t('people_delete_confirm_people', { values: { count: remaining.length } })}</p>
        <p>{$t('people_delete_confirm_trash', { values: { count: plan.assetIds.length } })}</p>
        {#if plan.keptCount > 0}
          <p>{$t('people_delete_confirm_kept', { values: { count: plan.keptCount } })}</p>
        {/if}
        {#if plan.foreignCount > 0}
          <p>{$t('people_delete_confirm_foreign', { values: { count: plan.foreignCount } })}</p>
        {/if}
        {#if plan.externalCount > 0}
          <p class="text-sm text-gray-500 dark:text-gray-300">{$t('people_delete_confirm_external')}</p>
        {/if}
      {:else if phase === 'running'}
        <div class="flex flex-col gap-2" role="status">
          <p>
            {progress?.stage === 'people' ? $t('people_delete_progress_people') : $t('people_delete_progress_trash')}
            <span data-testid="delete-progress">{progress?.done ?? 0} / {progress?.total ?? 0}</span>
          </p>
          <progress class="w-full" value={progress?.done ?? 0} max={Math.max(progress?.total ?? 0, 1)}></progress>
        </div>
      {:else if phase === 'failed' && failure}
        <div
          role="alert"
          data-testid="delete-failure"
          data-done={failure.kind === 'count' ? undefined : failure.done}
          data-total={failure.kind === 'count' ? undefined : failure.total}
        >
          <Alert color="danger" size="small">
            {#if failure.kind === 'count'}
              {$t('people_delete_failed_count')}
            {:else if failure.kind === 'trash'}
              {$t('people_delete_failed_trash', { values: { done: failure.done, total: failure.total } })}
            {:else}
              {$t('people_delete_failed_people', { values: { done: failure.done, total: failure.total } })}
            {/if}
          </Alert>
        </div>
      {/if}
    </div>
  </ModalBody>

  <ModalFooter>
    <HStack fullWidth>
      <Button shape="round" color="secondary" fullWidth disabled={busy} onclick={cancel}>
        {$t(phase === 'failed' ? 'close' : 'cancel')}
      </Button>
      {#if phase === 'confirm'}
        <Button shape="round" color="danger" fullWidth onclick={run}>{$t('delete')}</Button>
      {:else if phase === 'failed'}
        <Button shape="round" fullWidth onclick={count}>{$t('retry')}</Button>
      {/if}
    </HStack>
  </ModalFooter>
</Modal>
