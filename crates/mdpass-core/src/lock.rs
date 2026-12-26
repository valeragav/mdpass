//! Замок файла хранилища: не даёт двум экземплярам mdpass писать один файл.
//!
//! Замок — отдельный файл рядом с хранилищем, а не сам файл: хранилище заменяется
//! переименованием, и замок на нём уехал бы вместе со старым файлом.
//!
//! Файл замка не удаляется при освобождении: заменивший его файл дал бы двум
//! процессам замки на разных объектах. Мусора от него не бывает: ОС снимает замок
//! с завершившимся процессом, поэтому это не файл с номером процесса.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};

use crate::vault::VaultError;

/// Сколько ждать занятый замок, прежде чем вернуть ошибку.
pub(crate) const WAIT: Duration = Duration::from_secs(2);

/// Шаг ожидания. На корректность не влияет: замок берётся целиком или не берётся.
const STEP: Duration = Duration::from_millis(50);

/// Взятый замок. Снимается при удалении.
pub(crate) struct FileLock {
    _file: File,
}

impl FileLock {
    /// Берёт замок на запись файла. `wait` — сколько ждать, пока его отпустит другой экземпляр.
    pub(crate) fn acquire(vault: &Path, wait: Duration) -> Result<Self, VaultError> {
        Self::acquire_path(&lock_path(vault), wait)
    }

    fn acquire_path(path: &Path, wait: Duration) -> Result<Self, VaultError> {
        let file = OpenOptions::new().create(true).read(true).write(true).truncate(false).open(path)?;
        let deadline = Instant::now() + wait;
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(Self { _file: file }),
                Err(TryLockError::WouldBlock) => {}
                Err(TryLockError::Error(err)) => return Err(VaultError::Io(err)),
            }
            if Instant::now() >= deadline {
                return Err(VaultError::Locked);
            }
            std::thread::sleep(STEP);
        }
    }
}

/// Замки двух путей: например, при переименовании хранилища. Порядок один и тот же
/// у всех экземпляров, иначе два встречных переименования ждали бы друг друга.
/// Одинаковые пути дают один замок: на Windows смена только регистра — это один файл.
pub(crate) fn acquire_both(first: &Path, second: &Path) -> Result<Vec<FileLock>, VaultError> {
    let mut paths = vec![lock_path(first), lock_path(second)];
    paths.sort();
    paths.dedup();
    paths.iter().map(|path| FileLock::acquire_path(path, WAIT)).collect()
}

/// Файл замка для хранилища: `<папка>/.mdpass-<имя файла>.lock`.
///
/// Путь раскрывается: ссылки на папки и `.`/`..` дают тот же файл, значит и замок должен
/// быть тот же. Иначе хранилище, открытое через ссылку и напрямую, получило бы два разных
/// замка и два экземпляра писали бы одновременно. На Windows имя приводится к нижнему
/// регистру: там регистр букв не различает файлы.
fn lock_path(vault: &Path) -> PathBuf {
    let path = resolved(vault);
    let dir = path.parent().filter(|dir| !dir.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = path.file_name().map_or_else(String::new, |name| name.to_string_lossy().into_owned());
    let name = if cfg!(windows) { name.to_lowercase() } else { name };
    dir.join(format!(".mdpass-{name}.lock"))
}

/// Канонический путь файла. У файла, которого ещё нет, раскрывается его папка.
fn resolved(path: &Path) -> PathBuf {
    if let Ok(canonical) = path.canonicalize() {
        return canonical;
    }
    match (path.parent(), path.file_name()) {
        (Some(dir), Some(name)) => match dir.canonicalize() {
            Ok(dir) => dir.join(name),
            Err(_) => {
                // После удаления отсутствующей части sub/.. папка может оказаться ссылкой.
                let dir = normalize(dir);
                dir.canonicalize().unwrap_or(dir).join(name)
            }
        },
        _ => normalize(path),
    }
}

/// Убирает `.` и раскрывает `..` без обращения к файловой системе. Для пути, которого
/// ещё нет, `canonicalize` недоступен, а без нормализации `a/../b` и `b` дали бы разные
/// замки. На Windows `absolute` уже раскрывает `..`, но здесь поведение одинаковое везде.
fn normalize(path: &Path) -> PathBuf {
    let path = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push(component.as_os_str());
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Путь замка. Нужен тестам и документации.
#[cfg(test)]
pub(crate) fn path_for(vault: &Path) -> PathBuf {
    lock_path(vault)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn second_lock_waits_then_fails() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault.md.age");
        let _first = FileLock::acquire(&vault, WAIT).unwrap();
        let started = Instant::now();
        let second = FileLock::acquire(&vault, Duration::from_millis(150));
        assert!(matches!(second, Err(VaultError::Locked)));
        assert!(started.elapsed() >= Duration::from_millis(150));
    }

    #[test]
    fn lock_is_released_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault.md.age");
        drop(FileLock::acquire(&vault, WAIT).unwrap());
        assert!(FileLock::acquire(&vault, Duration::from_millis(150)).is_ok());
    }

    #[test]
    fn redundant_components_share_one_lock() {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("vault.md.age");
        let roundabout = dir.path().join("sub").join("..").join("vault.md.age");
        assert_eq!(lock_path(&plain), lock_path(&roundabout));
        // А разные файлы — разные замки.
        assert_ne!(lock_path(&plain), lock_path(&dir.path().join("other.md.age")));
    }

    #[test]
    fn lock_file_sits_next_to_vault() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault.md.age");
        std::fs::write(&vault, b"x").unwrap();
        let path = path_for(&vault);
        // Папка может быть сама через ссылку (`/var` → `/private/var` на macOS),
        // поэтому рядом — это рядом с раскрытым путём.
        assert_eq!(path.parent(), Some(dir.path().canonicalize().unwrap().as_path()));
        assert_eq!(path.file_name().unwrap().to_string_lossy(), ".mdpass-vault.md.age.lock");
    }

    #[test]
    #[cfg(unix)]
    fn folder_reached_through_a_symlink_gives_the_same_lock() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        std::fs::create_dir(&real).unwrap();
        let vault = real.join("vault.md.age");
        std::fs::write(&vault, b"x").unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert_eq!(lock_path(&vault), lock_path(&link.join("vault.md.age")));
        let missing = link.join("sub/../new.md.age");
        assert_eq!(lock_path(&real.join("new.md.age")), lock_path(&missing));
    }

    #[test]
    fn two_paths_in_either_order_take_the_same_locks() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("a.md.age");
        let second = dir.path().join("b.md.age");
        assert!(acquire_both(&first, &second).is_ok());
        // Замки отпущены: второй набор берётся в любом порядке.
        assert!(acquire_both(&second, &first).is_ok());
    }

    #[test]
    fn same_path_takes_one_lock() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault.md.age");
        let locks = acquire_both(&vault, &vault).unwrap();
        assert_eq!(locks.len(), 1);
    }
}
