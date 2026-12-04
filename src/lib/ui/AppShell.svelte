<script lang="ts">
  import type { Snippet } from "svelte";
  import { layout } from "../layout.svelte";
  import { app, go } from "../nav.svelte";
  import { lockVault } from "../vault.svelte";
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import SyncIndicator from "./SyncIndicator.svelte";
  import Logo from "./Logo.svelte";
  import { t } from "../language.svelte";

  interface Props {
    /// Текст справа в подвале, например «12 записей».
    status: string;
    children: Snippet;
  }

  let { status, children }: Props = $props();
</script>

<div class="shell">
  <header>
    <Logo size="sm" />
    <div class="file mono" class:open={app.protection === "none"}>
      <Icon name={app.protection === "none" ? "unlock" : "lock"} size={14} />
      <span>{app.vault?.name}</span>
      <span class="dot">·</span>
      <span>{app.protection === "none" ? t("без шифрования") : app.protection === "weak" ? t("слабое шифрование") : t("зашифровано")}</span>
    </div>
    <div class="actions">
      {#if layout.narrow}
        <IconButton icon="lock" label={t("Заблокировать")} bordered size="sm" onclick={lockVault} />
      {:else}
        <Button size="sm" icon="lock" onclick={lockVault}>{t("Заблокировать")}</Button>
      {/if}
      <IconButton icon="settings" label={t("Настройки")} bordered size="sm" onclick={() => go("settings")} />
    </div>
  </header>

  <div class="body">
    {@render children()}
  </div>

  {#if !layout.narrow}
  <footer class="mono">
    <div class="left">
      <Icon name="lock-memory" size={14} />
      <span>{app.protection === "none" ? t("Файл не зашифрован") : t("Расшифровано только в памяти")}</span>
      <span class="dot">·</span>
      <span>{status}</span>
    </div>
    <div class="right">
      <SyncIndicator />
      <span>
        {app.settings.autoLockMinutes > 0 ? `${t("автоблокировка через")} ${app.settings.autoLockMinutes} ${t("мин")}` : t("автоблокировка выключена")}
      </span>
    </div>
  </footer>
  {/if}
</div>

<style>
  .shell {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  header {
    height: 48px;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 16px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-chrome);
  }

  .file {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--bg-panel);
    font-size: 12px;
    color: var(--text-subtle);
    white-space: nowrap;
    overflow: hidden;
  }

  .file.open {
    border-color: color-mix(in srgb, var(--danger) 50%, transparent);
    color: var(--danger-text);
  }

  .dot {
    color: var(--text-ghost);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .actions :global(.btn) {
    height: 36px;
  }

  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  footer {
    height: 32px;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 16px;
    border-top: 1px solid var(--line);
    background: var(--bg-chrome);
    font-size: 12px;
    color: var(--text-subtle);
    white-space: nowrap;
  }

  .right {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow: hidden;
  }

  @media (max-width: 720px) {
    .file {
      display: none;
    }
  }
</style>
