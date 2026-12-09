//! Копирование значений в буфер обмена с очисткой через заданное время.
//!
//! Значение помечается как «не сохранять в журнал буфера», чтобы оно не попало
//! в историю Windows (Win+V), облачный буфер и менеджеры буфера на macOS и Linux.

use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use arboard::Clipboard;
#[cfg(target_os = "macos")]
use arboard::SetExtApple;
#[cfg(target_os = "linux")]
use arboard::SetExtLinux;
#[cfg(target_os = "windows")]
use arboard::SetExtWindows;
use zeroize::Zeroizing;

/// Буфер обмена живёт всё время работы приложения. В Linux (X11) скопированное
/// существует, пока жив объект буфера: созданный на одно копирование, он уносил бы
/// значение с собой, и вставлять было бы нечего.
static CLIPBOARD: Mutex<Option<Clipboard>> = Mutex::new(None);

/// Номер копирования. Никогда не начинается заново: таймер прежнего копирования
/// не должен принять новое значение за своё.
static GENERATION: AtomicU64 = AtomicU64::new(0);

/// Последнее скопированное значение и его номер. Запоминается и без таймера, чтобы
/// при блокировке и выходе буфер очистился.
static LAST: Mutex<Option<(u64, Zeroizing<String>)>> = Mutex::new(None);

/// Сколько раз пробовать очистить занятый буфер и с какой паузой.
const ATTEMPTS: u32 = 3;
const RETRY: Duration = Duration::from_millis(150);

/// Действие с буфером обмена. Порядок блокировок всегда один: сначала буфер, потом
/// `LAST`, — иначе копирование и очистка могли бы ждать друг друга.
fn with_clipboard<T>(action: impl FnOnce(&mut Clipboard) -> Result<T, arboard::Error>) -> Result<T, arboard::Error> {
    let mut slot = CLIPBOARD.lock().unwrap_or_else(|p| p.into_inner());
    let clipboard = match slot.as_mut() {
        Some(clipboard) => clipboard,
        None => slot.insert(Clipboard::new()?),
    };
    action(clipboard)
}

/// Копирует значение. Если `clear_after` задано, через это время буфер очистится,
/// а при блокировке и выходе — сразу.
pub fn copy(value: Zeroizing<String>, clear_after: Option<Duration>) -> Result<(), arboard::Error> {
    with_clipboard(|clipboard| {
        let set = clipboard.set().exclude_from_history();
        #[cfg(target_os = "windows")]
        let set = set.exclude_from_cloud();
        set.text(value.as_str())
    })?;

    let generation = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    *LAST.lock().unwrap_or_else(|p| p.into_inner()) = Some((generation, value));
    if let Some(clear_after) = clear_after {
        std::thread::spawn(move || {
            std::thread::sleep(clear_after);
            clear_if_current(Some(generation));
        });
    }
    Ok(())
}

/// Очищает буфер, если в нём всё ещё наше значение. Чужое не трогаем:
/// пользователь мог за это время скопировать что-то своё.
pub fn clear_ours() {
    clear_if_current(None);
}

/// Что делать с последним скопированным значением.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Decision {
    /// В буфере наше значение: стереть.
    Clear,
    /// Нашего значения там уже нет: забыть, стирать нечего.
    Forget,
    /// Буфер занят или ответил непонятно: оставить значение и повторить позже.
    Retry,
    /// Значение сменило другое копирование: не наше дело.
    Skip,
}

/// Наше ли это ещё значение и можно ли его стереть.
fn decide(generation: Option<u64>, current: u64, read: &Result<String, arboard::Error>, ours: &str) -> Decision {
    if generation.is_some_and(|g| g != current) {
        return Decision::Skip;
    }
    match read {
        Ok(text) if text == ours => Decision::Clear,
        Ok(_) => Decision::Forget,
        Err(err) => after_error(err),
    }
}

/// Буфер не отдал текст: либо в нём уже не наше, либо он занят. Во втором случае
/// значение нельзя забывать — иначе очистка при блокировке больше не попробует.
fn after_error(err: &arboard::Error) -> Decision {
    match err {
        // В буфере не текст или буфер такого типа не поддерживается: нашего там нет.
        arboard::Error::ContentNotAvailable
        | arboard::Error::ClipboardNotSupported
        | arboard::Error::ConversionFailure => Decision::Forget,
        // Занято другой программой или ошибка, о которой мы не знаем: повторим.
        // Забыть значение — необратимо, повторить — безопасно.
        _ => Decision::Retry,
    }
}

fn clear_if_current(generation: Option<u64>) {
    for attempt in 0..ATTEMPTS {
        if attempt > 0 {
            std::thread::sleep(RETRY);
        }
        match step(generation) {
            // Буфер не открылся: значение не трогаем, оно уйдёт при следующей попытке.
            Err(_) => return,
            Ok(Decision::Retry) => {}
            Ok(_) => return,
        }
    }
}

fn step(generation: Option<u64>) -> Result<Decision, arboard::Error> {
    with_clipboard(|clipboard| Ok(step_with(clipboard, generation)))
}

fn step_with(clipboard: &mut Clipboard, generation: Option<u64>) -> Decision {
    let mut last = LAST.lock().unwrap_or_else(|p| p.into_inner());
    let Some((current, value)) = last.as_ref() else { return Decision::Forget };
    let mut forget = false;
    let decision = match decide(generation, *current, &clipboard.get_text(), value.as_str()) {
        Decision::Clear => match clipboard.clear() {
            Ok(()) => {
                forget = true;
                Decision::Clear
            }
            Err(err) => after_error(&err),
        },
        Decision::Forget => {
            forget = true;
            Decision::Forget
        }
        other => other,
    };
    if forget {
        *last = None;
    }
    decision
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> Result<String, arboard::Error> {
        Ok(text.to_string())
    }

    #[test]
    fn our_text_is_cleared() {
        assert_eq!(decide(None, 3, &read("секрет"), "секрет"), Decision::Clear);
    }

    #[test]
    fn someone_elses_text_is_not_touched() {
        assert_eq!(decide(None, 3, &read("чужое"), "секрет"), Decision::Forget);
    }

    #[test]
    fn another_copy_took_over_the_value() {
        assert_eq!(decide(Some(2), 3, &read("секрет"), "секрет"), Decision::Skip);
    }

    #[test]
    fn empty_clipboard_forgets_the_value() {
        let err: Result<String, arboard::Error> = Err(arboard::Error::ContentNotAvailable);
        assert_eq!(decide(None, 3, &err, "секрет"), Decision::Forget);
    }

    #[test]
    fn busy_clipboard_keeps_the_value_for_another_attempt() {
        let err: Result<String, arboard::Error> = Err(arboard::Error::ClipboardOccupied);
        assert_eq!(decide(None, 3, &err, "секрет"), Decision::Retry);
    }

    #[test]
    fn unknown_error_is_retried_rather_than_forgotten() {
        let err: Result<String, arboard::Error> = Err(arboard::Error::Unknown { description: "нет".into() });
        assert_eq!(decide(None, 3, &err, "секрет"), Decision::Retry);
    }
}
