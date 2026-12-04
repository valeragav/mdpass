//! Генератор паролей.

use zeroize::Zeroizing;

pub const MIN_LENGTH: usize = 8;
pub const DEFAULT_LENGTH: usize = 20;
pub const MAX_LENGTH: usize = 128;

/// Без похожих символов: нет l, I, 1, o, O, 0.
const LOWER: &str = "abcdefghijkmnpqrstuvwxyz";
const UPPER: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS: &str = "23456789";
/// Символы, которые без экранирования вводятся в оболочке и формах.
const SYMBOLS: &str = "!@#$%&*-_";

pub const ALPHABET: &str = concat!("abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%&*-_");

#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub lowercase: bool,
    pub uppercase: bool,
    pub digits: bool,
    pub symbols: bool,
}

impl Options {
    pub const ALL: Self = Self { lowercase: true, uppercase: true, digits: true, symbols: true };
}

impl Default for Options {
    fn default() -> Self {
        Self::ALL
    }
}

/// Выбирает каждый класс хотя бы один раз и перемешивает результат.
pub fn generate_with_options(length: usize, options: Options) -> Result<Zeroizing<String>, String> {
    if !(MIN_LENGTH..=MAX_LENGTH).contains(&length) {
        return Err(format!("Длина должна быть от {MIN_LENGTH} до {MAX_LENGTH}"));
    }
    let classes =
        [(LOWER, options.lowercase), (UPPER, options.uppercase), (DIGITS, options.digits), (SYMBOLS, options.symbols)];
    let selected: Vec<&str> = classes.into_iter().filter_map(|(chars, on)| on.then_some(chars)).collect();
    if selected.is_empty() {
        return Err("Выберите хотя бы один набор символов".into());
    }
    let alphabet = Zeroizing::new(selected.concat().into_bytes());
    let mut bytes = Zeroizing::new(Vec::with_capacity(length));
    for class in selected {
        let chars = class.as_bytes();
        bytes.push(chars[random_below(chars.len())?]);
    }
    while bytes.len() < length {
        bytes.push(alphabet[random_below(alphabet.len())?]);
    }
    for i in (1..bytes.len()).rev() {
        let j = random_below(i + 1)?;
        bytes.swap(i, j);
    }
    let mut password = Zeroizing::new(String::with_capacity(length));
    for &byte in bytes.iter() {
        password.push(char::from(byte));
    }
    Ok(password)
}

/// Случайный пароль из [`ALPHABET`], в котором есть буквы обоих регистров, цифра
/// и символ. Длина приводится к границам `MIN_LENGTH..=MAX_LENGTH`.
pub fn generate(length: usize) -> Zeroizing<String> {
    generate_with_options(length.clamp(MIN_LENGTH, MAX_LENGTH), Options::ALL)
        .expect("системный генератор случайных чисел")
}

/// Равномерное случайное число в `0..bound` без перекоса остатка от деления.
fn random_below(bound: usize) -> Result<usize, String> {
    let bound = u32::try_from(bound).expect("маленький алфавит");
    let zone = u32::MAX - u32::MAX % bound;
    loop {
        let mut bytes = [0u8; 4];
        getrandom::fill(&mut bytes).map_err(|err| err.to_string())?;
        let value = u32::from_le_bytes(bytes);
        if value < zone {
            return Ok((value % bound) as usize);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alphabet_is_the_union_of_the_classes() {
        assert_eq!(ALPHABET, [LOWER, UPPER, DIGITS, SYMBOLS].concat());
    }
}
