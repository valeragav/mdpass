<script lang="ts">
  import type { EntryView } from "../../lib/api";
  import { entryIcon } from "../../lib/entryIcons";
  import { fieldCursor, onFieldKey, pickField } from "../../lib/fields";
  import { isNavKey, keyNav } from "../../lib/keys.svelte";
  import { t } from "../../lib/language.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import IconButton from "../../lib/ui/IconButton.svelte";
  import { favoritesInOrder, vault } from "../../lib/vault.svelte";

  let { onback, onopen }: { onback?: () => void; onopen: (entry: EntryView) => void } = $props();
  let entries = $derived(favoritesInOrder(vault.entries));
  let order = $derived(entries.map((entry) => ({ open: () => onopen(entry) })));
  let cursor = $derived(fieldCursor(entries.length));
  let root = $state<HTMLElement>();

  function onKey(event: KeyboardEvent) {
    if (onback && event.key === "ArrowLeft" && keyNav.zone === "fields" &&
        !event.ctrlKey && !event.metaKey && !event.shiftKey && isNavKey(event)) {
      event.preventDefault();
      onback();
    } else {
      onFieldKey(event, order, root);
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<main bind:this={root}>
  <header>
    {#if onback}<IconButton icon="back" label={t("Назад к записям")} back onclick={onback} />{/if}
    <h1>{t("Избранное")}</h1>
  </header>
  <div class="content scroll">
    {#if entries.length === 0}
      <p>{t("В избранном пока нет записей")}</p>
    {:else}
      <ul>
        {#each entries as entry, index (entry.id)}
          <li>
            <button
              type="button"
              class="entry"
              class:cursor={cursor === index}
              data-cursor={index}
              onfocus={() => pickField(index)}
              onclick={() => onopen(entry)}
            >
              <Icon name={entryIcon(entry.title, entry.template)} size={18} />
              <span class="entry-text">
                <span>{entry.title}</span>
                {#if entry.path.length}
                  <span class="path mono">{entry.path.join(" / ")}</span>
                {/if}
              </span>
              <Icon name="lucide-chevron-right" size={14} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</main>

<style>
  main {
    height: 100%;
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px clamp(8px, 4vw, 40px) 8px;
  }

  h1 {
    font-size: 24px;
    font-weight: 600;
  }

  .content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px clamp(16px, 4vw, 40px) 24px;
  }

  ul {
    max-width: 780px;
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  li + li {
    border-top: 1px solid var(--line);
  }

  .entry {
    width: 100%;
    min-height: 48px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    text-align: left;
  }

  .entry:hover {
    background: var(--bg-hover);
  }

  .entry.cursor {
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-panel));
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .entry-text {
    min-width: 0;
    flex: 1;
    display: grid;
    overflow-wrap: anywhere;
  }

  p,
  .path {
    color: var(--text-subtle);
    font-size: 12px;
  }
</style>
