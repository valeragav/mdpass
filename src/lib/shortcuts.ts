// Все горячие клавиши приложения для вкладки настроек. Те же, что в docs/guide.md.
// `keys` — равноценные варианты, в варианте клавиши через «+»: ["Ctrl+C", "Enter"].
import { t, type Translation } from "./language.svelte";

export interface Shortcut {
  keys: string[];
  what: Translation;
}

export interface ShortcutGroup {
  title: Translation;
  items: Shortcut[];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: "Главное окно",
    items: [
      { keys: ["Ctrl+F"], what: "Поиск" },
      { keys: ["Ctrl+N"], what: "Новая запись" },
      { keys: ["Ctrl+L"], what: "Заблокировать хранилище" },
      { keys: ["Ctrl+Shift+E"], what: "Свернуть или развернуть все разделы" },
    ],
  },
  {
    title: "Список записей слева",
    items: [
      { keys: ["↑", "↓"], what: "Выбрать запись или раздел. Избранное идёт первым" },
      { keys: ["Home", "End"], what: "Первая или последняя строка" },
      { keys: ["→", "Enter"], what: "Перейти к полям записи или в список раздела справа" },
      { keys: ["←"], what: "Свернуть раздел или перейти к разделу выше; из избранного — к его заголовку" },
      { keys: ["→", "Enter", "←"], what: "На заголовке «Избранное» — открыть список; ← сворачивает его в боковой панели" },
      { keys: ["Alt+↑", "Alt+↓"], what: "Перенести избранную запись выше или ниже" },
      { keys: ["→", "←", "Enter"], what: "На «Все записи» — развернуть или свернуть все разделы" },
      { keys: ["←", "→"], what: "На правом краю списка — сделать список уже или шире" },
      { keys: ["Home", "End"], what: "На правом краю списка — самый узкий или самый широкий" },
      { keys: ["↑"], what: "С первой строки — в поиск; ↓ из поиска — обратно" },
    ],
  },
  {
    title: "Запись и список раздела справа",
    items: [
      { keys: ["↑", "↓"], what: "Выбрать поле, подраздел или запись" },
      { keys: ["Home", "End"], what: "Первая или последняя строка" },
      { keys: ["Ctrl+C", "Enter"], what: "Скопировать поле" },
      { keys: ["Пробел"], what: "Показать или скрыть секрет" },
      { keys: ["Enter", "→"], what: "Открыть подраздел или запись" },
      { keys: ["←", "Esc"], what: "Вернуться в список слева" },
    ],
  },
  {
    title: "Редактор записи",
    items: [
      { keys: ["Ctrl+S"], what: "Сохранить" },
      { keys: ["Alt+↑", "Alt+↓"], what: "Перенести поле выше или ниже" },
      { keys: ["Esc"], what: "Назад, с вопросом, если есть правки" },
    ],
  },
];

/// На macOS вместо Ctrl — Cmd.
export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function keyLabel(key: string): string {
  if (key === "Пробел") return t("Пробел");
  return IS_MAC ? key.replace(/^Ctrl\+/, "⌘").replace(/^Alt\+/, "⌥") : key;
}
