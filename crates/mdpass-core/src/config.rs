//! Настройки приложения. Лежат отдельно от хранилища и секретов не содержат.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::fs_atomic::write_atomic;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    /// Хранилище, которое открывали последним.
    pub last_vault: Option<PathBuf>,
    /// Недавние хранилища, последнее — первым.
    pub recent_vaults: Vec<PathBuf>,
    /// Через сколько минут бездействия хранилище блокируется. 0 — никогда.
    pub auto_lock_minutes: u32,
    /// Через сколько секунд после копирования очищается буфер обмена. 0 — не очищать.
    pub clipboard_clear_seconds: u32,
    /// Через сколько секунд скрывать показанные секреты.
    pub reveal_seconds: u32,
    /// Блокировать хранилище, когда окно сворачивают.
    pub lock_on_minimize: bool,
    /// Делать зашифрованную копию файла перед каждой записью.
    pub backups_enabled: bool,
    /// Сколько резервных копий хранить. Старые удаляются.
    pub backups_to_keep: u32,
    pub theme: Theme,
    pub text_size: TextSize,
    /// Цвет акцента интерфейса, `#RRGGBB`.
    pub accent: String,
    /// Ширина списка записей слева, в пикселях.
    pub sidebar_width: u32,
    /// Хранилища, которые синхронизируются с облаком. Токен здесь не хранится,
    /// он в системном хранилище паролей.
    pub cloud_links: Vec<CloudLink>,
    /// Облако, которым сейчас пользуется приложение. `None` — не подключено.
    pub cloud_provider: Option<Provider>,
    /// Client ID приложения в OAuth облака, которым пользователь выпустил токен.
    /// Запросам к облаку не нужен: храним только чтобы показать в настройках.
    pub cloud_client_id: Option<String>,
}

/// Хранилище, связанное с файлом в облаке.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CloudLink {
    pub vault: PathBuf,
    pub provider: Provider,
    /// Имя файла в папке приложения в облаке.
    pub file_name: String,
}

/// Облако для синхронизации. Токены для каждого свои, хранятся в системном
/// хранилище паролей под отдельным именем — переключение между облаками не теряет
/// токен прежнего.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Yandex,
    Google,
}

impl Provider {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Yandex => "yandex",
            Self::Google => "google",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Dark,
    Light,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextSize {
    S,
    M,
    L,
}

/// Значения по умолчанию взяты с экрана настроек в дизайне.
impl Default for AppConfig {
    fn default() -> Self {
        Self {
            last_vault: None,
            recent_vaults: Vec::new(),
            auto_lock_minutes: 5,
            clipboard_clear_seconds: 30,
            reveal_seconds: 30,
            lock_on_minimize: true,
            backups_enabled: true,
            backups_to_keep: 30,
            theme: Theme::Dark,
            text_size: TextSize::M,
            accent: "#E5A93D".into(),
            sidebar_width: SIDEBAR_WIDTH.1,
            cloud_links: Vec::new(),
            cloud_provider: None,
            cloud_client_id: None,
        }
    }
}

/// Ширина списка слева: самая узкая, по умолчанию и самая широкая.
pub const SIDEBAR_WIDTH: (u32, u32, u32) = (220, 320, 640);

/// Сколько недавних хранилищ помнить.
pub const RECENT_LIMIT: usize = 5;

impl AppConfig {
    /// Запоминает открытое хранилище: оно становится последним и первым в недавних.
    /// Связь хранилища с облаком.
    pub fn cloud_link(&self, vault: &Path) -> Option<&CloudLink> {
        self.cloud_links.iter().find(|link| link.vault == vault)
    }

    pub fn remember(&mut self, path: PathBuf) {
        self.recent_vaults.retain(|p| p != &path);
        self.recent_vaults.insert(0, path.clone());
        self.recent_vaults.truncate(RECENT_LIMIT);
        self.last_vault = Some(path);
    }

    /// Заменяет путь хранилища после переименования, не меняя порядок недавних.
    pub fn renamed(&mut self, from: &Path, to: PathBuf) {
        for path in &mut self.recent_vaults {
            if path == from {
                *path = to.clone();
            }
        }
        for link in &mut self.cloud_links {
            if link.vault == from {
                link.vault = to.clone();
            }
        }
        if self.last_vault.as_deref() == Some(from) {
            self.last_vault = Some(to);
        }
    }

    /// Читает настройки. Если файла нет или он испорчен, возвращает настройки по умолчанию:
    /// из-за настроек приложение не должно переставать открываться.
    pub fn load(path: &Path) -> Self {
        let config: Self =
            fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        config.normalized()
    }

    /// Приводит значения из файла к допустимым: файл могли поправить вручную.
    pub fn normalized(mut self) -> Self {
        let defaults = Self::default();
        self.backups_to_keep = self.backups_to_keep.clamp(1, 1000);
        let mut recent: Vec<PathBuf> = Vec::new();
        for path in self.recent_vaults.drain(..) {
            if !recent.contains(&path) {
                recent.push(path);
            }
        }
        recent.truncate(RECENT_LIMIT);
        self.recent_vaults = recent;
        self.auto_lock_minutes = self.auto_lock_minutes.min(24 * 60);
        self.clipboard_clear_seconds = self.clipboard_clear_seconds.min(60 * 60);
        if ![10, 30, 60].contains(&self.reveal_seconds) {
            self.reveal_seconds = defaults.reveal_seconds;
        }
        self.sidebar_width = self.sidebar_width.clamp(SIDEBAR_WIDTH.0, SIDEBAR_WIDTH.2);
        let valid_accent = self.accent.len() == 7
            && self.accent.starts_with('#')
            && self.accent[1..].chars().all(|c| c.is_ascii_hexdigit());
        if !valid_accent {
            self.accent = defaults.accent;
        }
        self
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let json = serde_json::to_vec_pretty(self).map_err(io::Error::other)?;
        write_atomic(path, &json)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_vaults_keep_the_last_five_without_duplicates() {
        let mut config = AppConfig::default();
        for name in ["a", "b", "c", "a", "d", "e", "f"] {
            config.remember(PathBuf::from(name));
        }
        let names: Vec<_> = config.recent_vaults.iter().map(|p| p.to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["f", "e", "d", "a", "c"]);
        assert_eq!(config.last_vault, Some(PathBuf::from("f")));

        config.renamed(Path::new("d"), PathBuf::from("d2"));
        assert_eq!(config.recent_vaults[2], PathBuf::from("d2"));
    }
}
