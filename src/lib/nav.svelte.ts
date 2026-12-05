// Какой экран сейчас открыт и с каким файлом хранилища работаем.
// Экраны соответствуют артбордам на холсте дизайна.
import type { EntryPlacement, Protection, Settings, VaultFile } from "./api";

export type Screen =
  | "loading"
  | "welcome"
  | "unlock"
  | "file-error"
  | "main"
  | "new-entry"
  | "edit-entry"
  | "import"
  | "settings"
  | "backups";

interface AppState {
  screen: Screen;
  newEntryPlacement: EntryPlacement | null;
  /// Файл, который открываем или уже открыли.
  vault: VaultFile | null;
  /// Куда по умолчанию положить новое хранилище.
  defaultVault: VaultFile | null;
  /// Недавние хранилища для быстрого переключения.
  recentVaults: VaultFile[];
  /// Техническая причина, по которой файл не открылся.
  fileErrorDetail: string;
  settings: Settings;
  /// Защита открытого хранилища.
  protection: Protection | null;
  /// Куда вернуться с экрана резервных копий.
  backupsFrom: Screen;
  /// Откуда пришли на импорт: с первого запуска это «шаг 2 из 2».
  importFrom: "welcome" | "main";
}

export const app = $state<AppState>({
  screen: "loading",
  newEntryPlacement: null,
  vault: null,
  defaultVault: null,
  recentVaults: [],
  fileErrorDetail: "",
  protection: null,
  backupsFrom: "main",
  importFrom: "main",
  // До ответа Rust действуют значения по умолчанию из дизайна.
  settings: {
    autoLockMinutes: 5,
    clipboardClearSeconds: 30,
    revealSeconds: 30,
    lockOnMinimize: true,
    backupsEnabled: true,
    backupsToKeep: 30,
    theme: "dark",
    textSize: "m",
    accent: "#E5A93D",
    sidebarWidth: 320,
  },
});

export function go(screen: Screen, placement: EntryPlacement | null = null) {
  app.newEntryPlacement = placement;
  app.screen = screen;
}
