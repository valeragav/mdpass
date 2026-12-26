<script lang="ts" module>
  // Вкладка запоминается, пока приложение открыто: после резервных копий
  // «Настройки» возвращают туда же.
  let lastTab: "security" | "file" | "cloud" | "look" | "keys" = "security";

  /// Вариант в группе кнопок-переключателей.
  export interface Choice {
    key: string;
    label: string;
    on: boolean;
    pick: () => void;
  }
</script>

<script lang="ts">
  import { revealItemInDir } from "@tauri-apps/plugin-opener";
  import { IS_MOBILE } from "../lib/platform";
  import { api, errorText, type CloudProvider, type Settings } from "../lib/api";
  import { app, go } from "../lib/nav.svelte";
  import { showToast } from "../lib/toast.svelte";
  import Button from "../lib/ui/Button.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Logo from "../lib/ui/Logo.svelte";
  import { PROTECTION_LABEL } from "../lib/ui/ProtectionPicker.svelte";
  import { IS_MAC, keyLabel, SHORTCUTS } from "../lib/shortcuts";
  import { cloud, refreshCloud, statusText } from "../lib/cloud.svelte";
  import CloudConnect from "../lib/ui/CloudConnect.svelte";
  import { layout } from "../lib/layout.svelte";
  import ChangeProtection from "./settings/ChangeProtection.svelte";
  import RenameVault from "./settings/RenameVault.svelte";
  import { language, setLanguage, t, type Translation } from "../lib/language.svelte";

  type Tab = "security" | "file" | "cloud" | "look" | "keys";
  const TABS: [Tab, Translation][] = [
    ["security", "Безопасность"],
    ["file", "Файл и копии"],
    ["cloud", "Облако"],
    ["look", "Внешний вид"],
    ["keys", "Горячие клавиши"],
  ];

  // Варианты взяты с экрана настроек в дизайне.
  const LOCK = [1, 5, 15, 30, 0];
  const CLIP = [15, 30, 60, 0];
  const REVEAL = [10, 30, 60];
  const KEEP = [10, 30, 100];
  const THEMES: [Settings["theme"], Translation][] = [
    ["dark", "Тёмная"],
    ["light", "Светлая"],
    ["system", "Как в системе"],
  ];
  const SIZES: [Settings["textSize"], Translation][] = [
    ["s", "Мелкий"],
    ["m", "Обычный"],
    ["l", "Крупный"],
  ];
  const SWATCHES: [string, Translation][] = [
    ["#E5A93D", "Янтарный"],
    ["#5BC2A8", "Бирюзовый"],
    ["#7AA7F0", "Синий"],
    ["#E57A7A", "Коралловый"],
  ];

  let tab = $state<Tab>(lastTab);
  /// Телефон: сначала список разделов, раздел открывается отдельным экраном.
  let listing = $state(true);
  /// Горячие клавиши на телефоне не нужны: клавиатуры нет.
  let tabs = $derived(layout.narrow ? TABS.filter(([id]) => id !== "keys") : TABS);
  /// Версия приложения из tauri.conf.json; в браузере — из заглушки.
  let version = $state<string | null>(null);
  $effect(() => { if (version === null) api.appVersion().then((v) => (version = v), () => {}); });

  function pickTab(id: Tab) {
    tab = id;
    listing = false;
  }

  /// «Назад»: на телефоне из раздела — к списку разделов, иначе — к записям.
  function back() {
    if (layout.narrow && !listing) listing = true;
    else go("main");
  }
  let backupsDir = $state<string | null>(null);
  let backupsDirError = $state<string | null>(null);
  let latestBackup = $state<number | null>(null);
  let backupError = $state<string | null>(null);
  let backupLoading = $state(false);
  $effect(() => {
    if (tab === "file" && backupsDir === null && backupsDirError === null) api.backupsLocation().then((dir) => (backupsDir = dir), (err) => (backupsDirError = errorText(err)));
  });
  $effect(() => { if (tab === "file") refreshBackupStatus(); });

  async function refreshBackupStatus() {
    backupLoading = true;
    backupError = null;
    try { latestBackup = (await api.listBackups())[0]?.createdMs ?? null; }
    catch (err) { latestBackup = null; backupError = errorText(err); }
    finally { backupLoading = false; }
  }

  async function showBackups() {
    if (!backupsDir) return;
    try {
      await revealItemInDir(backupsDir);
    } catch (err) {
      showToast(errorText(err));
    }
  }
  $effect(() => {
    lastTab = tab;
  });
  let changingPassphrase = $state(false);
  let renaming = $state(false);

  async function update(patch: Partial<Settings>) {
    const before = app.settings;
    app.settings = { ...before, ...patch };
    try {
      app.settings = await api.updateSettings(app.settings);
      if ("backupsEnabled" in patch || "backupsToKeep" in patch) await refreshBackupStatus();
    } catch (err) {
      app.settings = before;
      showToast(errorText(err));
    }
  }

  async function showInFolder() {
    if (!app.vault) return;
    try {
      await revealItemInDir(app.vault.path);
    } catch (err) {
      showToast(errorText(err));
    }
  }

  /// Варианты для группы кнопок-переключателей.
  function choices<T>(options: T[], current: T, label: (o: T) => string, pick: (o: T) => void): Choice[] {
    return options.map((o) => ({ key: String(o), label: label(o), on: o === current, pick: () => pick(o) }));
  }

  const themeName = (theme: Settings["theme"]) => t(THEMES.find(([id]) => id === theme)?.[1] ?? "Тёмная");
  const sizeName = (size: Settings["textSize"]) => t(SIZES.find(([id]) => id === size)?.[1] ?? "Обычный");

  $effect(() => {
    if (tab === "cloud") refreshCloud();
  });

  /// Действие с облаком: потом состояние перечитывается.
  async function cloudAction(action: () => Promise<void>, done?: string) {
    try {
      await action();
      if (done) showToast(done);
    } catch (err) {
      showToast(errorText(err));
    }
    await refreshCloud();
  }

  const PROVIDER_NAME: Record<CloudProvider, string> = { yandex: "Яндекс Диск", google: "Google Drive" };
  const providerName = (p: CloudProvider | null) => p === "yandex" ? t("Яндекс Диск") : p ? PROVIDER_NAME[p] : t("Облако");

  async function cloudConnected() {
    await refreshCloud();
    showToast(`${providerName(cloud.view?.provider ?? null)} ${t("подключён")}`);
  }

  function openBackups() {
    app.backupsFrom = "settings";
    go("backups");
  }
</script>

{#snippet chips(items: Choice[], name: string)}
  <div class="chips" role="group" aria-label={name}>
    {#each items as item (item.key)}
      <button type="button" class="chip" class:on={item.on} aria-pressed={item.on} onclick={item.pick}>{item.label}</button>
    {/each}
  </div>
{/snippet}

{#snippet toggle(on: boolean, label: string, flip: () => void)}
  <button type="button" class="switch" class:on role="switch" aria-checked={on} aria-label={label} onclick={flip}>
    <span></span>
  </button>
{/snippet}

<div class="screen">
  <header>
    <Button variant="ghost" size="sm" icon="back" back onclick={back}>{t("Назад")}</Button>
    {#if !layout.narrow}
      <Logo size="sm" />
      <span class="spacer"></span>
    {/if}
  </header>

  <div class="body" class:listing={layout.narrow && listing} class:open={layout.narrow && !listing}>
    <nav aria-label={t("Разделы настроек")}>
      <div class="nav-title">{t("Настройки")}</div>
      {#each tabs as [id, label] (id)}
        <button type="button" class="tab" class:on={tab === id} aria-current={tab === id ? "page" : undefined} onclick={() => pickTab(id)}>
          <span>{t(label)}</span>
          {#if layout.narrow}<Icon name="chevron" size={18} color="var(--text-faint)" />{/if}
        </button>
      {/each}
      <div class="version">{t("версия")} {version ?? "…"}</div>
    </nav>

    <div class="content scroll">
      <div class="inner">
        {#if tab === "security"}
          <h1>{t("Безопасность")}</h1>
          <div class="row stacked">
            <div>
              <div class="name">{t("Автоблокировка")}</div>
              <div class="hint">{t("Через сколько минут бездействия хранилище блокируется")}</div>
            </div>
            {@render chips(
              choices(LOCK, app.settings.autoLockMinutes, (o) => (o === 0 ? t("Никогда") : `${o} ${t("мин")}`), (o) => update({ autoLockMinutes: o })),
              t("Автоблокировка"),
            )}
          </div>
          <div class="row stacked">
            <div>
              <div class="name">{t("Очистка буфера обмена")}</div>
              <div class="hint">{t("Через сколько секунд после копирования буфер очищается")}</div>
            </div>
            {@render chips(
              choices(CLIP, app.settings.clipboardClearSeconds, (o) => (o === 0 ? t("Не очищать") : `${o} ${t("с")}`), (o) => update({ clipboardClearSeconds: o })),
              t("Очистка буфера обмена"),
            )}
          </div>
          <div class="row stacked">
            <div><div class="name">{t("Скрывать секреты через")}</div><div class="hint">{t("Показанные значения скрываются автоматически")}</div></div>
            {@render chips(choices(REVEAL, app.settings.revealSeconds, (o) => `${o} ${t("с")}`, (o) => update({ revealSeconds: o })), t("Скрывать секреты через"))}
          </div>
          <div class="row">
            <div>
              <div class="name">{t("Блокировать при сворачивании окна")}</div>
              <div class="hint">{t("Хранилище закроется, как только вы свернёте окно")}</div>
            </div>
            {@render toggle(app.settings.lockOnMinimize, t("Блокировать при сворачивании окна"), () => update({ lockOnMinimize: !app.settings.lockOnMinimize }))}
          </div>
          <div class="row">
            <div>
              <div class="name">{t("Защита файла")}</div>
              <div class="hint">
                {app.protection ? t(PROTECTION_LABEL[app.protection]) : "—"}.
                {app.protection === "none" ? t("Файл лежит открытым текстом") : t("Мастер-пароль, сила шифрования или его отключение")}
              </div>
            </div>
            <Button size="sm" onclick={() => (changingPassphrase = true)}>
              {app.protection === "none" ? t("Включить шифрование…") : t("Изменить…")}
            </Button>
          </div>
        {:else if tab === "file"}
          <h1>{t("Файл и копии")}</h1>
          <div class="row stacked">
            <div class="name">{t("Файл хранилища")}</div>
            <div class="file-row">
              <div class="file mono"><Icon name="file" /><span>{app.vault?.display}</span></div>
              <Button size="sm" onclick={() => (renaming = true)}>{t("Переименовать…")}</Button>
              <!-- На телефоне показать папку нечем: плагин умеет это только на компьютере. -->
              {#if !IS_MOBILE}<Button size="sm" onclick={showInFolder}>{t("Показать в папке")}</Button>{/if}
            </div>
          </div>
          <div class="row">
            <div>
              <div class="name">{t("Копия перед каждой записью")}</div>
              <div class="hint">{t("Зашифрованная копия создаётся до того, как файл будет перезаписан")}</div>
            </div>
            {@render toggle(app.settings.backupsEnabled, t("Копия перед каждой записью"), () => update({ backupsEnabled: !app.settings.backupsEnabled }))}
          </div>
          <div class="row stacked" aria-live="polite">
            <div class="name">{t("Последняя копия")}</div>
            <div class="hint">{backupError ? backupError : !app.settings.backupsEnabled ? t("Создание копий выключено") : backupLoading ? "…" : latestBackup === null ? t("Копий пока нет") : `${t("Последняя копия")}: ${new Intl.DateTimeFormat(language.current === "en" ? "en-US" : "ru", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(latestBackup))}`}</div>
          </div>
          <div class="row stacked">
            <div>
              <div class="name">{t("Сколько копий хранить")}</div>
              <div class="hint">{t("Старые копии удаляются автоматически")}</div>
            </div>
            {@render chips(
              choices(KEEP, app.settings.backupsToKeep, String, (o) => update({ backupsToKeep: o })),
              t("Сколько копий хранить"),
            )}
          </div>
          <div class="row stacked">
            <div>
              <div class="name">{t("Где лежат копии")}</div>
              <div class="hint">{t("В папке приложения, отдельно от файла хранилища")}</div>
            </div>
            <div class="file-row">
              <div class="file mono"><Icon name="file" /><span>{backupsDirError ?? backupsDir ?? "…"}</span></div>
              {#if !IS_MOBILE}
                <Button size="sm" disabled={!backupsDir} onclick={showBackups}>{t("Показать в папке")}</Button>
              {/if}
            </div>
          </div>
          <div>
            <Button icon="generate" onclick={openBackups}>{t("Открыть резервные копии")}</Button>
          </div>
        {:else if tab === "cloud"}
          <h1>{t("Облако")}</h1>
          {#if !cloud.view}
            <p class="hint">…</p>
          {:else if !cloud.view.connected}
            <div class="row stacked">
              <div>
                <div class="name">{t("Синхронизация")}</div>
                <div class="hint">
                  {t("Хранилище синхронизируется между устройствами через служебную папку приложения в облаке. В облако уходит только зашифрованный файл")}
                </div>
              </div>
              <CloudConnect ondone={cloudConnected} />
            </div>
          {:else}
            <div class="row">
              <div>
                <div class="name">{providerName(cloud.view.provider)} {t("подключён")}</div>
                <div class="hint">{t("mdpass видит только свою служебную папку в облаке")}</div>
              </div>
              <Button size="sm" onclick={() => cloudAction(api.cloudLogout, `${t("Вы вышли из")} ${providerName(cloud.view?.provider ?? null)}`)}>
                {t("Выйти")}
              </Button>
            </div>
            {#if cloud.view.linked}
              <div class="row">
                <div>
                  <div class="name">{t("Синхронизация хранилища")}</div>
                  <div class="hint" aria-live="polite">{statusText(cloud.view.status)}</div>
                </div>
                <div class="file-row">
                  <Button size="sm" disabled={cloud.view.status.kind === "syncing"} onclick={() => cloudAction(api.cloudSyncNow)}>
                    {t("Синхронизировать сейчас")}
                  </Button>
                  <Button size="sm" onclick={() => cloudAction(api.cloudUnlink, t("Хранилище больше не синхронизируется"))}>
                    {t("Отключить")}
                  </Button>
                </div>
              </div>
            {:else if !cloud.view.encrypted}
              <div class="row">
                <div>
                  <div class="name">{t("Синхронизация хранилища")}</div>
                  <div class="hint">
                    {t("Хранилище без шифрования в облако не отправляется. Включите шифрование на вкладке «Безопасность»")}
                  </div>
                </div>
              </div>
            {:else}
              <div class="row">
                <div>
                  <div class="name">{t("Синхронизация хранилища")}</div>
                  <div class="hint">
                    {t("Файл появится в облаке в служебной папке приложения как")} {app.vault?.name}.
                    {t("Если такой файл там уже есть, записи объединятся")}
                  </div>
                </div>
                <Button size="sm" variant="primary" onclick={() => cloudAction(api.cloudLink, t("Синхронизация включена"))}>
                  {t("Синхронизировать")}
                </Button>
              </div>
            {/if}
          {/if}
        {:else if tab === "keys"}
          <h1>{t("Горячие клавиши")}</h1>
          <p class="hint">
            {IS_MAC ? t("⌘ — клавиша Cmd, ⌥ — Option.") : t("На macOS вместо Ctrl — Cmd.")}
            {t("Работают и в русской раскладке. Стрелки не срабатывают, пока курсор в поле ввода.")}
          </p>
          {#each SHORTCUTS as group (group.title)}
            <section class="keys" aria-label={t(group.title)}>
              <h2>{t(group.title)}</h2>
              <dl>
                {#each group.items as item (item.what)}
                  <div class="key-row">
                    <dt>
                      {#each item.keys as combo, i (combo)}
                        {#if i > 0}<span class="or">{t("или")}</span>{/if}
                        {#each keyLabel(combo).split("+") as k, j (j)}
                          {#if j > 0}<span class="plus">+</span>{/if}<kbd>{k}</kbd>
                        {/each}
                      {/each}
                    </dt>
                    <dd>{t(item.what)}</dd>
                  </div>
                {/each}
              </dl>
            </section>
          {/each}
        {:else}
          <h1>{t("Внешний вид")}</h1>
          <div class="row stacked">
            <div class="name">{t("Тема")}</div>
            {@render chips(
              choices(THEMES.map(([t]) => t), app.settings.theme, themeName, (o) => update({ theme: o })),
              t("Тема"),
            )}
          </div>
          <div class="row stacked">
            <div class="name">{t("Акцентный цвет")}</div>
            <div class="swatches" role="group" aria-label={t("Акцентный цвет")}>
              {#each SWATCHES as [color, label] (color)}
                <button
                  type="button"
                  class="swatch"
                  class:on={app.settings.accent.toUpperCase() === color}
                  aria-label={t(label)}
                  aria-pressed={app.settings.accent.toUpperCase() === color}
                  title={t(label)}
                  onclick={() => update({ accent: color })}
                >
                  <span style:background={color}></span>
                </button>
              {/each}
            </div>
          </div>
          <div class="row stacked">
            <div class="name">{t("Размер текста в записях")}</div>
            {@render chips(
              choices(SIZES.map(([z]) => z), app.settings.textSize, sizeName, (o) => update({ textSize: o })),
              t("Размер текста в записях"),
            )}
          </div>
          <div class="row stacked">
            <div class="name">{t("Язык интерфейса")}</div>
            {@render chips(
              choices<"ru" | "en">(["ru", "en"], language.current, (o) => o === "ru" ? t("Русский") : "English", setLanguage),
              t("Язык интерфейса"),
            )}
          </div>
        {/if}
      </div>
    </div>
  </div>
</div>

<ChangeProtection open={changingPassphrase} onclose={() => (changingPassphrase = false)} />
<RenameVault open={renaming} onclose={() => (renaming = false)} />

<style>
  .screen {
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
    padding: 0 16px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-chrome);
  }

  header :global(.btn) {
    height: 36px;
  }

  .spacer {
    width: 120px;
  }

  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  nav {
    width: 260px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 24px 12px;
    border-right: 1px solid var(--line);
    background: var(--bg-chrome);
  }

  .nav-title {
    padding: 0 12px 12px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-subtle);
  }

  .tab {
    height: 40px;
    padding: 0 12px;
    border-radius: var(--radius);
    color: var(--text-muted);
    font-weight: 500;
  }

  .tab:hover {
    background: var(--bg-hover);
  }

  .tab.on {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--text-strong);
  }

  .version {
    margin-top: auto;
    padding: 12px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-faint);
  }

  .content {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 32px 48px 40px;
  }

  .inner {
    max-width: 640px;
    display: flex;
    flex-direction: column;
    gap: 28px;
  }

  h1 {
    font-size: 24px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
  }

  .row.stacked {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }

  .name {
    font-weight: 500;
  }

  .hint {
    margin-top: 2px;
    font-size: 13px;
    color: var(--text-subtle);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .chip {
    height: 36px;
    padding: 0 14px;
    border-radius: var(--radius);
    border: 1px solid var(--line-strong);
    color: var(--text-2);
    font-weight: 500;
  }

  .chip:hover {
    background: var(--bg-hover-strong);
  }

  .chip.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--text-strong);
  }

  .switch {
    position: relative;
    width: 44px;
    height: 26px;
    flex: none;
    border-radius: 999px;
    background: var(--line-dashed);
    transition: background 0.15s;
  }

  .switch span {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #fff;
    transition: left 0.15s;
  }

  .switch.on {
    background: var(--accent);
  }

  .switch.on span {
    left: 21px;
  }

  .file-row {
    display: flex;
    gap: 10px;
    align-items: center;
  }

  .file {
    flex: 1;
    min-width: 0;
    height: 40px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 14px;
    border-radius: var(--radius);
    border: 1px solid var(--line);
    background: var(--bg-chrome);
    font-size: 13px;
    color: var(--text-muted);
    overflow: hidden;
    white-space: nowrap;
  }

  .keys {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  h2 {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-muted);
  }

  dl {
    display: flex;
    flex-direction: column;
    gap: 1px;
    background: var(--line);
    border: 1px solid var(--line);
    border-radius: 10px;
    overflow: hidden;
  }

  .key-row {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr);
    align-items: center;
    gap: 16px;
    min-height: 44px;
    padding: 6px 16px;
    background: var(--bg-panel);
  }

  dt {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  dd {
    color: var(--text-2);
  }

  kbd {
    min-width: 26px;
    height: 26px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0 7px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    border-bottom-width: 2px;
    background: var(--bg-chrome);
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text);
  }

  .or {
    margin: 0 4px;
    font-size: 12px;
    color: var(--text-subtle);
  }

  .plus {
    font-size: 12px;
    color: var(--text-faint);
  }

  .swatches {
    display: flex;
    gap: 12px;
  }

  .swatch {
    width: 44px;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    border: 2px solid transparent;
  }

  .swatch.on {
    border-color: var(--text);
  }

  .swatch span {
    width: 30px;
    height: 30px;
    border-radius: 50%;
  }

  /* Узкий экран: сначала список разделов во всю ширину, раздел — отдельным экраном. */
  @media (max-width: 640px) {
    .spacer {
      width: 0;
    }

    .body {
      flex-direction: column;
    }

    .body.open nav,
    .body.listing .content {
      display: none;
    }

    nav {
      flex: 1;
      width: auto;
      padding: 16px 12px;
      border-right: 0;
    }

    .nav-title {
      padding: 0 12px 8px;
      font-family: var(--font-sans);
      font-size: 24px;
      font-weight: 600;
      color: var(--text-strong);
    }

    .tab {
      height: 52px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 16px;
      color: var(--text);
    }

    .tab.on {
      background: none;
    }

    .content {
      padding: 20px 16px 32px;
    }

    .row {
      flex-wrap: wrap;
      gap: 12px;
    }

    .row:not(.stacked) > :first-child {
      flex: 1 1 200px;
    }

    /* Длинный путь — на своей строке и переносится, кнопки под ним. */
    .file-row {
      flex-wrap: wrap;
    }

    .file {
      flex-basis: 100%;
      height: auto;
      min-height: 40px;
      padding: 10px 14px;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>
