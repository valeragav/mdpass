<script lang="ts">
  import { onMount } from "svelte";
  import { errorText, type EntryView } from "../lib/api";
  import { pickField } from "../lib/fields";
  import { keyNav } from "../lib/keys.svelte";
  import { app, go } from "../lib/nav.svelte";
  import { plural } from "../lib/text";
  import AppShell from "../lib/ui/AppShell.svelte";
  import Button from "../lib/ui/Button.svelte";
  import ConfirmDialog from "../lib/ui/ConfirmDialog.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Logo from "../lib/ui/Logo.svelte";
  import { deleteEntry, loadEntries, lockVault, matches, pathKey, vault } from "../lib/vault.svelte";
  import EntryDetails from "./main/EntryDetails.svelte";
  import FavoritesView from "./main/FavoritesView.svelte";
  import SectionView from "./main/SectionView.svelte";
  import Sidebar from "./main/Sidebar.svelte";
  import { closeDetail, layout } from "../lib/layout.svelte";
  import IconButton from "../lib/ui/IconButton.svelte";
  import { showToast } from "../lib/toast.svelte";
  import { toggleFavorite } from "../lib/vault.svelte";
  import MobileList from "./mobile/MobileList.svelte";
  import { language, t } from "../lib/language.svelte";

  let query = $state("");
  let tag = $state("");
  let error = $state<string | null>(null);
  let loading = $state(vault.entries.length === 0);

  onMount(async () => {
    try {
      await loadEntries();
    } catch (err) {
      error = errorText(err);
    } finally {
      loading = false;
    }
  });

  let visible = $derived(vault.entries.filter((e) => matches(e, query, tag)));
  let selected = $derived(vault.entries.find((e) => e.id === vault.selectedId) ?? null);

  const entriesWord = (n: number) => `${n} ${language.current === "en" ? (n === 1 ? t("запись") : t("записи")) : plural(n, ["запись", "записи", "записей"])}`;
  let status = $derived(
    visible.length === vault.entries.length
      ? entriesWord(vault.entries.length)
      : `${visible.length} ${t("из")} ${entriesWord(vault.entries.length)}`,
  );

  let deleteTarget = $state<EntryView | null>(null);

  function requestDelete(entry: EntryView) {
    deleteTarget = entry;
  }

  function openFavorite(entry: EntryView) {
    vault.selectedId = entry.id;
    vault.selectedSection = null;
    layout.favorites = "entry";
    pickField(0);
  }

  function closeFavorites() {
    layout.favorites = null;
    keyNav.zone = "list";
  }

  function backFromDetail() {
    if (layout.favorites === "entry") {
      layout.favorites = "list";
      pickField(0);
    } else closeDetail();
  }

  // Ctrl+F — поиск, Ctrl+N — новая запись, Ctrl+L — заблокировать.
  function onKey(event: KeyboardEvent) {
    if (loading) return;
    if (event.key === "Escape" && !deleteTarget && (layout.favorites || (layout.narrow && layout.detail))) {
      if (layout.favorites) event.preventDefault();
      if (layout.favorites === "list") closeFavorites();
      else backFromDetail();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || deleteTarget) return;
    const key = event.key.toLowerCase();
    if (key === "f" || key === "а") {
      event.preventDefault();
      document.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    } else if (key === "n" || key === "т") {
      event.preventDefault();
      go("new-entry");
    } else if (key === "l" || key === "д") {
      event.preventDefault();
      lockVault();
    }
  }

  async function confirmDelete() {
    const target = deleteTarget;
    deleteTarget = null;
    if (!target) return;
    const entry = vault.entries.find((e) => e.id === target.id && e.title === target.title && pathKey(e.path) === pathKey(target.path));
    if (!entry) {
      showToast(t("Запись не найдена"));
      return;
    }
    try {
      await deleteEntry(entry.id, entry.title);
    } catch (err) {
      error = errorText(err);
    }
  }
</script>

<svelte:window onkeydown={onKey} />

{#snippet content()}

  {#if error}
    <div class="center">
      <p class="error" role="alert"><Icon name="error" /> {error}</p>
    </div>
  {:else if vault.entries.length === 0}
    <div class="center">
      <div class="empty">
        <Icon name="document" size={72} stroke={1.1} color="var(--accent)" />
        <div class="empty-text">
          <h1>{t("Хранилище пусто")}</h1>
          <p>{t("Добавьте первую запись или импортируйте существующий Markdown-файл")}</p>
        </div>
        <div class="empty-actions">
          <Button variant="primary" icon="plus" onclick={() => go("new-entry")}>{t("Создать запись")}</Button>
          <Button
            icon="import"
            onclick={() => {
              app.importFrom = "main";
              go("import");
            }}>{t("Импортировать .md")}</Button
          >
        </div>
        <div class="sample">
          <div class="sample-head mono">{t("Так выглядит запись в файле")} {app.vault?.name.replace(/\.age$/, "")}</div>
          <div class="sample-body mono">
            <div><span class="k">**название**</span></div>
            <div><span class="k">ssh:</span> user@host</div>
            <div><span class="k">password:</span> <span class="muted">••••••••</span></div>
            <div><span class="k">tags:</span> [work], [prod]</div>
          </div>
        </div>
      </div>
    </div>
  {:else if vault.selectedSection}
    <!-- Щелчок по разделу: все записи этого раздела без подразделов. -->
    <SectionView path={vault.selectedSection} {visible} />
  {:else if selected}
    {#key selected.id}
      <EntryDetails entry={selected} ondelete={() => selected && requestDelete(selected)} compact={layout.narrow} />
    {/key}
  {:else}
    <div class="center"><p class="muted">{t("Выберите запись слева")}</p></div>
  {/if}
{/snippet}

{#snippet detail()}
  <div class="pane">
    <div class="bar">
      <IconButton icon="back" label={t(layout.favorites === "entry" ? "Назад к избранному" : "Назад к записям")} back onclick={backFromDetail} />
      <span class="spacer"></span>
      {#if layout.narrow && selected && !vault.selectedSection}
        <IconButton
          icon="star"
          label={selected.favorite ? t("Убрать из избранного") : t("Добавить в избранное")}
          pressed={selected.favorite}
          filled={selected.favorite}
          onclick={() => selected && toggleFavorite(selected).catch((err) => showToast(errorText(err)))}
        />
        <IconButton icon="edit" label={t("Редактировать")} onclick={() => go("edit-entry")} />
      {/if}
    </div>
    {@render content()}
  </div>
{/snippet}

{#snippet favoriteList()}
  <FavoritesView onback={layout.narrow ? closeFavorites : undefined} onopen={openFavorite} />
{/snippet}

{#if loading}
  <main class="center loading">
    <Logo size="lg" vertical />
    <p class="muted" role="status">{t("Загружаем записи…")}</p>
  </main>
{:else if !layout.narrow}
  <AppShell {status}>
    <Sidebar {visible} bind:query bind:tag ondelete={requestDelete} />
    {#if layout.favorites === "list"}
      {@render favoriteList()}
    {:else if layout.favorites === "entry"}
      {@render detail()}
    {:else}
      {@render content()}
    {/if}
  </AppShell>
{:else if layout.favorites === "list"}
  {@render favoriteList()}
{:else if vault.entries.length === 0 || error !== null}
  <AppShell {status}>
    {@render content()}
  </AppShell>
{:else if layout.detail || layout.favorites === "entry"}
  {@render detail()}
{:else}
  <MobileList {visible} bind:query bind:tag ondelete={requestDelete} />
{/if}

{#if deleteTarget}
  <ConfirmDialog
    open
    title={language.current === "en" ? `${t("Удалить запись?")} ${deleteTarget.title}` : `Удалить «${deleteTarget.title}»?`}
    icon="trash"
    tone="danger"
    oncancel={() => (deleteTarget = null)}
  >
    {t("Запись исчезнет из")} {app.vault?.name.replace(/\.age$/, "")}.
    {#if app.settings.backupsEnabled}{t("Перед удалением создаётся резервная копия, из неё запись можно вернуть.")}{/if}
    {#snippet actions()}
      <Button autofocus onclick={() => (deleteTarget = null)}>{t("Отмена")}</Button>
      <Button variant="danger" icon="trash" onclick={confirmDelete}>{t("Удалить")}</Button>
    {/snippet}
  </ConfirmDialog>
{/if}

<style>
  /* Узкий экран: запись или раздел на весь экран со строкой «назад» сверху. */
  .pane {
    height: 100%;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .pane > :global(*:not(.bar)) {
    flex: 1;
    min-height: 0;
  }

  .bar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 8px;
  }

  .spacer {
    flex: 1;
  }

  .center {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 40px;
  }

  .loading {
    height: 100%;
    flex-direction: column;
    gap: 16px;
    text-align: center;
  }

  .error {
    display: flex;
    gap: 8px;
    color: var(--danger-text);
  }

  .empty {
    width: 100%;
    max-width: 520px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
    text-align: center;
  }

  .empty-text {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  h1 {
    font-size: 26px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .empty-text p {
    color: var(--text-muted);
  }

  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
  }

  .sample {
    width: 100%;
    text-align: left;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--bg-inset);
    overflow: hidden;
  }

  .sample-head {
    padding: 10px 18px;
    border-bottom: 1px solid var(--line);
    font-size: 12px;
    color: var(--text-subtle);
  }

  .sample-body {
    padding: 14px 18px;
    font-size: 13px;
    line-height: 22px;
  }

  .k {
    color: var(--accent);
  }

  .muted {
    color: var(--text-muted);
  }
</style>
