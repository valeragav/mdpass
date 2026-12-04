<script lang="ts">
  import { cloud, refreshCloud, statusText } from "../cloud.svelte";

  refreshCloud();
  let status = $derived(cloud.view?.linked ? cloud.view.status : null);
</script>

{#if status}
  <span class="status" title={statusText(status)}>
    <span class="dot {status.kind}" aria-hidden="true"></span>
    <span class="text">{statusText(status)}</span>
  </span>
{/if}

<style>
  .status {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .dot {
    width: 7px;
    height: 7px;
    flex: none;
    border-radius: 50%;
    background: var(--text-subtle);
  }

  .dot.synced {
    background: #5bc2a8;
  }

  .dot.syncing {
    background: var(--info);
  }

  .dot.offline,
  .dot.needsLogin,
  .dot.failed {
    background: var(--danger);
  }

  .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
