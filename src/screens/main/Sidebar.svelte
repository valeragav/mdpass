<script lang="ts" module>
  // Раскрыт ли длинный список избранного.
  let favoritesOpen = $state(false);
  // Телефон: избранное свёрнуто до заголовка, чтобы осталось место под разделы.
  // Запоминается на этом устройстве. Хранилище браузера может быть недоступно.
  const HIDDEN_KEY = "mdpass.favoritesHidden";
  let favoritesHidden = $state(readHidden());

  function readHidden(): boolean {
    try {
      return localStorage.getItem(HIDDEN_KEY) === "1";
    } catch {
      return false;
    }
  }

  function setHidden(hidden: boolean) {
    favoritesHidden = hidden;
    try {
      localStorage.setItem(HIDDEN_KEY, hidden ? "1" : "0");
    } catch {
      // Не запомнится до перезапуска, сворачивание всё равно работает.
    }
  }
</script>

<script lang="ts">
  import { t } from "../../lib/language.svelte";
  import { layout, openDetail } from "../../lib/layout.svelte";
  import { onDestroy, tick } from "svelte";
  import { api, errorText, type EntryView } from "../../lib/api";
  import { app, go } from "../../lib/nav.svelte";
  import { showToast } from "../../lib/toast.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { entryIcon } from "../../lib/entryIcons";
  import { isNavKey, keyNav, scrollToCursor } from "../../lib/keys.svelte";
  import { collapsed, entryHint, favoritesInOrder, loadEntries, pathKey, vault } from "../../lib/vault.svelte";

  interface Props {
    /// Записи после поиска и фильтра по тегу.
    visible: EntryView[];
    query: string;
    tag: string;
    ondelete: (entry: EntryView) => void;
  }

  let { visible, query = $bindable(), tag = $bindable(), ondelete }: Props = $props();

  type GroupRow = { kind: "group"; key: string; depth: number; label: string; path: string[] };
  type EntryRow = { kind: "entry"; key: string; depth: number; entry: EntryView };
  type Row = GroupRow | EntryRow;
  // Строки избранного: заголовок (если список длинный) и записи.
  type FavHeadRow = { kind: "fav-head"; key: string };
  type FavRow = { kind: "fav"; key: string; entry: EntryView };
  // Кнопка «Свернуть все» над разделами.
  type FoldersRow = { kind: "folders"; key: string };
  type NavRow = Row | FavHeadRow | FavRow | FoldersRow;

  const startsWith = (path: string[], prefix: string[]) => prefix.every((part, i) => path[i] === part);

  // Записи идут в порядке файла. Заголовок раздела ставим там, где путь меняется.
  let rows = $derived.by(() => {
    const out: Row[] = [];
    let last: string[] = [];
    for (const entry of visible) {
      entry.path.forEach((part, i) => {
        // Если раздел сменился на этом уровне, все более глубокие тоже начинаются заново.
        // Один и тот же раздел может встретиться в файле дважды, поэтому в ключе есть
        // номер первой записи после заголовка.
        if (last[i] !== part) {
          const path = entry.path.slice(0, i + 1);
          out.push({ kind: "group", key: `g:${entry.id}:${pathKey(path)}`, depth: i, label: part, path });
          last = [...last.slice(0, i), part];
        }
      });
      last = entry.path.slice();
      out.push({ kind: "entry", key: `e:${entry.id}`, depth: entry.path.length, entry });
    }
    return out;
  });

  // Во время поиска разделы раскрыты: иначе найденное могло бы оказаться внутри свёрнутого.
  let filtering = $derived(query.trim().length > 0 || tag.length > 0);

  function hiddenByCollapse(row: Row): boolean {
    if (filtering) return false;
    const path = row.kind === "group" ? row.path.slice(0, -1) : row.entry.path;
    return path.some((_, i) => collapsed.has(pathKey(path.slice(0, i + 1))));
  }

  let shown = $derived(rows.filter((row) => !hiddenByCollapse(row)));

  function toggle(group: GroupRow) {
    const key = pathKey(group.path);
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
  }

  // Избранное — над разделами, в порядке файла. Во время поиска не показывается:
  // найденное и так видно в списке.
  let favorites = $derived(filtering ? [] : favoritesInOrder(vault.entries));

  // Избранное стоит над списком и не уезжает с ним. Прокручивается оно в своей области:
  // видно 5 строк, а если раскрыть стрелкой у заголовка — 10. Высоты — в стилях `.fav-scroll`.
  // Стрелки клавиатуры в свёрнутом избранном ходят только по видимым пяти записям.
  const FAVORITES_SHOWN = 5;
  let favoritesLong = $derived(favorites.length > FAVORITES_SHOWN);
  let favoritesToggle = $derived(favorites.length > 0 && (layout.narrow || favoritesLong));
  let favoritesExpanded = $derived(layout.narrow ? !favoritesHidden : favoritesOpen);
  let favoritesByKeys = $derived(layout.narrow && favoritesHidden ? [] : favoritesOpen ? favorites : favorites.slice(0, FAVORITES_SHOWN));
  let favBox: HTMLElement | undefined = $state();

  function setFavoritesExpanded(open: boolean) {
    if (layout.narrow) setHidden(!open);
    else favoritesOpen = open;
  }

  function openFavorites() {
    layout.favorites = "list";
    cursorIn = "fav-head";
    if (document.activeElement instanceof HTMLElement && aside?.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    openFields();
  }

  // Все разделы списка разом: свернуть или, если уже все свёрнуты, развернуть.
  let groupKeys = $derived([...new Set(rows.filter((r) => r.kind === "group").map((r) => pathKey(r.path)))]);
  let allCollapsed = $derived(groupKeys.length > 0 && groupKeys.every((key) => collapsed.has(key)));
  let foldersAction = $derived(allCollapsed ? t("Развернуть все") : t("Свернуть все"));


  function toggleAll() {
    if (allCollapsed) collapsed.clear();
    else for (const key of groupKeys) collapsed.add(key);
  }

  // Все строки, по которым ходят стрелки: сначала избранное, потом «Свернуть все»,
  // разделы и записи. Во время поиска кнопка недоступна, и стрелки её пропускают.
  let navRows = $derived<NavRow[]>([
    ...(!filtering ? [{ kind: "fav-head", key: "fav-head" } as const] : []),
    ...favoritesByKeys.map((entry) => ({ kind: "fav", key: `f:${entry.id}`, entry }) as const),
    ...(groupKeys.length > 0 && !filtering ? [{ kind: "folders", key: "folders" } as const] : []),
    ...shown,
  ]);

  // ---- Стрелки -----------------------------------------------------------
  // Курсор списка — это выбранная строка: запись или раздел. Избранная запись есть
  // и в избранном, и в разделе, поэтому отдельно помним, где из двух стоит курсор.

  let cursorIn = $state<"list" | "fav" | "fav-head" | "folders">("list");
  // Курсор на кнопке, а не на записи или разделе.
  let onButton = $derived(cursorIn === "fav-head" || cursorIn === "folders");

  // Курсор в избранном, только пока выбранная запись там видна. Иначе он в разделе.
  let favCursor = $derived(
    cursorIn === "fav" && vault.selectedSection === null && favorites.some((e) => e.id === vault.selectedId),
  );

  function isCurrent(row: NavRow): boolean {
    switch (row.kind) {
      case "fav-head":
      case "folders":
        return cursorIn === row.kind;
      case "fav":
        return favCursor && row.entry.id === vault.selectedId;
      case "group":
        return !onButton && vault.selectedSection !== null && pathKey(vault.selectedSection) === pathKey(row.path);
      case "entry":
        return !onButton && !favCursor && vault.selectedSection === null && row.entry.id === vault.selectedId;
    }
  }

  function select(row: NavRow | undefined) {
    if (!row) return;
    if (row.kind === "fav-head" || row.kind === "folders") cursorIn = row.kind;
    else if (row.kind === "group") {
      layout.favorites = null;
      cursorIn = "list";
      vault.selectedSection = row.path;
    } else {
      layout.favorites = null;
      cursorIn = row.kind === "fav" ? "fav" : "list";
      vault.selectedId = row.entry.id;
      vault.selectedSection = null;
    }
    // Иначе Enter и пробел нажали бы кнопку, на которой раньше щёлкнули мышью.
    if (document.activeElement instanceof HTMLElement && aside?.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    scrollToCursor(() => [...(aside?.querySelectorAll<HTMLElement>("[data-nav]") ?? [])].find((el) => el.dataset.nav === row.key));
  }

  let search: HTMLInputElement | undefined = $state();

  /// ↓ в поиске возвращает в список: к выбранной строке или к первой.
  function onSearchKey(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" || navRows.length === 0) return;
    event.preventDefault();
    search?.blur();
    keyNav.zone = "list";
    select(navRows.find(isCurrent) ?? navRows[0]);
  }

  function openFields() {
    keyNav.zone = "fields";
    keyNav.field = 0;
  }

  // ↑ ↓ — по строкам, → или Enter — перейти вправо: к полям записи или в список раздела,
  // ← — свернуть раздел или подняться к разделу. На заголовке избранного
  // → и Enter открывают список справа, ← сворачивает его в панели. На «Свернуть все»
  // → разворачивает все разделы, ← сворачивает, Enter переключает.
  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") hideTooltip();
    if (contextMenuOpen()) return;
    if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) &&
      keyNav.zone === "list" && !(event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) {
      const row = navRows.find(isCurrent);
      const anchor = [...(aside?.querySelectorAll<HTMLElement>("[data-nav]") ?? [])].find((el) => el.dataset.nav === row?.key) ?? list;
      if (anchor) {
        event.preventDefault();
        const rect = anchor.getBoundingClientRect();
        showContextMenu(rect.left + 8, rect.bottom, row);
      }
      return;
    }
    if (toggleAllByKey(event)) return;
    if (moveFavoriteByKey(event)) return;
    if (event.target instanceof Element) {
      if (event.key === "Enter" && event.target.closest(".favorite-head")) return;
      if (layout.favorites === "list" && event.target.closest("main")) return;
    }
    if (keyNav.zone !== "list" || !isNavKey(event) || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (navRows.length === 0) return;
    let at = navRows.findIndex(isCurrent);
    let row = navRows[at];
    // Курсор на избранной записи ниже пятой в свёрнутом списке (по ней щёлкнули мышью):
    // стрелки до неё не доходят, поэтому считаем, что он стоит сразу за пятой.
    const pastShown = at < 0 && favCursor;
    if (pastShown) {
      const entry = favorites.find((e) => e.id === vault.selectedId)!;
      row = { kind: "fav", key: `f:${entry.id}`, entry };
      at = navRows.map((r) => r.kind).lastIndexOf("fav");
    }
    const open = row?.kind === "group" && (filtering || !collapsed.has(pathKey(row.path)));
    const parent = (): NavRow | undefined => {
      if (row.kind === "fav") return navRows.find((r) => r.kind === "fav-head");
      if (row.kind === "fav-head" || row.kind === "folders") return undefined;
      const path = row.kind === "group" ? row.path.slice(0, -1) : row.entry.path;
      for (let i = at - 1; i >= 0; i--) {
        const r = navRows[i];
        if (r.kind === "group" && pathKey(r.path) === pathKey(path)) return r;
      }
      return undefined;
    };

    switch (event.key) {
      case "ArrowDown":
        select(navRows[at < 0 ? 0 : Math.min(at + 1, navRows.length - 1)]);
        break;
      case "ArrowUp":
        // С первой строки — в поиск.
        if (at <= 0 && !pastShown) search?.focus();
        else select(navRows[pastShown ? at : at - 1]);
        break;
      case "Home":
        select(navRows[0]);
        break;
      case "End":
        select(navRows[navRows.length - 1]);
        break;
      case "ArrowRight":
      case "Enter":
        if (!row) select(navRows[0]);
        else if (row.kind === "fav-head") {
          if (event.key === "ArrowRight" && favoritesToggle && !layout.narrow) setFavoritesExpanded(true);
          openFavorites();
        } else if (row.kind === "folders") {
          if (event.key === "Enter") toggleAll();
          else collapsed.clear();
        } else {
          // У раздела — в его список справа; свёрнутый заодно раскрывается.
          if (row.kind === "group" && !open) toggle(row);
          openFields();
        }
        break;
      case "ArrowLeft":
        if (!row) return;
        if (row.kind === "fav-head") setFavoritesExpanded(false);
        else if (row.kind === "folders") for (const key of groupKeys) collapsed.add(key);
        else if (row.kind === "group" && open && !filtering) toggle(row);
        else select(parent());
        break;

      default:
        return;
    }
    event.preventDefault();
  }

  let tagChips = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const entry of vault.entries) for (const t of entry.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts].map(([name, count]) => ({ name, count }));
  });

  let empty = $derived(vault.entries.length === 0);

  // Теги занимают не больше двух строк, иначе вытеснили бы список записей.
  // Остальные раскрываются кнопкой.
  let tagsBox: HTMLElement | undefined = $state();
  let tagsOpen = $state(false);
  let tagsOverflow = $state(false);

  // Не помещаются ли теги, проверяется и при смене ширины панели: в узкой панели
  // чипы переносятся на третью строку.
  $effect(() => {
    void tagChips.length;
    const box = tagsBox;
    if (!box || tagsOpen) return;
    const measure = () => (tagsOverflow = box.scrollHeight > box.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  });

  // Ctrl+Shift+E из любого места главного окна — как щелчок по «Свернуть все».
  // Во время поиска кнопка недоступна, и сочетание тоже ничего не делает.
  function toggleAllByKey(event: KeyboardEvent): boolean {
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return false;
    if (key !== "e" && key !== "у") return false;
    if (document.querySelector("dialog[open]")) return false;
    event.preventDefault();
    if (groupKeys.length > 0 && !filtering) toggleAll();
    return true;
  }

  // Alt+↑ / Alt+↓ на избранной записи переносит её выше или ниже в избранном.
  function moveFavoriteByKey(event: KeyboardEvent): boolean {
    if (keyNav.zone !== "list" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
    if ((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) return false;
    if (!favCursor || document.querySelector("dialog[open]")) return false;
    event.preventDefault();
    // Прежняя перестановка ещё пишется в файл: новая считалась бы от старого порядка.
    if (reordering) return true;
    const ids = favorites.map((e) => e.id);
    const from = ids.indexOf(vault.selectedId!);
    const to = from + (event.key === "ArrowUp" ? -1 : 1);
    if (to < 0 || to >= ids.length) return true;
    ids.splice(to, 0, ...ids.splice(from, 1));
    void saveFavoriteOrder(ids, false).then(() =>
      // Запись могла уйти за край области избранного.
      scrollToCursor(() => favBox?.querySelector(`[data-nav="f:${vault.selectedId}"]`)),
    );
    return true;
  }

  let reordering = false;

  async function saveFavoriteOrder(ids: number[], toast = true) {
    reordering = true;
    try {
      await api.orderFavorites(ids);
      await loadEntries();
      if (toast) showToast(t("Порядок избранного изменён"));
    } catch (err) {
      showToast(errorText(err));
    } finally {
      reordering = false;
    }
  }

  // ---- Ширина панели ------------------------------------------------------
  // Правый край панели тянется мышью; ←/→ на нём меняют ширину с клавиатуры,
  // двойной щелчок возвращает обычную. Ширина сохраняется в настройках приложения.

  const WIDTH = { min: 220, normal: 320, max: 640, step: 16 };
  // Справа от панели должно оставаться место для записи.
  const RIGHT_MIN = 400;

  const clampWidth = (w: number) =>
    Math.round(Math.max(WIDTH.min, Math.min(w, WIDTH.max, window.innerWidth - RIGHT_MIN)));

  let width = $state(clampWidth(app.settings.sidebarWidth));
  let resizing = $state(false);
  // Своя ширина ещё не сохранена: ответы на прежние сохранения её не перебивают.
  let widthPending = false;
  let widthTimer: ReturnType<typeof setTimeout> | undefined;
  // Настройки приходят от Rust позже, чем рисуется панель.
  $effect(() => {
    const saved = app.settings.sidebarWidth;
    if (!resizing && !widthPending) width = clampWidth(saved);
  });

  /// Сохраняет ширину чуть погодя: несколько нажатий ← → подряд — одна запись настроек.
  function saveWidth() {
    widthPending = true;
    clearTimeout(widthTimer);
    widthTimer = setTimeout(flushWidth, 250);
  }

  async function flushWidth() {
    widthTimer = undefined;
    const wanted = width;
    if (wanted !== app.settings.sidebarWidth) {
      try {
        const saved = await api.updateSettings({ ...app.settings, sidebarWidth: wanted });
        if (width === wanted) app.settings = saved;
      } catch (err) {
        showToast(errorText(err));
      }
    }
    if (width === wanted) widthPending = false;
  }

  // Уходят с экрана раньше, чем прошла пауза: сохраняем сразу.
  onDestroy(() => {
    if (widthTimer === undefined) return;
    clearTimeout(widthTimer);
    void flushWidth();
  });

  function startResize(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    resizing = true;
    const startX = event.clientX;
    const startWidth = width;
    const move = (e: PointerEvent) => (width = clampWidth(startWidth + e.clientX - startX));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      resizing = false;
      void saveWidth();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function onResizeKey(event: KeyboardEvent) {
    const delta = { ArrowLeft: -WIDTH.step, ArrowRight: WIDTH.step }[event.key];
    if (delta === undefined && event.key !== "Home" && event.key !== "End") return;
    // Иначе стрелки заодно ушли бы в список записей.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Home") width = clampWidth(WIDTH.min);
    else if (event.key === "End") width = clampWidth(WIDTH.max);
    else width = clampWidth(width + delta!);
    void saveWidth();
  }

  function resetWidth() {
    width = clampWidth(WIDTH.normal);
    void saveWidth();
  }

  // ---- Перетаскивание ----------------------------------------------------
  // Сделано на событиях указателя: HTML5 drag-and-drop в окне Tauri на Windows
  // перехватывает само окно.

  type Dragged =
    | { kind: "entry"; entry: EntryView }
    | { kind: "section"; path: string[] }
    | { kind: "favorite"; entry: EntryView };
  type Target =
    | { kind: "into"; path: string[]; rowKey: string }
    | { kind: "before-favorite"; entry: EntryView; rowKey: string }
    | { kind: "after-favorite"; entry: EntryView; rowKey: string }
    | { kind: "before-entry"; entry: EntryView; rowKey: string }
    | { kind: "after-entry"; entry: EntryView; rowKey: string }
    | { kind: "before-section"; path: string[]; rowKey: string }
    | { kind: "root"; rowKey: string };

  const DRAG_THRESHOLD = 6;
  /// Пальцем тянут после долгого нажатия: простое движение пальца — это прокрутка.
  const LONG_PRESS = 400;

  let list: HTMLElement | undefined = $state();
  let aside: HTMLElement | undefined = $state();
  let contextMenu: HTMLDivElement;
  let contextRow = $state<Row | FavRow>();
  let tooltip = $state("");
  let tooltipElement = $state<HTMLDivElement>();
  let tooltipTimer: ReturnType<typeof setTimeout>;

  function contextMenuOpen() {
    return typeof contextMenu?.showPopover === "function" && contextMenu.matches(":popover-open");
  }

  function hideTooltip() {
    clearTimeout(tooltipTimer);
    tooltip = "";
  }

  function scheduleTooltip(event: PointerEvent, title: string) {
    hideTooltip();
    if (event.pointerType !== "mouse" || dragging || contextMenuOpen()) return;
    const { clientX: x, clientY: y } = event;
    tooltipTimer = setTimeout(async () => {
      tooltip = title;
      await tick();
      if (!tooltipElement) return;
      const { offsetWidth: width, offsetHeight: height } = tooltipElement;
      tooltipElement.style.left = `${Math.max(8, Math.min(x + 12, window.innerWidth - width - 8))}px`;
      tooltipElement.style.top = `${Math.max(8, y + height + 24 > window.innerHeight ? y - height - 8 : y + 16)}px`;
    }, 500);
  }

  onDestroy(() => clearTimeout(tooltipTimer));

  async function showContextMenu(x: number, y: number, row?: NavRow) {
    hideTooltip();
    contextRow = row?.kind === "group" || row?.kind === "entry" || row?.kind === "fav" ? row : undefined;
    await tick();
    if (!contextMenu?.isConnected) return;
    contextMenu.showPopover();
    const { offsetWidth: width, offsetHeight: height } = contextMenu;
    contextMenu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
    contextMenu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
    contextMenu.querySelector("button")?.focus({ preventScroll: true });
  }

  function onContextMenu(event: MouseEvent) {
    if (dragging || pending?.touch || (event instanceof PointerEvent && event.pointerType === "touch")) {
      event.preventDefault();
      return;
    }
    const target = event.target as Element;
    if (!target.closest(".list, .favorites")) return;
    event.preventDefault();
    const key = target.closest<HTMLElement>("[data-nav]")?.dataset.nav;
    const favorite = favorites.find((entry) => `f:${entry.id}` === key);
    const row = favorite ? { kind: "fav" as const, key: `f:${favorite.id}`, entry: favorite } : rows.find((row) => row.key === key);
    showContextMenu(event.clientX, event.clientY, row);
  }

  let pending: { dragged: Dragged; label: string; x: number; y: number; touch: boolean } | null = null;
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let dragging = $state<{ dragged: Dragged; label: string } | null>(null);
  let pointer = $state({ x: 0, y: 0 });
  let target = $state<Target | null>(null);
  let suppressClick = false;
  let scrollTimer: ReturnType<typeof setInterval> | undefined;

  function startPress(event: PointerEvent, dragged: Dragged, label: string) {
    hideTooltip();
    if (event.button !== 0) return;
    const touch = event.pointerType === "touch";
    pending = { dragged, label, x: event.clientX, y: event.clientY, touch };
    pointer = { x: event.clientX, y: event.clientY };
    if (touch) pressTimer = setTimeout(beginDrag, LONG_PRESS);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    window.addEventListener("pointercancel", cancelDrag, { once: true });
    // Пока тянут пальцем, страница не прокручивается. Обработчик pointermove этого не умеет.
    window.addEventListener("touchmove", holdScroll, { passive: false });
  }

  function holdScroll(event: TouchEvent) {
    if (dragging) event.preventDefault();
  }

  function beginDrag() {
    if (!pending) return;
    dragging = { dragged: pending.dragged, label: pending.label };
    scrollTimer = setInterval(autoScroll, 16);
  }

  function onMove(event: PointerEvent) {
    pointer = { x: event.clientX, y: event.clientY };
    if (!dragging && pending) {
      if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < DRAG_THRESHOLD) return;
      // Палец сдвинулся раньше долгого нажатия: это прокрутка, не перетаскивание.
      if (pending.touch) return cancelDrag();
      beginDrag();
    }
    if (dragging) {
      event.preventDefault();
      target = findTarget(event.clientX, event.clientY);
    }
  }

  /// Список прокручивается, когда указатель у его верхнего или нижнего края.
  /// Избранное переставляют внутри его области, поэтому прокручивается она.
  function autoScroll() {
    const box = dragging?.dragged.kind === "favorite" ? favBox : list;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const edge = box === favBox ? 20 : 40;
    if (pointer.y < rect.top + edge) box.scrollTop -= 8;
    else if (pointer.y > rect.bottom - edge) box.scrollTop += 8;
  }

  function findTarget(x: number, y: number): Target | null {
    if (!dragging) return null;
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]");
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const offset = (y - rect.top) / rect.height;
    const dragged = dragging.dragged;

    // Избранное переставляется только внутри своего списка.
    const favorite = favorites.find((e) => `f:${e.id}` === el.dataset.drop);
    if (dragged.kind === "favorite" || favorite) {
      if (dragged.kind !== "favorite" || !favorite || favorite.id === dragged.entry.id) return null;
      const rowKey = `f:${favorite.id}`;
      return offset < 0.5
        ? { kind: "before-favorite", entry: favorite, rowKey }
        : { kind: "after-favorite", entry: favorite, rowKey };
    }

    const row = rows.find((r) => r.key === el.dataset.drop);
    if (!row) return null;

    if (dragged.kind === "entry") {
      if (row.kind === "group") {
        // Над разделом верхнего уровня — запись уходит из разделов на верхний уровень.
        if (row.path.length === 1 && offset < 0.3) return { kind: "root", rowKey: row.key };
        return { kind: "into", path: row.path, rowKey: row.key };
      }
      if (row.entry.id === dragged.entry.id) return null;
      return offset < 0.5
        ? { kind: "before-entry", entry: row.entry, rowKey: row.key }
        : { kind: "after-entry", entry: row.entry, rowKey: row.key };
    }

    // Раздел нельзя положить внутрь самого себя.
    const path = row.kind === "group" ? row.path : row.entry.path;
    if (startsWith(path, dragged.path)) return null;
    if (row.kind === "group" && offset < 0.3) return { kind: "before-section", path: row.path, rowKey: row.key };
    return { kind: "into", path, rowKey: row.key };
  }

  function onUp() {
    const done = dragging;
    const where = target;
    cancelDrag();
    if (done) {
      // Клик, который браузер пришлёт после отпускания, не должен выбрать запись.
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      if (where) drop(done.dragged, where);
    }
  }

  function cancelDrag() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", cancelDrag);
    window.removeEventListener("touchmove", holdScroll);
    clearTimeout(pressTimer);
    clearInterval(scrollTimer);
    pending = null;
    dragging = null;
    target = null;
  }

  onDestroy(cancelDrag);

  /// Запись, перед которой встанет перенесённая, если бросить её после `entry`.
  function nextInSection(entry: EntryView, skip: number): number | null {
    const same = vault.entries.filter((e) => pathKey(e.path) === pathKey(entry.path) && e.id !== skip);
    const at = same.findIndex((e) => e.id === entry.id);
    return same[at + 1]?.id ?? null;
  }

  async function drop(dragged: Dragged, where: Target) {
    if (dragged.kind === "favorite") {
      if (where.kind !== "before-favorite" && where.kind !== "after-favorite") return;
      const ids = favorites.map((e) => e.id).filter((id) => id !== dragged.entry.id);
      const at = ids.indexOf(where.entry.id) + (where.kind === "after-favorite" ? 1 : 0);
      ids.splice(at, 0, dragged.entry.id);
      await saveFavoriteOrder(ids);
      return;
    }
    try {
      if (dragged.kind === "entry") {
        const id = dragged.entry.id;
        if (where.kind === "into") await api.moveEntry(id, where.path, null);
        else if (where.kind === "root") await api.moveEntry(id, [], null);
        else if (where.kind === "before-entry") await api.moveEntry(id, where.entry.path, where.entry.id);
        else if (where.kind === "after-entry") await api.moveEntry(id, where.entry.path, nextInSection(where.entry, id));
        else return;
        if (where.kind === "into") collapsed.delete(pathKey(where.path));
      } else {
        const path = dragged.path;
        if (where.kind === "into") {
          await api.moveSection(path, where.path, null);
          collapsed.delete(pathKey(where.path));
        } else if (where.kind === "before-section") await api.moveSection(path, where.path.slice(0, -1), where.path);
        else return;
      }
      await loadEntries();
      showToast(t("Перемещено"));
    } catch (err) {
      showToast(errorText(err));
    }
  }

  function dropClass(rowKey: string): string {
    if (!target || target.rowKey !== rowKey) return "";
    if (["before-entry", "before-section", "before-favorite", "root"].includes(target.kind)) {
      return "drop-before";
    }
    if (target.kind === "after-entry" || target.kind === "after-favorite") return "drop-after";
    return "drop-into";
  }

  function isDragged(row: Row): boolean {
    const d = dragging?.dragged;
    if (!d || d.kind === "favorite") return false;
    if (d.kind === "entry") return row.kind === "entry" && row.entry.id === d.entry.id;
    const path = row.kind === "group" ? row.path : row.entry.path;
    return startsWith(path, d.path);
  }
</script>

<svelte:window onkeydown={onKey} onblur={hideTooltip} onresize={hideTooltip} />

<aside
  oncontextmenu={onContextMenu}
  class:dragging={dragging !== null}
  class:resizing
  class:narrow={layout.narrow}
  style:width={layout.narrow ? "100%" : `${width}px`}
  bind:this={aside}
>
  {#if !layout.narrow}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="resizer"
    role="separator"
    aria-orientation="vertical"
    aria-label={t("Ширина списка записей")}
    aria-valuemin={WIDTH.min}
    aria-valuemax={WIDTH.max}
    aria-valuenow={width}
    title={t("Потяните, чтобы изменить ширину. Двойной щелчок — обычная ширина")}
    tabindex="0"
    onpointerdown={startResize}
    ondblclick={resetWidth}
    onkeydown={onResizeKey}
  ></div>
  {/if}
  <div class="top">
    <div class="search">
      <Icon name="lucide-search" color="var(--text-subtle)" />
      <input
        type="search"
        bind:value={query}
        bind:this={search}
        onkeydown={onSearchKey}
        placeholder={t("Поиск по названию и тегам")}
        aria-label={t("Поиск")}
        disabled={empty}
        spellcheck="false"
      />
    </div>
    {#if tagChips.length > 0}
      <div class="tags" class:open={tagsOpen} bind:this={tagsBox}>
        {#each tagChips as chip (chip.name)}
          <button
            type="button"
            class="chip mono"
            class:on={tag === chip.name}
            aria-pressed={tag === chip.name}
            onclick={() => (tag = tag === chip.name ? "" : chip.name)}
          >
            <span>[{chip.name}]</span>
            <span class="count">{chip.count}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if tagsOverflow || tagsOpen}
      <div class="tools">
        <button type="button" class="link" aria-expanded={tagsOpen} onclick={() => (tagsOpen = !tagsOpen)}>
          {tagsOpen ? t("Свернуть теги") : `${t("Все теги")} (${tagChips.length})`}
        </button>
      </div>
    {/if}
  </div>

  {#if !filtering}
    <nav class="favorites" aria-label={t("Избранное")}>
      <div class="favorite-heading scroll">
        <button
          type="button"
          class="list-head favorite-head"
          class:on={cursorIn === "fav-head"}
          aria-current={layout.favorites === "list" ? "page" : undefined}
          aria-expanded={favoritesToggle ? favoritesExpanded : undefined}
          data-nav="fav-head"
          onclick={(event) => {
            if (event.target instanceof Element && event.target.closest(".favorite-toggle")) {
              keyNav.zone = "list";
              cursorIn = "fav-head";
              setFavoritesExpanded(!favoritesExpanded);
            } else {
              openFavorites();
            }
          }}
        >
          <span class="section-icon"><Icon name="lucide-star" size={18} /></span>
          <span class="label">{t("Избранное")}</span>
          {#if favoritesToggle}
            <span class="favorite-toggle" aria-hidden="true">
              <span class="chevron head-chevron" class:collapsed={!favoritesExpanded}>
                <Icon name="lucide-chevron-right" size={14} stroke={2} />
              </span>
            </span>
          {/if}
        </button>
      </div>
      {#if favorites.length > 0 && !(layout.narrow && favoritesHidden)}
        <div class="fav-scroll scroll" class:open={favoritesOpen && !layout.narrow} bind:this={favBox} onscroll={hideTooltip}>
          {#each favorites as entry (entry.id)}
            <button
              type="button"
              class="entry fav {dropClass(`f:${entry.id}`)}"
              onpointerenter={(event) => scheduleTooltip(event, entry.title)}
              onpointerleave={hideTooltip}
              class:on={favCursor && entry.id === vault.selectedId}
              class:faded={dragging?.dragged.kind === "favorite" && dragging.dragged.entry.id === entry.id}
              data-nav="f:{entry.id}"
              data-drop="f:{entry.id}"
              onpointerdown={(e) => startPress(e, { kind: "favorite", entry }, entry.title)}
              onclick={() => {
                if (suppressClick) return;
                layout.favorites = null;
                vault.selectedId = entry.id;
                vault.selectedSection = null;
                openDetail();
                cursorIn = "fav";
                keyNav.zone = "list";
              }}
            >
              <Icon name={entryIcon(entry.title, entry.template)} />
              <span class="title">{entry.title}</span>
              <span class="hint mono">{entry.path.join(" / ")}</span>
            </button>
          {/each}
        </div>
      {/if}
    </nav>
  {/if}
  <div class="list scroll" bind:this={list} onscroll={hideTooltip}>
    <nav aria-label={t("Записи")}>
      {#if !empty}
        <button
          type="button"
          class="list-head folders"
          class:on={cursorIn === "folders"}
          title={groupKeys.length > 0 && !filtering ? `${foldersAction} (Ctrl+Shift+E)` : undefined}
          data-nav="folders"
          aria-expanded={groupKeys.length > 0 ? filtering || !allCollapsed : undefined}
          disabled={filtering || groupKeys.length === 0}
          onclick={() => {
            keyNav.zone = "list";
            cursorIn = "folders";
            toggleAll();
          }}
        >
          <span class="section-icon"><Icon name="lucide-folder" size={18} /></span>
          <span class="label">{t("Все записи")}</span>
          {#if groupKeys.length > 0}
            <span class="chevron head-chevron" class:collapsed={allCollapsed && !filtering}>
              <Icon name="lucide-chevron-right" size={14} stroke={2} />
            </span>
          {/if}
        </button>
      {/if}
      {#if empty}
        <p class="none">{t("Записей пока нет")}</p>
      {:else if visible.length === 0}
        <p class="none">{t("Ничего не найдено")}</p>
      {/if}
      {#each shown as row (row.key)}
        {#if row.kind === "group"}
          {@const open = filtering || !collapsed.has(pathKey(row.path))}
          <button
            type="button"
            class="group mono {dropClass(row.key)}"
            onpointerenter={(event) => scheduleTooltip(event, row.label)}
            onpointerleave={hideTooltip}
            class:faded={isDragged(row)}
            class:on={isCurrent(row)}
            data-drop={row.key}
            data-nav={row.key}
            aria-expanded={open}
            style:--row-indent="{6 + row.depth * 16}px"
            onpointerdown={(e) => startPress(e, { kind: "section", path: row.path }, row.label)}
            onclick={(e) => {
              if (suppressClick) return;
              const wasCurrent = layout.favorites === null && isCurrent(row);
              layout.favorites = null;
              keyNav.zone = "list";
              cursorIn = "list";
              // Первый щелчок открывает справа записи раздела, следующий сворачивает его.
              // Стрелка слева сворачивает сразу. Её зона — всё левее стрелки и немного
              // правее: пальцем в значок 14px не попасть. У Enter нет координат (detail 0).
              const chevron = (e.currentTarget as HTMLElement).querySelector(".chevron")!;
              const onChevron = e.detail > 0 && e.clientX <= chevron.getBoundingClientRect().right + 8;
              // Телефон: стрелка сворачивает, название открывает раздел отдельным экраном.
              if (layout.narrow) {
                if (onChevron) toggle(row);
                else {
                  vault.selectedSection = row.path;
                  openDetail();
                }
                return;
              }
              if (onChevron || wasCurrent) toggle(row);
              else if (!open) toggle(row);
              vault.selectedSection = row.path;
            }}
          >
            <span class="chevron" class:open aria-hidden="true"><Icon name="lucide-chevron-right" size={14} stroke={2} /></span>
            <span class="section-icon"><Icon name="lucide-folder" size={16} /></span>
            <span class="label">{row.label}</span>
          </button>
        {:else}
          <button
            type="button"
            class="entry {dropClass(row.key)}"
            onpointerenter={(event) => scheduleTooltip(event, row.entry.title)}
            onpointerleave={hideTooltip}
            class:on={isCurrent(row)}
            class:faded={isDragged(row)}
            data-drop={row.key}
            data-nav={row.key}
            aria-current={row.entry.id === vault.selectedId ? "true" : undefined}
            style:--row-indent="{24 + row.depth * 16}px"
            onpointerdown={(e) => startPress(e, { kind: "entry", entry: row.entry }, row.entry.title)}
            onclick={() => {
              if (suppressClick) return;
              layout.favorites = null;
              vault.selectedId = row.entry.id;
              vault.selectedSection = null;
              openDetail();
              cursorIn = "list";
              keyNav.zone = "list";
            }}
          >
            <Icon name={entryIcon(row.entry.title, row.entry.template)} />
            <span class="title">{row.entry.title}</span>
            <span class="hint mono">{entryHint(row.entry)}</span>
          </button>
        {/if}
      {/each}
    </nav>
  </div>

  {#if layout.narrow}
    <button type="button" class="mobile-new-entry" aria-label={t("Новая запись")} onclick={() => go("new-entry")}>
      <Icon name="plus" size={22} />
    </button>
  {/if}

  <div class="context-actions" popover bind:this={contextMenu} role="group" aria-label={t("Меню записей")}>
    {#if contextRow}
      <button type="button" onclick={() => {
        contextMenu.hidePopover();
        select(contextRow);
        keyNav.zone = "list";
        openDetail();
      }}><Icon name="lucide-folder-open" />{t("Открыть")}</button>
    {/if}
    <button type="button" onclick={() => {
      contextMenu.hidePopover();
      const row = contextRow;
      if (row) select(row);
      go("new-entry", row?.kind === "group" ? "first" : row ? { after: row.entry.id } : null);
    }}><Icon name="lucide-file-plus" />{t("Новая запись")}</button>
    {#if contextRow && contextRow.kind !== "group"}
      <button type="button" onclick={() => {
        contextMenu.hidePopover();
        select(contextRow);
        go("edit-entry");
      }}><Icon name="edit" />{t("Редактировать")}</button>
      <button type="button" class="delete-action" onclick={() => {
        const row = contextRow;
        if (!row || row.kind === "group") return;
        contextMenu.hidePopover();
        ondelete(row.entry);
      }}><Icon name="trash" />{t("Удалить")}</button>
    {/if}
  </div>
</aside>

{#if tooltip}
  <div class="row-tooltip" role="tooltip" bind:this={tooltipElement}>{tooltip}</div>
{/if}

{#if dragging}
  <div class="ghost" style:left="{pointer.x + 14}px" style:top="{pointer.y + 10}px" aria-hidden="true">
    {dragging.dragged.kind === "section" ? "# " : ""}{dragging.label}
  </div>
{/if}

<style>
  aside.narrow {
    flex: 1;
    border-right: 0;
  }

  aside {
    --entry-height: 25px;
    position: relative;
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-chrome);
    border-right: 1px solid var(--line);
  }

  /* Правый край панели: за него тянут ширину. Шире видимой линии, чтобы легко попасть. */
  .resizer {
    position: absolute;
    top: 0;
    right: -4px;
    bottom: 0;
    width: 8px;
    z-index: 5;
    cursor: col-resize;
    touch-action: none;
  }

  .resizer:hover,
  .resizer:focus-visible,
  aside.resizing .resizer {
    background: linear-gradient(to right, transparent 3px, var(--accent) 3px, var(--accent) 5px, transparent 5px);
    outline: none;
  }

  aside.resizing {
    cursor: col-resize;
    user-select: none;
  }

  aside.dragging {
    cursor: grabbing;
    user-select: none;
  }

  .top {
    padding: 16px 16px 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .search {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search :global(svg) {
    position: absolute;
    left: 12px;
  }

  input {
    width: 100%;
    height: var(--control-h-sm);
    padding: 0 12px 0 36px;
    border-radius: var(--radius);
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
    color: var(--text);
  }

  input:disabled {
    opacity: 0.6;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .tags:not(.open) {
    /* две строки чипов */
    max-height: 62px;
    overflow: hidden;
  }

  /* Телефон: места мало, видна одна строка чипов, остальные — по «Все теги». */
  aside.narrow .tags:not(.open) {
    max-height: 28px;
  }

  .tags.open {
    max-height: 40vh;
    overflow-y: auto;
  }

  /* «Все теги» — посередине между тегами и избранным: снизу у «Избранного» свой отступ
     внутри строки, поэтому нижнее поле меньше верхнего. */
  .tools {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: -1px;
    margin-bottom: -8px;
  }

  .link {
    font-size: 12px;
    color: var(--accent);
  }

  .link:hover:not(:disabled) {
    text-decoration: underline;
  }

  .link:disabled {
    color: var(--text-faint);
  }

  .folders {
    position: sticky;
    top: 0;
    z-index: 3;
  }

  .list-head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 28px;
    padding: 0 10px 0 6px;
    background: var(--bg-chrome);
    color: var(--text-strong);
    text-align: left;
  }

  button.list-head:hover:not(:disabled),
  .list-head.on {
    background: color-mix(in srgb, var(--accent) 12%, var(--bg-chrome));
  }

  .head-chevron {
    display: inline-flex;
    transform: rotate(-90deg);
  }

  .head-chevron.collapsed {
    transform: rotate(90deg);
  }

  .section-icon {
    display: inline-flex;
    color: var(--accent);
  }

  .chip {
    height: 28px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    font-size: 12px;
    color: var(--text-muted);
  }

  .chip:hover {
    background: var(--bg-hover-strong);
  }

  .chip.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent);
  }

  .count {
    color: var(--text-subtle);
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 8px;
    scrollbar-gutter: stable;
  }

  /* Над списком и не прокручивается вместе с ним. */
  .favorites {
    flex: none;
    margin-bottom: 4px;
  }

  .favorite-heading {
    overflow: hidden;
    padding: 0 8px;
    scrollbar-gutter: stable;
  }

  .favorite-head {
    padding-right: 0;
  }

  .favorite-toggle {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    width: 34px;
  }

  aside.narrow .favorite-toggle {
    width: 44px;
  }

  /* Области избранного: 5 строк, раскрытая — 10. */
  /* Полоса прокрутки — у края панели, как у списка разделов, и место под неё есть
     всегда: так правые края строк избранного и разделов на одной линии. */
  .fav-scroll {
    max-height: calc(5 * var(--entry-height));
    overflow-y: auto;
    padding: 0 8px;
    scrollbar-gutter: stable;
  }

  /* В невысоком окне раскрытое избранное не вытесняет разделы. */
  .fav-scroll.open {
    max-height: min(calc(10 * var(--entry-height)), 40vh);
  }

  .entry.fav {
    --row-indent: 28px;
  }

  .fav .hint {
    max-width: 50%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .none {
    padding: 24px 12px;
    color: var(--text-subtle);
  }

  .group {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding-left: var(--row-indent);
    padding-right: 10px;
    border-radius: 6px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .group:hover:not(.on) {
    background: var(--bg-hover);
  }

  .group.on,
  .entry.on {
    position: relative;
    isolation: isolate;
    color: var(--text-strong);
  }

  .group.on::before,
  .entry.on::before {
    content: "";
    position: absolute;
    z-index: -1;
    inset-block: 0;
    inset-inline: max(0px, calc(var(--row-indent) - 10px)) 8px;
    border-radius: 6px;
    background: linear-gradient(to right, var(--accent) 4px, color-mix(in srgb, var(--accent) 12%, transparent) 4px);
    pointer-events: none;
  }

  .chevron {
    width: 14px;
    height: 14px;
    display: inline-flex;
    color: var(--text-faint);
    transition: transform 0.12s;
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .label {
    flex: 1;
    min-width: 0;
    font-size: 0.9em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .entry {
    width: 100%;
    height: var(--entry-height);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-left: var(--row-indent);
    padding-right: 10px;
    border-radius: 6px;
    color: var(--text-2);
  }

  .entry:hover:not(.on) {
    background: var(--bg-hover);
  }

  .faded {
    opacity: 0.4;
  }

  /* Куда встанет перетаскиваемое: линия над строкой, под ней или подсветка раздела. */
  .drop-before {
    box-shadow: inset 0 2px 0 var(--accent);
  }

  .drop-after {
    box-shadow: inset 0 -2px 0 var(--accent);
  }

  .drop-into {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hint {
    flex: none;
    margin-inline-end: 6px;
    font-size: 11px;
    color: var(--text-subtle);
  }

  .ghost {
    position: fixed;
    z-index: 20;
    max-width: 260px;
    padding: 6px 12px;
    border-radius: 6px;
    background: var(--bg-panel);
    border: 1px solid var(--accent);
    color: var(--text);
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }

  .context-actions {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 4px;
    min-width: 154px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-panel);
    color: var(--text);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
  }

  .delete-action {
    color: var(--danger-text);
  }

  .row-tooltip {
    position: fixed;
    z-index: 20;
    width: max-content;
    max-width: min(320px, calc(100vw - 16px));
    padding: 6px 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-panel);
    color: var(--text-strong);
    font-size: 12px;
    overflow-wrap: anywhere;
    pointer-events: none;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
  }

  .context-actions button {
    width: 100%;
    min-height: 36px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 4px;
  }

  .context-actions button:hover,
  .context-actions button:focus-visible {
    background: var(--bg-hover);
  }

  .mobile-new-entry {
    position: absolute;
    right: 16px;
    bottom: 16px;
    z-index: 4;
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
    color: var(--accent);
    box-shadow: 0 3px 12px rgba(0, 0, 0, 0.24);
  }

  aside.narrow .list {
    padding-bottom: 68px;
  }

  aside.narrow .context-actions button {
    min-height: 44px;
  }

  aside.narrow .list-head,
  aside.narrow .group,
  aside.narrow .entry {
    font-size: 15px;
  }
</style>
