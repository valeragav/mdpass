// Синхронизация с облаком: что знает интерфейс. Сама синхронизация идёт в Rust,
// в фоне; сюда приходит только её состояние.
import { api, type CloudView, type SyncStatus } from "./api";
import { language, t } from "./language.svelte";

export const cloud = $state<{ view: CloudView | null }>({ view: null });

export async function refreshCloud() {
  try {
    cloud.view = await api.cloudStatus();
  } catch {
    cloud.view = null;
  }
}

export function setSyncStatus(status: SyncStatus) {
  if (cloud.view) cloud.view.status = status;
}

/// Состояние синхронизации для пользователя.
export function statusText(status: SyncStatus): string {
  switch (status.kind) {
    case "idle":
      return t("Ждёт синхронизации");
    case "syncing":
      return t("Синхронизация…");
    case "synced": {
      const time = new Date(status.atMs).toLocaleTimeString(language.current === "en" ? "en-US" : "ru-RU", { hour: "2-digit", minute: "2-digit" });
      return `${t("Синхронизировано в")} ${time}`;
    }
    case "offline":
      return t("Нет связи с облаком. Изменения сохранены на устройстве и уйдут, когда связь появится");
    case "needsLogin":
      return t("Вход в облако истёк: выйдите и подключите его заново");
    case "failed":
      return language.current === "en" ? `${t("Ошибка синхронизации")}: ${status.message}` : status.message;
  }
}
