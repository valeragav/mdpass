<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { isTauri } from "@tauri-apps/api/core";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { IS_MOBILE } from "../lib/platform";
  import { api, errorText, type EntryPlacement, type EntryTemplate, type EntryView, type FieldInput } from "../lib/api";
  import { templateIcons } from "../lib/entryIcons";
  import { isSecretName, parsePath, parseTags } from "../lib/entryText";
  import { app, go } from "../lib/nav.svelte";
  import { showToast } from "../lib/toast.svelte";
  import Button from "../lib/ui/Button.svelte";
  import ConfirmDialog from "../lib/ui/ConfirmDialog.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import IconButton from "../lib/ui/IconButton.svelte";
  import Logo from "../lib/ui/Logo.svelte";
  import { collapsed, currentSection, deleteEntry, loadEntries, pathKey, vault } from "../lib/vault.svelte";
  import { language, t as tr, type Translation } from "../lib/language.svelte";

  /// Запись, которую правим. `null` — новая запись.
  let { entry: entryProp, placement = null }: { entry: EntryView | null; placement?: EntryPlacement | null } = $props();
  // Форма заполняется один раз. При смене записи экран создаётся заново через {#key}.
  const entry = untrack(() => entryProp);

  interface Row {
    uid: number;
    key: string;
    value: string;
    secret: boolean;
    shown: boolean;
    /// Номер поля в исходной записи, пока значение секрета не трогали.
    keepFrom: number | null;
    /// Секрет показали глазом: откуда он и каким пришёл. Пока значение то же, правкой
    /// это не считается, и в Rust уходит номер поля, а не сам секрет.
    revealedFrom: number | null;
    revealedValue: string | null;
  }

  const TEMPLATES: { id: EntryTemplate; label: Translation; fields: [string, boolean][] }[] = [
    { id: "empty", label: "Пустая", fields: [["", false]] },
    { id: "server", label: "Сервер", fields: [["ssh", false], ["password", true]] },
    { id: "db", label: "База данных", fields: [["host", false], ["port", false], ["user", false], ["password", true]] },
    { id: "site", label: "Сайт", fields: [["url", false], ["login", false], ["password", true]] },
    { id: "token", label: "Токен", fields: [["user", false], ["token", true]] },
    { id: "email", label: "Почта", fields: [["login", false], ["password", true]] },
  ];

  let nextUid = 1;
  const row = (key: string, value: string, secret: boolean, keepFrom: number | null = null): Row => ({
    uid: nextUid++,
    key,
    value,
    secret,
    shown: false,
    keepFrom,
    revealedFrom: null,
    revealedValue: null,
  });

  /// Номер исходного поля, значение которого не меняли: скрытое или только показанное.
  const kept = (r: Row) => r.keepFrom ?? (r.revealedFrom !== null && r.value === r.revealedValue ? r.revealedFrom : null);

  // Поле «note» редактируется отдельным многострочным полем, как в дизайне.
  const noteIndex = entry ? entry.fields.findIndex((f) => f.key.toLowerCase() === "note" && !f.secret) : -1;

  // Слеш в названии существующего раздела может быть частью заголовка Markdown.
  const initialSection = untrack(() => entry?.path ?? currentSection());
  let chosenPath = $state(initialSection);
  const initial = (() => {
    if (!entry) {
      // Новая запись попадает в раздел, выбранный в списке, или в раздел выбранной записи.
      return { path: chosenPath.join(" / "), title: "", tags: "", note: "" };
    }
    return {
      path: entry.path.join(" / "),
      title: entry.title,
      tags: entry.tags.join(", "),
      note: noteIndex >= 0 ? (entry.fields[noteIndex].value ?? "") : "",
    };
  })();

  let path = $state(initial.path);
  const sectionPath = () => path === chosenPath.join(" / ") ? chosenPath : parsePath(path);
  let title = $state(initial.title);
  let tags = $state(initial.tags);
  let favorite = $state(entry?.favorite ?? false);
  let note = $state(initial.note);
  let template = $state<EntryTemplate>(entry?.template ?? "empty");
  let rows = $state<Row[]>(
    entry
      ? entry.fields
          .map((f, i) => ({ f, i }))
          .filter(({ i }) => i !== noteIndex)
          .map(({ f, i }) => row(f.key, f.value ?? "", f.secret, f.secret ? i : null))
      : TEMPLATES[0].fields.map(([key, secret]) => row(key, "", secret)),
  );

  let busy = $state(false);
  let error = $state<string | null>(null);
  let askLeave = $state(false);
  let askDelete = $state(false);
  let closeAfterLeave = false;
  onMount(() => {
    if (!isTauri() || IS_MOBILE) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWindow().onCloseRequested((event) => {
      if (dirty) { event.preventDefault(); closeAfterLeave = true; askLeave = true; }
    }).then((stop) => { if (disposed) stop(); else unlisten = stop; });
    return () => { disposed = true; unlisten?.(); };
  });
  let pendingTemplate = $state<EntryTemplate | null>(null);
  let generatorRow = $state<Row | null>(null);
  let generated = $state("");
  let generatorLength = $state(20);
  let generatorOptions = $state({ lowercase: true, uppercase: true, digits: true, symbols: true });
  let generatorError = $state<string | null>(null);
  let generateEpoch = 0;
  const revealTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const revealRequests = new Map<number, number>();
  let revealEpoch = 0;

  const snapshot = () =>
    JSON.stringify({
      path: sectionPath(),
      title: title.trim(),
      tags: parseTags(tags),
      favorite,
      template,
      note: note.trim(),
      rows: rows.map((r) => [r.key.trim(), kept(r) ?? r.value, r.secret]),
    });
  const start = snapshot();
  let dirty = $derived(snapshot() !== start);

  let pathChips = $derived([...new Map(vault.entries.filter((e) => e.path.length).map((e) => [JSON.stringify(e.path), e.path]))].slice(0, 8));
  let canSave = $derived(title.trim().length > 0 && !busy);

  // ---- Подсказки тегов ----------------------------------------------------
  // Под полем — теги из хранилища, частые первыми. Набранный после последней запятой
  // кусок сужает список, щелчок по тегу заменяет этот кусок.

  let tagsInput: HTMLInputElement | undefined = $state();

  let knownTags = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const e of vault.entries) for (const t of e.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
  });

  let tagFragment = $derived(tags.split(",").at(-1)!.trim().replace(/^\[/, "").toLowerCase());

  let tagChips = $derived.by(() => {
    const chosen = new Set(parseTags(tags));
    return knownTags.filter((t) => !chosen.has(t) && t.toLowerCase().includes(tagFragment)).slice(0, 12);
  });

  function addTag(tag: string) {
    const before = parseTags(tags.split(",").slice(0, -1).join(","));
    tags = [...before, tag].join(", ") + ", ";
    tagsInput?.focus();
  }

  function pickTemplate(id: EntryTemplate) {
    if (id === template) return;
    if (entry) {
      template = id;
      return;
    }
    if (rows.some((r) => r.value !== "" || (r.key !== "" && !TEMPLATES.find((t) => t.id === template)?.fields.some(([key]) => key === r.key)))) {
      pendingTemplate = id;
      return;
    }
    applyTemplate(id);
  }

  function applyTemplate(id: EntryTemplate) {
    const t = TEMPLATES.find((x) => x.id === id)!;
    template = id;
    rows = t.fields.map(([key, secret]) => row(key, "", secret));
  }

  function setKey(r: Row, key: string) {
    r.key = key;
    // Поле с «секретным» именем всегда секретное.
    if (isSecretName(key)) r.secret = true;
  }

  function setValue(r: Row, value: string) {
    revealRequests.set(r.uid, (revealRequests.get(r.uid) ?? 0) + 1);
    r.value = value;
    r.keepFrom = null;
  }

  async function toggleShown(r: Row) {
    if (r.shown) { hideRow(r); return; }
    const epoch = revealEpoch;
    const request = (revealRequests.get(r.uid) ?? 0) + 1;
    revealRequests.set(r.uid, request);
    if (!r.shown && r.keepFrom !== null && entry) {
      try {
        const value = await api.revealField(entry.id, r.keepFrom);
        if (epoch !== revealEpoch || revealRequests.get(r.uid) !== request || !rows.includes(r)) return;
        r.value = value;
        r.revealedFrom = r.keepFrom;
        r.revealedValue = r.value;
        r.keepFrom = null;
      } catch (err) {
        error = errorText(err);
        return;
      }
    }
    r.shown = true;
    scheduleHide(r);
  }

  function hideRow(r: Row) {
    clearTimeout(revealTimers.get(r.uid));
    revealTimers.delete(r.uid);
    revealRequests.set(r.uid, (revealRequests.get(r.uid) ?? 0) + 1);
    r.shown = false;
    if (r.revealedFrom !== null && r.value === r.revealedValue) {
      r.value = "";
      r.keepFrom = r.revealedFrom;
      r.revealedFrom = null;
      r.revealedValue = null;
    }
  }

  function scheduleHide(r: Row) {
    clearTimeout(revealTimers.get(r.uid));
    revealTimers.set(r.uid, setTimeout(() => hideRow(r), app.settings.revealSeconds * 1000));
  }

  function hideAll() {
    revealEpoch++;
    for (const r of rows) if (r.shown) hideRow(r);
  }

  function openGenerator(r: Row) {
    generateEpoch++;
    generatorRow = r;
    generated = "";
    generatorError = null;
  }

  async function generate() {
    generatorError = null;
    const epoch = ++generateEpoch;
    const row = generatorRow;
    const length = generatorLength;
    const options = { ...generatorOptions };
    try {
      const value = await api.generatePassword(length, options);
      if (epoch === generateEpoch && row === generatorRow && length === generatorLength && JSON.stringify(options) === JSON.stringify(generatorOptions)) generated = value;
    } catch (err) {
      if (epoch === generateEpoch && row === generatorRow) { generated = ""; generatorError = errorText(err); }
    }
  }

  function useGenerated() {
    if (!generatorRow || !generated || !rows.includes(generatorRow)) return;
    hideRow(generatorRow);
    setValue(generatorRow, generated);
    generatorRow.revealedFrom = null;
    generatorRow.revealedValue = null;
    generated = "";
    generatorRow = null;
  }

  // Высота следует за текстом; размер шрифта остаётся обычным.
  function resizeGenerated(node: HTMLTextAreaElement, _value: string) {
    function resize() {
      if (!node.isConnected || !node.clientWidth) return;
      node.style.height = "auto";
      node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
    }
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      resize();
    });
    observer.observe(node);
    void document.fonts.ready.then(resize);
    return { update: () => { void tick().then(resize); }, destroy: () => observer.disconnect() };
  }

  // ---- Порядок полей ------------------------------------------------------
  // Поле перетаскивается за ручку слева или переносится Alt+↑ / Alt+↓. Порядок полей
  // в файле — тот же, что здесь.

  function moveRow(from: number, to: number) {
    if (to < 0 || to >= rows.length || to === from) return;
    const [moved] = rows.splice(from, 1);
    rows.splice(to, 0, moved);
  }

  async function onFieldKey(event: KeyboardEvent, r: Row, needAlt = true) {
    if (needAlt !== event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    // Строка переезжает в DOM, и фокус с неё слетает: возвращаем его.
    const focused = document.activeElement as HTMLElement | null;
    const from = rows.indexOf(r);
    moveRow(from, from + (event.key === "ArrowUp" ? -1 : 1));
    await tick();
    focused?.focus();
  }

  let draggingUid = $state<number | null>(null);

  function startDrag(event: PointerEvent, r: Row) {
    if (event.button !== 0) return;
    event.preventDefault();
    draggingUid = r.uid;
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", stopDrag, { once: true });
    window.addEventListener("pointercancel", stopDrag, { once: true });
  }

  function onDragMove(event: PointerEvent) {
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-field]");
    if (!over || draggingUid === null) return;
    const from = rows.findIndex((x) => x.uid === draggingUid);
    const to = rows.findIndex((x) => String(x.uid) === over.dataset.field);
    if (to >= 0) moveRow(from, to);
  }

  function stopDrag() {
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", stopDrag);
    window.removeEventListener("pointercancel", stopDrag);
    draggingUid = null;
  }

  onDestroy(() => { stopDrag(); hideAll(); for (const timer of revealTimers.values()) clearTimeout(timer); });

  // Пока запись правят, синхронизация не меняет записи: номер записи остаётся верным,
  // а правка не наложится на версию из облака посреди ввода.
  api.cloudHold(true).catch(() => {});
  onDestroy(() => {
    api.cloudHold(false).catch(() => {});
  });

  function draft() {
    // Поля без ключа и пустые поля из шаблона в файл не пишутся.
    const fields: FieldInput[] = rows
      .filter((r) => r.key.trim() && (r.value.trim() || kept(r) !== null))
      .map((r) => ({
        key: r.key.trim(),
        value: kept(r) === null ? r.value : null,
        secret: r.secret,
        keepFrom: kept(r),
      }));
    if (note.trim()) fields.push({ key: "note", value: note, secret: false, keepFrom: null });
    return { path: sectionPath(), title: title.trim(), tags: parseTags(tags), favorite, template, fields };
  }

  async function save(): Promise<boolean> {
    if (!canSave) return false;
    busy = true;
    error = null;
    try {
      if (entry) {
        await api.updateEntry(entry.id, draft());
        vault.selectedId = entry.id;
      } else {
        const data = draft();
        const position = pathKey(data.path) === pathKey(initialSection) ? placement : null;
        vault.selectedId = await api.addEntry(data, position);
        if (position) {
          data.path.forEach((_, i) => collapsed.delete(pathKey(data.path.slice(0, i + 1))));
        }
      }
      // После сохранения справа — сама запись, а не список раздела.
      vault.selectedSection = null;
      await loadEntries();
      showToast(entry ? tr("Изменения сохранены") : tr("Запись добавлена"));
      go("main");
      if (closeAfterLeave) { await tick(); await getCurrentWindow().close(); }
      return true;
    } catch (err) {
      error = errorText(err);
      return false;
    } finally {
      busy = false;
    }
  }

  // Ctrl+S — сохранить, Esc — назад (с вопросом, если есть правки).
  function onKey(event: KeyboardEvent) {
    // Открыт свой или чужой диалог (например, «файл изменён»): Esc и Ctrl+S — его.
    if (askLeave || askDelete || document.querySelector("dialog[open]")) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === "s" || key === "ы")) {
      event.preventDefault();
      save();
    } else if (event.key === "Escape") {
      event.preventDefault();
      leave();
    }
  }

  function leave() {
    if (dirty) askLeave = true;
    else go("main");
  }

  async function confirmDelete() {
    if (!entry) return;
    askDelete = false;
    try {
      await deleteEntry(entry.id, entry.title);
      go("main");
    } catch (err) {
      error = errorText(err);
    }
  }

  let fileName = $derived(app.vault?.name.replace(/\.age$/, "") ?? "vault.md");
</script>

<svelte:window onkeydown={onKey} onblur={hideAll} onbeforeunload={(event) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } }} />
<svelte:document onvisibilitychange={() => { if (document.hidden) hideAll(); }} />

<div class="screen">
  <header>
    <Button variant="ghost" size="sm" icon="back" back onclick={leave}>{tr("Назад")}</Button>
    <Logo size="sm" />
    <div class="file mono">
      <Icon name="lock" size={14} />
      <span>{app.vault?.name}</span>
    </div>
  </header>

  <div class="body">
    <form
      class="form"
      onsubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div class="scroll content">
        <div class="inner">
          <div class="heading">
            <h1>{entry ? tr("Редактирование записи") : tr("Новая запись")}</h1>
            {#if entry}<p class="sub">{entry.title}</p>{/if}
          </div>

          <div class="group">
            <div class="label">{tr("Шаблон")}</div>
            <div class="chips">
              {#each TEMPLATES as t (t.id)}
                <button
                  type="button"
                  class="chip"
                  class:on={template === t.id}
                  aria-pressed={template === t.id}
                  onclick={() => pickTemplate(t.id)}
                ><Icon name={templateIcons[t.id]} size={14} />{tr(t.label)}</button>
              {/each}
            </div>
          </div>

          <div class="two">
            <div class="group">
              <label for="path">{tr("Раздел")}</label>
              <input id="path" class="input mono" bind:value={path} placeholder="work / server" spellcheck="false" />
            </div>
            <div class="group">
              <label for="title">{tr("Название")}</label>
              <!-- svelte-ignore a11y_autofocus -->
              <input
                id="title"
                class="input"
                bind:value={title}
                autofocus={!entry}
              />
            </div>
          </div>
          {#if pathChips.length > 0}
            <div class="existing">
              <span>{tr("Существующие:")}</span>
              {#each pathChips as [key, parts] (key)}
                <button type="button" class="path-chip mono" class:on={JSON.stringify(sectionPath()) === key} onclick={() => {
                  chosenPath = parts;
                  path = parts.join(" / ");
                }}>{parts.join(" / ")}</button>
              {/each}
            </div>
          {/if}

          <div class="group">
            <div class="label">{tr("Поля")}</div>
            <div class="fields">
              {#each rows as r (r.uid)}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="field"
                  class:dragging={draggingUid === r.uid}
                  data-field={r.uid}
                  onkeydown={(e) => onFieldKey(e, r)}
                >
                  <button
                    type="button"
                    class="grip"
                    aria-label={`${tr("Переместить поле")} ${r.key || tr("без названия")}`}
                    title={tr("Перетащите, чтобы поменять порядок. С клавиатуры — Alt+↑ и Alt+↓")}
                    onpointerdown={(e) => startDrag(e, r)}
                    onkeydown={(e) => {
                      // На самой ручке поле переносят просто стрелки.
                      e.stopPropagation();
                      onFieldKey(e, r, false);
                    }}
                    disabled={rows.length < 2}
                  >
                    <Icon name="grip" size={16} stroke={2.5} />
                  </button>
                  <input
                    class="input key mono"
                    value={r.key}
                    oninput={(e) => setKey(r, e.currentTarget.value)}
                    placeholder={tr("ключ")}
                    aria-label={tr("Ключ поля")}
                    spellcheck="false"
                  />
                  {#if r.value.includes("\n") && (!r.secret || r.shown)}
                    <!-- Многострочное значение (ключ PEM, длинная заметка): в однострочном
                         поле переводы строк пропали бы при сохранении. -->
                    <textarea
                      class="input mono multi"
                      value={r.value}
                      oninput={(e) => setValue(r, e.currentTarget.value)}
                      rows={Math.min(8, r.value.split("\n").length)}
                      aria-label={`${tr("Значение поля")} ${r.key || tr("без названия")}`}
                      autocomplete="off"
                      spellcheck="false"
                    ></textarea>
                  {:else}
                    <input
                      class="input mono"
                      type={r.secret && !r.shown ? "password" : "text"}
                      value={r.secret && !r.shown && r.value.includes("\n") ? "" : r.value}
                      readonly={r.secret && !r.shown && r.value.includes("\n")}
                      oninput={(e) => setValue(r, e.currentTarget.value)}
                      placeholder={r.secret && !r.shown && r.value.includes("\n") ? tr("•••••••• (показать для правки)") : r.keepFrom !== null ? tr("•••••••• (без изменений)") : tr("значение")}
                      aria-label={`${tr("Значение поля")} ${r.key || tr("без названия")}`}
                      autocomplete="off"
                      spellcheck="false"
                    />
                  {/if}
                  <div class="field-actions">
                    {#if r.secret}
                      <IconButton icon="generate" label={tr("Сгенерировать пароль")} onclick={() => openGenerator(r)} />
                      <IconButton
                        icon={r.shown ? "eye-off" : "eye"}
                        label={r.shown ? tr("Скрыть значение") : tr("Показать значение")}
                        onclick={() => toggleShown(r)}
                      />
                    {/if}
                    <button
                      type="button"
                      class="lock"
                      class:on={r.secret}
                      aria-pressed={r.secret}
                      aria-label={tr("Скрывать значение")}
                      title={isSecretName(r.key) ? tr("Поле с таким именем всегда скрыто") : tr("Скрывать значение")}
                      disabled={isSecretName(r.key)}
                      onclick={() => {
                        r.secret = !r.secret;
                        r.shown = false;
                      }}
                    >
                      <Icon name={r.secret ? "lock" : "unlock"} size={18} />
                    </button>
                    <IconButton
                      icon="close"
                      label={tr("Удалить поле")}
                      onclick={() => (rows = rows.filter((x) => x.uid !== r.uid))}
                    />
                  </div>
                </div>
              {/each}
            </div>
            <div>
              <button type="button" class="add" onclick={() => rows.push(row("", "", false))}>
                <Icon name="plus" stroke={2} />
                {tr("Добавить поле")}
              </button>
            </div>
          </div>

          <div class="group">
            <label for="tags">{tr("Теги")}</label>
            <input
              id="tags"
              class="input mono"
              bind:this={tagsInput}
              bind:value={tags}
              placeholder="work, server, prod"
              autocomplete="off"
              spellcheck="false"
            />
            {#if tagChips.length > 0}
              <div class="existing tag-hints">
                <span>{tr("Существующие:")}</span>
                {#each tagChips as t (t)}
                  <button type="button" class="path-chip mono" title={tr("Добавить тег")} onclick={() => addTag(t)}>{t}</button>
                {/each}
              </div>
            {/if}
            <span class="note">{tr("Через запятую. В файле запишутся как [work], [server]")}</span>
          </div>

          <div>
            <button type="button" class="chip star" class:on={favorite} aria-pressed={favorite} onclick={() => (favorite = !favorite)}>
              <Icon name="star" fill={favorite ? "currentColor" : "none"} />
              {tr("В избранном")}
            </button>
          </div>

          <div class="group">
            <label for="note">{tr("Заметка")}</label>
            <textarea id="note" class="input" bind:value={note} placeholder={tr("Необязательно")} rows="3"></textarea>
          </div>
        </div>
      </div>

      <div class="bar">
        {#if error}
          <p class="error" role="alert"><Icon name="error" /><span>{error}</span></p>
        {:else}
          <span class="note">{tr("После сохранения запись попадёт в")} {fileName}, {tr("файл будет зашифрован заново")}</span>
        {/if}
        <div class="bar-actions">
          {#if entry}
            <Button variant="ghost" icon="trash" onclick={() => (askDelete = true)}>{tr("Удалить запись")}</Button>
          {/if}
          <Button onclick={leave}>{tr("Отмена")}</Button>
          <Button variant="primary" type="submit" icon="check" disabled={!canSave}>
            {busy ? tr("Сохраняем…") : entry ? tr("Сохранить") : tr("Сохранить запись")}
          </Button>
        </div>
      </div>
    </form>

  </div>
</div>

<ConfirmDialog open={pendingTemplate !== null} title={tr("Сменить шаблон?")} oncancel={() => (pendingTemplate = null)}>
  {tr("Введённые поля будут удалены.")}
  {#snippet actions()}
    <Button onclick={() => (pendingTemplate = null)}>{tr("Отмена")}</Button>
    <Button variant="primary" onclick={() => { if (pendingTemplate) applyTemplate(pendingTemplate); pendingTemplate = null; }}>{tr("Сменить шаблон")}</Button>
  {/snippet}
</ConfirmDialog>

<ConfirmDialog formLayout open={generatorRow !== null} title={tr("Генератор пароля")} oncancel={() => { generatorRow = null; generated = ""; }}>
  <div class="generator">
    <label>{tr("Длина")} <input type="number" min="8" max="128" bind:value={generatorLength} oninput={() => (generated = "")} /></label>
    {#each ["lowercase", "uppercase", "digits", "symbols"] as kind}
      <label><input type="checkbox" bind:checked={generatorOptions[kind as keyof typeof generatorOptions]} onchange={() => (generated = "")} />{tr(({ lowercase: "Строчные", uppercase: "Прописные", digits: "Цифры", symbols: "Символы" } as const)[kind as keyof typeof generatorOptions])}</label>
    {/each}
    {#if generated}
      <textarea class="generated-password mono" use:resizeGenerated={generated} readonly rows="1" value={generated} aria-label={tr("Новый пароль")} autocomplete="off" spellcheck="false"></textarea>
    {/if}
    {#if generatorError}<p role="alert">{generatorError}</p>{/if}
  </div>
  {#snippet actions()}
    <Button onclick={() => { generatorRow = null; generated = ""; }}>{tr("Отмена")}</Button>
    <Button onclick={generate}>{tr("Сгенерировать")}</Button>
    <Button variant="primary" disabled={!generated} onclick={useGenerated}>{tr("Использовать")}</Button>
  {/snippet}
</ConfirmDialog>

<ConfirmDialog open={askLeave} title={tr("Сохранить изменения?")} oncancel={() => { askLeave = false; closeAfterLeave = false; }}>
  {entry ? `${tr("Вы изменили запись")} «${entry.title}».` : tr("Вы начали новую запись.")} {tr("Если выйти без сохранения, правки пропадут.")}
  {#snippet actions()}
    <div class="spread">
      <button type="button" class="discard" onclick={async () => { go("main"); if (closeAfterLeave) { await tick(); await getCurrentWindow().close(); } }}>{tr("Не сохранять")}</button>
      <div class="bar-actions">
        <Button autofocus onclick={() => { askLeave = false; closeAfterLeave = false; }}>{tr("Отмена")}</Button>
        <Button
          variant="primary"
          disabled={!canSave}
          onclick={async () => {
            askLeave = false;
            if (!await save()) closeAfterLeave = false;
          }}>{tr("Сохранить")}</Button
        >
      </div>
    </div>
  {/snippet}
</ConfirmDialog>

{#if entry}
  <ConfirmDialog
    open={askDelete}
    title={language.current === "en" ? `${tr("Удалить запись?")} ${entry.title}` : `Удалить «${entry.title}»?`}
    icon="trash"
    tone="danger"
    oncancel={() => (askDelete = false)}
  >
    {tr("Запись исчезнет из")} {fileName}.
    {#if app.settings.backupsEnabled}{tr("Перед удалением создаётся резервная копия, из неё запись можно вернуть.")}{/if}
    {#snippet actions()}
      <Button autofocus onclick={() => (askDelete = false)}>{tr("Отмена")}</Button>
      <Button variant="danger" icon="trash" onclick={confirmDelete}>{tr("Удалить")}</Button>
    {/snippet}
  </ConfirmDialog>
{/if}

<style>
  .generator { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin-top: 8px; }
  .generator label { display: flex; align-items: center; gap: 10px; }
  .generator input[type="number"] { width: 72px; padding: 6px; border: 1px solid var(--line-strong); border-radius: var(--radius); }
  .generated-password {
    display: block;
    width: 100%;
    padding: 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-chrome);
    color: var(--text);
    font-size: 15px;
    line-height: 24px;
    white-space: pre-wrap;
    word-break: break-all;
    overflow-wrap: anywhere;
    overflow: hidden;
    resize: none;
    user-select: text;
  }
  .generator p { color: var(--danger); }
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
    color: var(--text-muted);
  }

  .file {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--bg-panel);
    font-size: 12px;
    color: var(--text-subtle);
  }

  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .form {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 28px 40px 24px;
  }

  .inner {
    max-width: 720px;
    display: flex;
    flex-direction: column;
    gap: 26px;
  }

  .heading {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  h1 {
    font-size: 26px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .sub {
    color: var(--text-subtle);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  label,
  .label {
    font-weight: 500;
  }

  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  .input {
    width: 100%;
    height: var(--control-h);
    padding: 0 14px;
    border-radius: var(--radius);
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
    color: var(--text);
  }

  textarea.input {
    height: auto;
    padding: 12px 14px;
    resize: vertical;
    min-height: 84px;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .chip {
    height: 36px;
    padding: 0 16px;
    border-radius: var(--radius);
    font-weight: 500;
    border: 1px solid var(--line-strong);
    color: var(--text-2);
  }

  .chip:hover,
  .path-chip:hover,
  .add:hover {
    background: var(--bg-hover-strong);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .chip.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--text-strong);
  }

  .star {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .star.on {
    color: var(--accent);
  }

  .existing {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: -14px;
    font-size: 12px;
    color: var(--text-subtle);
  }

  .existing.tag-hints {
    margin-top: 0;
  }

  .path-chip {
    height: 28px;
    padding: 0 10px;
    border-radius: 6px;
    font-size: 12px;
    border: 1px solid var(--line-strong);
    color: var(--text-muted);
  }

  .path-chip.on {
    border-color: var(--accent);
    color: var(--accent);
  }

  .fields {
    display: flex;
    flex-direction: column;
    gap: 1px;
    background: var(--line);
    border: 1px solid var(--line);
    border-radius: 10px;
    overflow: hidden;
  }

  .field {
    display: grid;
    grid-template-columns: auto 150px minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    padding: 8px 8px 8px 4px;
    background: var(--bg-panel);
  }

  /* Перетаскиваемое поле */
  .field.dragging {
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-panel));
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .grip {
    width: 24px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 6px;
    color: var(--text-faint);
    cursor: grab;
    touch-action: none;
  }

  .grip:hover:not(:disabled) {
    color: var(--text-muted);
    background: var(--bg-hover);
  }

  .grip:disabled {
    cursor: default;
    opacity: 0.4;
  }

  .field.dragging .grip {
    cursor: grabbing;
    color: var(--accent);
  }

  .field .input {
    height: 40px;
    padding: 0 12px;
    background: var(--bg-chrome);
    font-size: 14px;
  }

  .field textarea.multi {
    height: auto;
    padding: 8px 12px;
    resize: vertical;
    white-space: pre;
  }

  .field .key {
    color: var(--text-muted);
    font-size: 13px;
  }

  .field-actions {
    display: flex;
    gap: 2px;
  }

  .lock {
    width: 40px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius);
    color: var(--text-subtle);
  }

  .lock.on {
    color: var(--accent);
  }

  .lock:hover:not(:disabled) {
    background: var(--bg-hover-strong);
  }

  .lock:disabled {
    opacity: 1;
    cursor: default;
  }

  .add {
    height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    border-radius: var(--radius);
    border: 1px dashed var(--line-dashed);
    color: var(--text-2);
    font-weight: 500;
  }

  .note {
    font-size: 12px;
    color: var(--text-subtle);
  }

  .bar {
    flex: none;
    min-height: 68px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 40px;
    border-top: 1px solid var(--line);
    background: var(--bg-chrome);
  }

  .bar-actions {
    display: flex;
    gap: 10px;
  }

  .bar :global(.btn.ghost) {
    color: var(--danger-text);
  }

  .error {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    color: var(--danger-text);
    font-size: 13px;
  }

  .spread {
    width: 100%;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }

  .discard {
    height: var(--control-h);
    padding: 0 16px;
    border-radius: var(--radius);
    color: var(--danger-text);
    font-weight: 500;
  }

  .discard:hover {
    background: var(--bg-hover-strong);
  }


  /* Узкий экран: одна колонка; в строке поля ключ сверху, значение под ним во всю
     ширину; кнопки сохранения — внизу во всю ширину, пояснение над ними не нужно. */
  @media (max-width: 640px) {
    .file {
      display: none;
    }

    .content {
      padding: 20px 16px 24px;
    }

    .two {
      grid-template-columns: minmax(0, 1fr);
    }

    .field {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        "grip key actions"
        "grip value value";
      row-gap: 8px;
    }

    .field > .grip {
      grid-area: grip;
    }

    .field > .key {
      grid-area: key;
    }

    .field > .input:not(.key) {
      grid-area: value;
    }

    .field > .field-actions {
      grid-area: actions;
    }

    .bar {
      flex-direction: column;
      align-items: stretch;
      padding: 12px 16px;
    }

    .bar > .note {
      display: none;
    }

    .bar-actions {
      flex-wrap: wrap;
    }

    .bar-actions > :global(.btn) {
      flex: 1 1 auto;
    }

    .spread {
      flex-direction: column-reverse;
      align-items: stretch;
    }
  }
</style>
