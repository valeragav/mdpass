//! Состояние приложения между командами: открытое хранилище, пауза после неверного
//! пароля и настройки.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime};

use mdpass_core::config::AppConfig;
use mdpass_core::vault::{AttemptLimiter, Vault};

use crate::backups::OpenBackup;

/// Пауза после неверного мастер-пароля.
pub const RETRY_DELAY: Duration = Duration::from_secs(3);

pub struct Session {
    /// Открытое хранилище. `None`, пока хранилище заблокировано.
    pub vault: Option<Vault>,
    pub limiter: AttemptLimiter,
    pub config: AppConfig,
    config_path: PathBuf,
    /// Папка резервных копий в папке данных приложения.
    pub backups_root: PathBuf,
    /// Последнее действие пользователя. От него считается автоблокировка. Часы
    /// настенные: монотонные часы на macOS и Linux стоят, пока компьютер спит, и
    /// хранилище, открытое перед сном, осталось бы открытым утром.
    last_activity: SystemTime,
    /// Открытый файл, который импортировали последним: только его можно удалить
    /// и только пока он не изменился.
    pub last_import: Option<ImportSource>,
    /// Копия, которую смотрят на экране резервных копий.
    pub open_backup: Option<OpenBackup>,
    /// Конфликты слияния, которые ждут выбора пользователя.
    pub conflicts: Vec<crate::conflicts::Pending>,
    /// Что знаем об облаке для открытого хранилища: путь хранилища и состояние.
    pub sync_state: Option<(PathBuf, mdpass_core::cloud::SyncState)>,
    pub cloud_status: crate::cloud::SyncStatus,
    /// Номера записей у интерфейса верные. Синхронизация, которая заменила документ
    /// версией из облака, их сбрасывает: пока интерфейс не перечитает записи, команды
    /// с номерами отказывают, иначе правка попала бы не в ту запись.
    pub ids_fresh: bool,
    /// Интерфейс просит пока не менять записи из облака: открыт редактор записи.
    pub cloud_hold: bool,
}

impl Session {
    pub fn config_path(&self) -> &std::path::Path {
        &self.config_path
    }
    pub fn new(config_path: PathBuf, backups_root: PathBuf) -> Self {
        Self {
            vault: None,
            limiter: AttemptLimiter::new(RETRY_DELAY),
            config: AppConfig::load(&config_path),
            config_path,
            backups_root,
            last_activity: SystemTime::now(),
            last_import: None,
            open_backup: None,
            conflicts: Vec::new(),
            sync_state: None,
            cloud_status: crate::cloud::SyncStatus::Idle,
            ids_fresh: true,
            cloud_hold: false,
        }
    }

    pub fn touch(&mut self, now: SystemTime) {
        self.last_activity = now;
    }

    /// Пора ли заблокировать хранилище из-за бездействия.
    pub fn idle_expired(&self, now: SystemTime) -> bool {
        let minutes = self.config.auto_lock_minutes;
        self.vault.is_some()
            && minutes > 0
            && now.duration_since(self.last_activity).unwrap_or(Duration::MAX)
                >= Duration::from_secs(u64::from(minutes) * 60)
    }

    /// Открывает другое хранилище. Всё, что относилось к прежнему, забывается.
    pub fn replace_vault(&mut self, vault: Vault) {
        self.open_backup = None;
        self.last_import = None;
        self.conflicts.clear();
        self.sync_state = None;
        self.cloud_status = crate::cloud::SyncStatus::Idle;
        self.vault = Some(vault);
    }

    /// Закрывает хранилище: расшифрованные данные стираются, буфер обмена очищается,
    /// если в нём наше значение.
    pub fn lock_vault(&mut self) {
        self.vault = None;
        // Разрешение удалить исходник импорта живёт только вместе с открытым хранилищем.
        self.last_import = None;
        self.open_backup = None;
        self.conflicts.clear();
        self.sync_state = None;
        self.cloud_status = crate::cloud::SyncStatus::Idle;
        crate::clipboard::clear_ours();
    }

    /// Через сколько очищать буфер после копирования. `None` — не очищать.
    pub fn clipboard_clear_after(&self) -> Option<Duration> {
        let seconds = self.config.clipboard_clear_seconds;
        (seconds > 0).then(|| Duration::from_secs(u64::from(seconds)))
    }

    pub fn save_config(&self) {
        // Без сохранённых настроек приложение работает, просто не вспомнит файл.
        if let Err(err) = self.config.save(&self.config_path) {
            log::warn!("не удалось сохранить настройки: {err}");
        }
    }
}

/// Открытый файл, из которого последним делали импорт: отпечаток прочитанного
/// содержимого, чтобы не удалить файл, который с тех пор заменили.
pub struct ImportSource {
    pub path: PathBuf,
    digest: u64,
}

impl ImportSource {
    /// `digest` — отпечаток тех самых байт, которые прочитали и импортировали.
    pub fn of(path: PathBuf, digest: u64) -> Self {
        Self { path, digest }
    }

    /// Тот же файл, что импортировали: содержимое совпадает с прочитанным.
    /// Размер и время изменения не годятся — их сохраняют и при подмене файла.
    pub fn is_unchanged(&self) -> bool {
        std::fs::read(&self.path).is_ok_and(|current| digest_of(&current) == self.digest)
    }
}

/// Отпечаток содержимого для сравнения в пределах одного запуска: FNV-1a,
/// криптостойкость здесь не нужна.
pub fn digest_of(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

/// Сессия, общая для всех команд. `Arc`, чтобы долгие операции шифрования
/// можно было увести в отдельный поток.
#[derive(Clone)]
pub struct AppState(Arc<Mutex<Session>>);

impl AppState {
    pub fn new(session: Session) -> Self {
        Self(Arc::new(Mutex::new(session)))
    }

    pub fn lock(&self) -> MutexGuard<'_, Session> {
        // Паника в другой команде не должна навсегда закрыть доступ к сессии.
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use mdpass_core::vault::{Passphrase, VaultOptions};

    use super::*;

    fn unlocked_session(dir: &tempfile::TempDir) -> Session {
        let mut session = Session::new(dir.path().join("config.json"), dir.path().join("backups"));
        let vault = Vault::create(
            &dir.path().join("v.md.age"),
            Passphrase::from("p".to_string()),
            VaultOptions { work_factor: 4 },
        )
        .unwrap();
        session.vault = Some(vault);
        session
    }

    #[test]
    fn idle_lock_fires_after_the_configured_minutes() {
        let dir = tempfile::TempDir::new().unwrap();
        let mut session = unlocked_session(&dir);
        let start = SystemTime::now();
        session.touch(start);
        session.config.auto_lock_minutes = 5;
        assert!(!session.idle_expired(start + Duration::from_secs(299)));
        assert!(session.idle_expired(start + Duration::from_secs(300)));

        session.touch(start + Duration::from_secs(200));
        assert!(!session.idle_expired(start + Duration::from_secs(300)));
    }

    #[test]
    fn idle_lock_fires_when_clock_moves_back() {
        let dir = tempfile::TempDir::new().unwrap();
        let mut session = unlocked_session(&dir);
        let now = SystemTime::now();
        session.touch(now + Duration::from_secs(60));
        session.config.auto_lock_minutes = 5;
        assert!(session.idle_expired(now));
        session.config.auto_lock_minutes = 0;
        assert!(!session.idle_expired(now));
    }

    #[test]
    fn idle_lock_is_off_when_disabled_or_already_locked() {
        let dir = tempfile::TempDir::new().unwrap();
        let mut session = unlocked_session(&dir);
        let start = SystemTime::now();
        session.touch(start);
        session.config.auto_lock_minutes = 0;
        assert!(!session.idle_expired(start + Duration::from_secs(86_400)));

        session.config.auto_lock_minutes = 1;
        session.vault = None;
        assert!(!session.idle_expired(start + Duration::from_secs(86_400)));
    }

    #[test]
    fn opening_another_vault_forgets_the_previous_one() {
        let dir = tempfile::TempDir::new().unwrap();
        let mut session = unlocked_session(&dir);
        let path = dir.path().join("old.md");
        std::fs::write(&path, b"k: v\n").unwrap();
        session.last_import = Some(ImportSource::of(path, digest_of(b"k: v\n")));
        let other = Vault::create(
            &dir.path().join("other.md.age"),
            Passphrase::from("p".to_string()),
            VaultOptions { work_factor: 4 },
        )
        .unwrap();
        session.replace_vault(other);
        assert!(session.last_import.is_none());
        assert!(session.open_backup.is_none());
        assert!(session.vault.as_ref().unwrap().path().ends_with("other.md.age"));
    }

    #[test]
    fn locking_forgets_the_import_source() {
        let dir = tempfile::TempDir::new().unwrap();
        let mut session = unlocked_session(&dir);
        let path = dir.path().join("old.md");
        std::fs::write(&path, b"k: v\n").unwrap();
        session.last_import = Some(ImportSource::of(path, digest_of(b"k: v\n")));
        session.lock_vault();
        assert!(session.last_import.is_none());
    }

    #[test]
    fn import_source_compares_content_not_size_and_time() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("old.md");
        std::fs::write(&path, b"password: 1\n").unwrap();
        let source = ImportSource::of(path.clone(), digest_of(b"password: 1\n"));
        assert!(source.is_unchanged());
        // Тот же размер, другое содержимое: файл уже не тот, что импортировали.
        std::fs::write(&path, b"password: 2\n").unwrap();
        assert!(!source.is_unchanged());
        // Удалённый файл — тоже уже не тот.
        std::fs::remove_file(&path).unwrap();
        assert!(!source.is_unchanged());
    }
}
