// Команды Rust-части. Типы повторяют `src-tauri/src/commands.rs`.
import { t, type Translation } from "./language.svelte";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { IS_MOBILE } from "./platform";

export interface VaultFile {
  path: string;
  display: string;
  name: string;
  exists: boolean;
  /// Зашифрован ли файл. `null`, если файла нет.
  encrypted: boolean | null;
}

export type Protection = "strong" | "weak" | "none";

export interface Settings {
  /// 0 — не блокировать.
  autoLockMinutes: number;
  /// 0 — не очищать.
  clipboardClearSeconds: number;
  revealSeconds: number;
  lockOnMinimize: boolean;
  backupsEnabled: boolean;
  backupsToKeep: number;
  theme: "dark" | "light" | "system";
  textSize: "s" | "m" | "l";
  accent: string;
  /// Ширина списка записей слева, в пикселях: от 220 до 640.
  sidebarWidth: number;
}

/// Строка таблицы «что разошлось» в конфликте.
export interface ConflictRow {
  /// Ключ поля или часть записи: `title`, `section`, `tags`, `extra`.
  key: string;
  /// Это не поле, а часть записи.
  part: boolean;
  secret: boolean;
  /// Значения. `null` у секретного поля и у поля, которого в версии нет.
  mine: string | null;
  theirs: string | null;
  /// Номер поля в моей копии и в записи после слияния: по нему «показать».
  /// `null` — такого поля в этой версии нет.
  mineField: number | null;
  theirsField: number | null;
}

/// Конфликт слияния, который ждёт выбора. В файле пока лежат обе версии.
export interface ConflictView {
  /// `edited` — запись изменили с двух сторон; `deletedHere` — я удалил, там изменили;
  /// `deletedThere` — там удалили, я изменил.
  kind: "edited" | "deletedHere" | "deletedThere";
  path: string[];
  title: string;
  entryId: number;
  copyId: number | null;
  rows: ConflictRow[];
  theirDevice: string | null;
  theirAtMs: number | null;
  myAtMs: number | null;
}

export type ConflictChoice = "mine" | "theirs" | "both";

export interface Status {
  unlocked: boolean;
  lastVault: VaultFile | null;
  /// Недавние хранилища, последнее — первым.
  recentVaults: VaultFile[];
  defaultVault: VaultFile | null;
  /// Защита открытого хранилища. `null`, пока оно заблокировано.
  protection: Protection | null;
  settings: Settings;
}

export type CommandError =
  | { kind: "wrongPassphrase"; retryInMs: number }
  | { kind: "tooSoon"; retryInMs: number }
  | { kind: "damaged"; detail: string }
  | { kind: "notFound" }
  | { kind: "alreadyExists" }
  | { kind: "emptyPassphrase" }
  | { kind: "passphraseRequired" }
  | { kind: "changedOnDisk" }
  | { kind: "busy" }
  | { kind: "locked" }
  | { kind: "entryNotFound" }
  | { kind: "clipboard"; message: string }
  | { kind: "invalid"; message: string }
  | { kind: "otherPassphrase" }
  | { kind: "stale" }
  | { kind: "cloud"; message: string }
  | { kind: "io"; message: string };

/// Как идёт синхронизация с облаком.
export type SyncStatus =
  | { kind: "idle" }
  | { kind: "syncing" }
  | { kind: "synced"; atMs: number }
  | { kind: "offline"; message: string }
  | { kind: "needsLogin" }
  | { kind: "failed"; message: string };

export type CloudProvider = "yandex" | "google";

export interface CloudView {
  /// Облако, для которого сохранён токен. `null` — ни одно не подключено.
  provider: CloudProvider | null;
  /// Токен введён.
  connected: boolean;
  /// Client ID, который ввели вместе с токеном, для справки.
  clientId: string | null;
  /// Связано ли открытое хранилище с облаком.
  linked: boolean;
  /// Открытое хранилище без шифрования в облако не отправляется.
  encrypted: boolean;
  fileName: string | null;
  status: SyncStatus;
}

export interface FieldView {
  key: string;
  /// У секретного поля значения нет: его нужно запросить отдельно.
  value: string | null;
  secret: boolean;
}

export type EntryTemplate = "empty" | "server" | "db" | "site" | "token" | "email";

export interface EntryView {
  id: number;
  path: string[];
  title: string;
  tags: string[];
  template: EntryTemplate;
  /// Строка `favorite: …`: запись в списке «Избранное».
  favorite: boolean;
  /// Номер в избранном из строки `favorite: 2`. `null` — `favorite: true`, без номера.
  favoriteOrder: number | null;
  fields: FieldView[];
}

export interface FieldInput {
  key: string;
  value: string | null;
  secret: boolean;
  /// Оставить значение поля с этим номером из текущей записи.
  keepFrom: number | null;
}

export type EntryPlacement = "first" | { after: number };

export interface DraftInput {
  path: string[];
  title: string;
  tags: string[];
  template?: EntryTemplate;
  favorite: boolean;
  fields: FieldInput[];
}

export type BackupKind = "add" | "update" | "delete" | "passphrase" | "restore" | "import" | "move" | "sync";

export interface BackupView {
  id: string;
  createdMs: number;
  kind: BackupKind;
}

/// Поле, которое вернётся к прежнему значению при восстановлении копии.
export interface FieldChange {
  key: string;
  secret: boolean;
  /// Значение в копии. `null` у секретного поля: его запрашивают отдельно.
  before: string | null;
  /// В копии такого поля нет: при восстановлении оно пропадёт.
  missing: boolean;
}

export type BackupChange =
  | { kind: "added"; path: string[]; title: string }
  | { kind: "removed"; path: string[]; title: string }
  | { kind: "changed"; path: string[]; title: string; fields: FieldChange[] };

export interface ImportFixes {
  legacyTags: boolean;
  duplicateNotes: boolean;
  emptySections: boolean;
  missingSpace: boolean;
}

export interface ImportIssue {
  kind: "legacyTags" | "duplicateNotes" | "emptySections" | "missingSpace";
  titles: string[];
}

export interface ImportPreview {
  entries: number;
  sections: number;
  fields: number;
  tags: number;
  issues: ImportIssue[];
  places: { path: string[]; title: string }[];
}

/// Вызывается, когда команда наткнулась на файл, изменённый вне приложения.
let onChangedOnDisk: (() => void) | null = null;
export function whenChangedOnDisk(handler: () => void) {
  onChangedOnDisk = handler;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    if (isCommandError(err) && err.kind === "changedOnDisk") onChangedOnDisk?.();
    throw err;
  }
}

export function isCommandError(err: unknown): err is CommandError {
  return typeof err === "object" && err !== null && "kind" in err;
}

/// Текст ошибки для пользователя.
export function errorText(err: unknown): string {
  if (!isCommandError(err)) return String(err);
  switch (err.kind) {
    case "wrongPassphrase":
      return t("Неверный мастер-пароль");
    case "tooSoon":
      return t("Подождите перед следующей попыткой");
    case "damaged":
      return t("Файл повреждён или изменён вне приложения");
    case "notFound":
      return t("Файл не найден");
    case "alreadyExists":
      return t("Такой файл уже есть. Выберите другое имя или откройте его");
    case "emptyPassphrase":
      return t("Мастер-пароль не может быть пустым");
    case "passphraseRequired":
      return t("Файл зашифрован: введите мастер-пароль");
    case "changedOnDisk":
      return t("Файл изменён вне приложения. Изменение не записано");
    case "busy":
      return t("Файл хранилища занят другим окном mdpass. Подождите и повторите");
    case "locked":
      return t("Хранилище заблокировано");
    case "entryNotFound":
      return t("Запись не найдена");
    case "clipboard":
      return `${t("Не удалось скопировать:")} ${err.message}`;
    case "invalid":
      return t(err.message as Translation);
    case "otherPassphrase":
      return t("Копия зашифрована прежним мастер-паролем: она сделана до его смены");
    case "stale":
      return t("Записи обновились из облака. Повторите действие");
    case "cloud":
      return err.message;
    case "io":
      return `${t("Ошибка доступа к файлу:")} ${err.message}`;
  }
}

const vaultFilters = () => [{ name: t("Хранилище mdpass"), extensions: ["age", "md"] }];

export const api = {
  status: () => invoke<Status>("status"),
  /// Версия приложения из tauri.conf.json. В браузере возвращает заглушка.
  appVersion: () => invoke<string>("plugin:app|version"),
  describePath: (path: string) => invoke<VaultFile>("describe_path", { path }),
  /// Файл из диалога. На телефоне диалог отдаёт адрес content://, и Rust копирует файл
  /// в папку приложения: хранилище — насовсем, файл для импорта — до конца импорта.
  adoptFile: (path: string, purpose: "vault" | "import") => invoke<VaultFile>("adopt_file", { path, purpose }),
  createVault: (path: string, passphrase: string | null, protection: Protection) =>
    invoke<Protection>("create_vault", { path, passphrase, protection }),
  /// `passphrase: null` — открыть хранилище без шифрования.
  unlock: (path: string, passphrase: string | null) => invoke<Protection>("unlock", { path, passphrase }),
  lock: () => invoke<void>("lock"),
  touch: () => invoke<void>("touch"),
  reloadVault: () => invoke<void>("reload_vault"),
  /// Новое имя файла в той же папке, расширение подставится по защите.
  renameVault: (name: string) => invoke<VaultFile>("rename_vault", { name }),
  /// Файл заодно переименовывается под защиту: `vault.md.age` или `vault.md`.
  changeProtection: (current: string | null, next: string | null, protection: Protection) =>
    call<{ protection: Protection; vault: VaultFile }>("change_protection", { current, new: next, protection }),
  updateSettings: (settings: Settings) => invoke<Settings>("update_settings", { settings }),
  /// `path` — для файла, который не открывается; иначе копии открытого хранилища.
  listBackups: (path?: string) => invoke<BackupView[]>("list_backups", { path }),
  /// Папка копий открытого хранилища в папке приложения.
  backupsLocation: () => invoke<string>("backups_location"),
  previewBackup: (id: string) => invoke<BackupChange[]>("preview_backup", { id }),
  restoreBackup: (id: string) => call<void>("restore_backup", { id }),
  revealBackupField: (id: string, path: string[], title: string, key: string) =>
    invoke<string>("reveal_backup_field", { id, path, title, key }),
  copyBackupField: (id: string, path: string[], title: string, key: string) =>
    invoke<void>("copy_backup_field", { id, path, title, key }),
  /// Возвращает из копии одну запись, остальные не трогает.
  restoreBackupEntry: (id: string, path: string[], title: string) =>
    call<number>("restore_backup_entry", { id, path, title }),
  restoreDamagedVault: (path: string, id: string, passphrase: string | null) =>
    invoke<void>("restore_damaged_vault", { path, id, passphrase }),
  /// Место для файла выбирают в диалоге, который открывает Rust. `false` — диалог закрыли.
  exportBackup: (id: string, path?: string) => invoke<boolean>("export_backup", { path, id }),
  /// Забыть копию, открытую на экране копий: её расшифрованный текст больше не нужен.
  closeBackup: () => invoke<void>("close_backup"),
  entries: () => invoke<EntryView[]>("entries"),
  conflicts: () => invoke<ConflictView[]>("conflicts"),
  resolveConflict: (index: number, choice: ConflictChoice) => call<void>("resolve_conflict", { index, choice }),
  cloudStatus: () => invoke<CloudView>("cloud_status"),
  cloudConnect: (provider: CloudProvider, clientId: string, token: string) =>
    call<void>("cloud_connect", { provider, clientId, token }),
  cloudLogout: () => invoke<void>("cloud_logout"),
  cloudLink: () => invoke<void>("cloud_link"),
  cloudUnlink: () => invoke<void>("cloud_unlink"),
  cloudSyncNow: () => invoke<void>("cloud_sync_now"),
  /// Пока открыт редактор записи, синхронизация не меняет записи.
  cloudHold: (hold: boolean) => invoke<void>("cloud_hold", { hold }),
  cloudList: () => invoke<string[]>("cloud_list"),
  cloudDownload: (name: string, path: string) => invoke<VaultFile>("cloud_download", { name, path }),
  revealField: (entryId: number, field: number) => invoke<string>("reveal_field", { entryId, field }),
  copyField: (entryId: number, field: number) => invoke<void>("copy_field", { entryId, field }),
  addEntry: (draft: DraftInput, placement: EntryPlacement | null = null) => call<number>("add_entry", { draft, placement }),
  updateEntry: (entryId: number, draft: DraftInput) => call<void>("update_entry", { entryId, draft }),
  deleteEntry: (entryId: number) => call<void>("delete_entry", { entryId }),
  setFavorite: (entryId: number, favorite: boolean) => call<void>("set_favorite", { entryId, favorite }),
  /// Записи получают номера в избранном 1, 2, 3… в этом порядке.
  orderFavorites: (entryIds: number[]) => call<void>("order_favorites", { entryIds }),
  generatePassword: (length?: number, options?: { lowercase: boolean; uppercase: boolean; digits: boolean; symbols: boolean }) =>
    invoke<string>("generate_password", { length, options }),
  moveEntry: (entryId: number, path: string[], beforeId: number | null) =>
    call<void>("move_entry", { entryId, path, beforeId }),
  moveSection: (path: string[], parent: string[], before: string[] | null) =>
    call<void>("move_section", { path, parent, before }),

  analyzeImport: (path: string, fixes: ImportFixes) => invoke<ImportPreview>("analyze_import", { path, fixes }),
  runImport: (path: string, fixes: ImportFixes) => call<number>("run_import", { path, fixes }),
  deleteImportSource: (path: string) => invoke<void>("delete_import_source", { path }),

  /// Диалог выбора открытого .md-файла для импорта.
  async pickMarkdown(): Promise<VaultFile | null> {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }],
      title: t("Файл с паролями для импорта"),
    });
    return typeof path === "string" ? api.adoptFile(path, "import") : null;
  },

  /// Диалог выбора места для нового хранилища.
  async pickNewVault(defaultPath?: string): Promise<VaultFile | null> {
    const path = await save({ defaultPath, filters: vaultFilters(), title: t("Где создать хранилище") });
    return path ? api.describePath(path) : null;
  },

  /// Диалог выбора существующего хранилища.
  async pickExistingVault(): Promise<VaultFile | null> {
    // Android не знает тип .age и не даёт выбрать такой файл с фильтром: на телефоне без фильтра.
    const filters = IS_MOBILE ? undefined : vaultFilters();
    const path = await open({ multiple: false, directory: false, filters, title: t("Открыть хранилище") });
    return typeof path === "string" ? api.adoptFile(path, "vault") : null;
  },
};
