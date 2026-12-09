//! Запись файлов целиком или никак: данные пишутся во временный файл в той же папке,
//! сбрасываются на диск и заменяют цель одним переименованием.

use std::io::{self, Write};
use std::path::Path;

fn temp_file_near(path: &Path) -> io::Result<tempfile::NamedTempFile> {
    let dir = path.parent().filter(|dir| !dir.as_os_str().is_empty()).unwrap_or(Path::new("."));
    tempfile::Builder::new().prefix(".mdpass-").suffix(".tmp").tempfile_in(dir)
}

/// Создаёт файл. Если он уже есть, возвращает ошибку `AlreadyExists` и ничего не меняет.
pub(crate) fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut temp = temp_file_near(path)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist_noclobber(path).map_err(|err| err.error)?;
    sync_parent(path);
    Ok(())
}

/// Создаёт или заменяет файл.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    prepare(path, bytes, None)?;
    sync_parent(path);
    Ok(())
}

/// Чем кончилась замена файла.
pub(crate) enum Replaced {
    Done,
    /// На диске уже другая версия: файл не тронут.
    Changed,
}

/// Создаёт или заменяет файл, только если на диске всё ещё `expected`.
///
/// Сверка идёт прямо перед каждым переименованием: так окно для писателя, который
/// замок не берёт, сжимается до самого переименования.
pub(crate) fn write_atomic_if(path: &Path, bytes: &[u8], expected: &[u8]) -> io::Result<Replaced> {
    let replaced = prepare(path, bytes, Some(expected))?;
    if let Replaced::Done = replaced {
        sync_parent(path);
    }
    Ok(replaced)
}

/// Общая часть записи: временный файл, сброс на диск, замена с повторами.
/// `expected` — что должно лежать на диске; `None` — без проверки.
fn prepare(path: &Path, bytes: &[u8], expected: Option<&[u8]>) -> io::Result<Replaced> {
    let mut temp = temp_file_near(path)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    persist_retrying(temp, path, expected)
}

/// Замена файла. На Windows её ненадолго блокирует антивирус или клиент синхронизации,
/// который как раз читает файл: тогда пробуем ещё несколько раз.
fn persist_retrying(mut temp: tempfile::NamedTempFile, path: &Path, expected: Option<&[u8]>) -> io::Result<Replaced> {
    let mut last = None;
    for attempt in 0..6 {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        if !still_expected(path, expected)? {
            return Ok(Replaced::Changed);
        }
        match temp.persist(path) {
            Ok(_) => return Ok(Replaced::Done),
            Err(err) if err.error.kind() == io::ErrorKind::PermissionDenied => {
                last = Some(err.error);
                temp = err.file;
            }
            Err(err) => return Err(err.error),
        }
    }
    // Все попытки упёрлись в занятый файл: показываем ошибку доступа, а не «файл изменили».
    Err(last.unwrap_or_else(|| io::Error::other("файл занят другой программой")))
}

/// Файл на диске всё ещё тот, что мы собираемся заменить. Пропавший файл — тоже изменение.
fn still_expected(path: &Path, expected: Option<&[u8]>) -> io::Result<bool> {
    let Some(expected) = expected else { return Ok(true) };
    match std::fs::read(path) {
        Ok(current) => Ok(current == expected),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(err) => Err(err),
    }
}

/// На Unix переименование надёжно попадает на диск только после синхронизации папки.
fn sync_parent(path: &Path) {
    #[cfg(unix)]
    if let Some(dir) = path.parent()
        && let Ok(dir) = std::fs::File::open(dir)
    {
        let _ = dir.sync_all();
    }
    #[cfg(not(unix))]
    let _ = path;
}
