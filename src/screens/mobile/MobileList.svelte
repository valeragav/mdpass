<script lang="ts">
  // Список записей на телефоне: шапка со статусом синхронизации, замком и настройками,
  // под ней — та же панель, что на компьютере: поиск, теги, избранное, разделы
  // с подразделами и меню записей. Запись открывается отдельным экраном.
  import type { EntryView } from "../../lib/api";
  import SyncIndicator from "../../lib/ui/SyncIndicator.svelte";
  import { go } from "../../lib/nav.svelte";
  import IconButton from "../../lib/ui/IconButton.svelte";
  import Logo from "../../lib/ui/Logo.svelte";
  import { lockVault } from "../../lib/vault.svelte";
  import Sidebar from "../main/Sidebar.svelte";
  import { t } from "../../lib/language.svelte";

  interface Props {
    /// Записи после поиска и тега.
    visible: EntryView[];
    query: string;
    tag: string;
    ondelete: (entry: EntryView) => void;
  }

  let { visible, query = $bindable(), tag = $bindable(), ondelete }: Props = $props();

</script>

<div class="screen">
  <header>
    <div class="heading">
      <Logo />
      <SyncIndicator />
    </div>
    <div class="actions">
      <IconButton icon="lock" label={t("Заблокировать")} onclick={lockVault} />
      <IconButton icon="settings" label={t("Настройки")} onclick={() => go("settings")} />
    </div>
  </header>
  <Sidebar {visible} bind:query bind:tag {ondelete} />
</div>

<style>
  /* Во всю высоту окна: #app — не flex, без высоты список растянул бы страницу. */
  .screen {
    height: 100%;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg-chrome);
  }

  header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 12px 4px 16px;
  }

  .heading {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .actions {
    display: flex;
    gap: 4px;
  }

  /* Панель под шапкой занимает остальную высоту. */
  .screen > :global(aside) {
    flex: 1;
    min-height: 0;
  }
</style>
