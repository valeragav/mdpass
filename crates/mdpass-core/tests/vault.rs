use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use mdpass_core::format::{EntryDraft, Favorite, Field};
use mdpass_core::vault::{AttemptLimiter, Passphrase, Vault, VaultError, VaultOptions};
use tempfile::TempDir;

// Слабый scrypt, чтобы тесты шли быстро. В приложении стоит значение по умолчанию.
const FAST: VaultOptions = VaultOptions { work_factor: 4 };

fn pass(s: &str) -> Passphrase {
    Passphrase::from(s.to_string())
}

fn vault_path(dir: &TempDir) -> PathBuf {
    dir.path().join("vault.md.age")
}

fn sample_draft() -> EntryDraft {
    EntryDraft {
        path: vec!["work".into()],
        title: "alpha".into(),
        fields: vec![Field::new("ssh", "h"), Field::new("password", "p")],
        tags: vec![],
        favorite: Favorite::No,
    }
}

fn files_in(dir: &TempDir) -> Vec<String> {
    let mut names: Vec<_> =
        fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

#[test]
fn created_vault_opens_with_the_same_passphrase() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("верный"), FAST).unwrap();
    vault.document_mut().add(sample_draft()).unwrap();
    vault.save().unwrap();

    let reopened = Vault::open(&path, pass("верный")).unwrap();
    assert_eq!(reopened.document().to_markdown(), vault.document().to_markdown());
    assert_eq!(reopened.path(), path);
}

#[test]
fn new_vault_starts_empty_and_is_written_at_once() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    Vault::create(&path, pass("p"), FAST).unwrap();
    let opened = Vault::open(&path, pass("p")).unwrap();
    assert!(opened.document().entries().is_empty());
}

#[test]
fn file_is_plain_age_and_holds_no_plaintext() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();
    vault.document_mut().add(sample_draft()).unwrap();
    vault.save().unwrap();

    let bytes = fs::read(&path).unwrap();
    assert!(bytes.starts_with(b"age-encryption.org/v1\n"));
    assert!(!String::from_utf8_lossy(&bytes).contains("alpha"));

    // Файл расшифровывается стандартным age без mdpass.
    let identity = age::scrypt::Identity::new(age::secrecy::SecretString::from("p".to_string()));
    let plain = age::decrypt(&identity, &bytes).unwrap();
    assert_eq!(String::from_utf8(plain).unwrap(), vault.document().to_markdown());
}

#[test]
fn create_refuses_to_overwrite_an_existing_file() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    fs::write(&path, "чужой файл").unwrap();
    assert!(matches!(Vault::create(&path, pass("p"), FAST), Err(VaultError::AlreadyExists)));
    assert_eq!(fs::read_to_string(&path).unwrap(), "чужой файл");
}

#[test]
fn wrong_passphrase_is_reported_as_such() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    Vault::create(&path, pass("верный"), FAST).unwrap();
    assert!(matches!(Vault::open(&path, pass("неверный")), Err(VaultError::WrongPassphrase)));
}

#[test]
fn damaged_file_is_not_reported_as_wrong_passphrase() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();
    vault.document_mut().add(sample_draft()).unwrap();
    vault.save().unwrap();
    let good = fs::read(&path).unwrap();

    let mut flipped = good.clone();
    let last = flipped.len() - 5;
    flipped[last] ^= 0x01;
    let truncated = good[..good.len() - 10].to_vec();
    let not_text = vec![0xff, 0xfe, 0x00, 0x41];

    for damaged in [flipped, truncated, not_text] {
        fs::write(&path, &damaged).unwrap();
        assert!(matches!(Vault::open(&path, pass("p")), Err(VaultError::Damaged(_))), "{damaged:?}");
    }
}

#[test]
fn missing_file_is_an_io_error() {
    let dir = TempDir::new().unwrap();
    let err = Vault::open(&vault_path(&dir), pass("p")).err().unwrap();
    assert!(matches!(err, VaultError::Io(e) if e.kind() == std::io::ErrorKind::NotFound));
}

#[test]
fn save_leaves_no_temporary_files() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();
    for _ in 0..3 {
        vault.document_mut().add(sample_draft()).unwrap();
        vault.save().unwrap();
    }
    // Временных файлов не осталось. Файл замка — не мусор: он живёт рядом с хранилищем
    // всё время, поэтому в списке он есть.
    assert_eq!(files_in(&dir), [".mdpass-vault.md.age.lock", "vault.md.age"]);
}

#[test]
fn save_merges_when_the_file_changed_outside_the_app() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();

    // Другая копия приложения записала файл.
    let mut other = Vault::open(&path, pass("p")).unwrap();
    other.document_mut().add(sample_draft()).unwrap();
    other.save().unwrap();

    let mine = vault.document_mut().add(EntryDraft { title: "beta".into(), ..sample_draft() }).unwrap();
    let saved = vault.save().unwrap();
    let merged = saved.merged.expect("слияние");
    assert!(merged.conflicts.is_empty());

    let reopened = Vault::open(&path, pass("p")).unwrap();
    let titles: Vec<String> = reopened.document().entries().into_iter().map(|e| e.title).collect();
    assert_eq!(titles, ["alpha", "beta"]);
    // Номер моей записи после слияния указывает на неё же.
    let id = merged.id(mine).unwrap();
    assert_eq!(vault.document().entry(id).unwrap().title, "beta");
    // В памяти то же, что в файле.
    assert_eq!(vault.document().to_markdown(), reopened.document().to_markdown());
}

#[test]
fn save_keeps_both_versions_on_a_conflict() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();
    vault.document_mut().add(sample_draft()).unwrap();
    vault.save().unwrap();

    let mut other = Vault::open(&path, pass("p")).unwrap();
    let id = other.document().entries()[0].id;
    other
        .document_mut()
        .update(id, EntryDraft { fields: vec![Field::new("password", "их")], ..sample_draft() })
        .unwrap();
    other.save().unwrap();

    let id = vault.document().entries()[0].id;
    vault
        .document_mut()
        .update(id, EntryDraft { fields: vec![Field::new("password", "моё")], ..sample_draft() })
        .unwrap();
    let saved = vault.save().unwrap();
    assert_eq!(saved.merged.unwrap().conflicts.len(), 1);

    let entries = Vault::open(&path, pass("p")).unwrap().document().entries();
    let pairs: Vec<(String, String)> = entries.iter().map(|e| (e.title.clone(), e.fields[0].value.clone())).collect();
    assert_eq!(
        pairs,
        [("alpha".to_string(), "их".to_string()), ("alpha (копия с этого устройства)".to_string(), "моё".to_string())]
    );
}

#[test]
fn save_refuses_when_the_file_was_reencrypted_elsewhere() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();
    let mut other = Vault::open(&path, pass("p")).unwrap();
    other.change_passphrase(pass("другой"), FAST).unwrap();
    let written_by_other = fs::read(&path).unwrap();

    vault.document_mut().add(sample_draft()).unwrap();
    assert!(matches!(vault.save(), Err(VaultError::ChangedOnDisk)));
    assert_eq!(fs::read(&path).unwrap(), written_by_other);
}

#[test]
fn save_refuses_when_the_file_was_deleted() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();
    fs::remove_file(&path).unwrap();
    assert!(matches!(vault.save(), Err(VaultError::ChangedOnDisk)));
}

#[test]
fn changing_the_passphrase_re_encrypts_the_file() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("старый"), FAST).unwrap();
    vault.document_mut().add(sample_draft()).unwrap();
    vault.change_passphrase(pass("новый"), FAST).unwrap();

    assert!(matches!(Vault::open(&path, pass("старый")), Err(VaultError::WrongPassphrase)));
    let reopened = Vault::open(&path, pass("новый")).unwrap();
    assert_eq!(reopened.document().entries().len(), 1);
}

#[test]
fn passphrase_check_compares_with_the_current_one() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::create(&vault_path(&dir), pass("верный"), FAST).unwrap();
    assert!(vault.passphrase_matches(&pass("верный")));
    assert!(!vault.passphrase_matches(&pass("неверный")));
}

#[test]
fn empty_passphrase_is_rejected() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    assert!(matches!(Vault::create(&path, pass(""), FAST), Err(VaultError::EmptyPassphrase)));
    assert!(!path.exists());
}

#[test]
fn limiter_blocks_attempts_for_a_while_after_a_failure() {
    let start = Instant::now();
    let mut limiter = AttemptLimiter::new(Duration::from_secs(3));
    assert_eq!(limiter.wait(start), None);

    limiter.failed(start);
    assert_eq!(limiter.wait(start + Duration::from_secs(1)), Some(Duration::from_secs(2)));
    assert_eq!(limiter.wait(start + Duration::from_secs(3)), None);

    limiter.failed(start + Duration::from_secs(10));
    limiter.succeeded();
    assert_eq!(limiter.wait(start + Duration::from_secs(10)), None);
}

#[test]
fn open_vault_is_plain_markdown_and_needs_no_passphrase() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("vault.md");
    let mut vault = Vault::create_plain(&path).unwrap();
    assert!(!vault.is_encrypted() && vault.options().is_none());
    vault.document_mut().add(sample_draft()).unwrap();
    vault.save().unwrap();

    let text = fs::read_to_string(&path).unwrap();
    assert_eq!(text, vault.document().to_markdown());
    assert!(text.contains("**alpha**"));
    assert!(!mdpass_core::vault::file_is_encrypted(&path).unwrap());
    assert_eq!(Vault::open_plain(&path).unwrap().document().entries().len(), 1);
    // Пароль при открытии открытого файла не мешает.
    assert_eq!(Vault::open(&path, pass("любой")).unwrap().document().entries().len(), 1);
}

#[test]
fn encrypted_vault_cannot_be_opened_without_a_passphrase() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    Vault::create(&path, pass("p"), FAST).unwrap();
    assert!(mdpass_core::vault::file_is_encrypted(&path).unwrap());
    assert!(matches!(Vault::open_plain(&path), Err(VaultError::PassphraseRequired)));
}

#[test]
fn weak_and_strong_protection_keep_their_work_factor() {
    assert!(VaultOptions::STRONG.is_strong() && !VaultOptions::WEAK.is_strong());
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), VaultOptions::WEAK).unwrap();
    vault.document_mut().add(sample_draft()).unwrap();
    vault.save().unwrap();
    let reopened = Vault::open(&path, pass("p")).unwrap();
    assert_eq!(reopened.options(), Some(VaultOptions::WEAK));
}

#[test]
fn protection_can_be_turned_on_and_off() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("vault.md");
    let mut vault = Vault::create_plain(&path).unwrap();
    vault.document_mut().add(sample_draft()).unwrap();
    vault.save().unwrap();

    vault.set_protection(Some((pass("новый-пароль"), FAST)), |_| Ok(())).unwrap();
    assert!(vault.is_encrypted() && mdpass_core::vault::file_is_encrypted(&path).unwrap());
    assert!(vault.passphrase_matches(&pass("новый-пароль")));

    vault.set_protection(None, |_| Ok(())).unwrap();
    assert!(!vault.is_encrypted());
    assert!(fs::read_to_string(&path).unwrap().contains("**alpha**"));
    assert!(!vault.passphrase_matches(&pass("новый-пароль")));
}

#[test]
fn file_name_follows_protection() {
    let dir = TempDir::new().unwrap();
    let plain_path = dir.path().join("vault.md");
    let mut vault = Vault::create_plain(&plain_path).unwrap();
    assert_eq!(vault.conventional_path(), plain_path);

    vault.set_protection(Some((pass("новый-пароль"), FAST)), |_| Ok(())).unwrap();
    let encrypted_path = dir.path().join("vault.md.age");
    assert_eq!(vault.conventional_path(), encrypted_path);
    vault.rename_to(&encrypted_path).unwrap();
    assert!(encrypted_path.exists() && !plain_path.exists());
    assert_eq!(vault.path(), encrypted_path);
    vault.save().unwrap();

    vault.set_protection(None, |_| Ok(())).unwrap();
    assert_eq!(vault.conventional_path(), plain_path);
}

#[test]
fn rename_does_not_overwrite_another_file() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("vault.md");
    let mut vault = Vault::create_plain(&path).unwrap();
    let other = dir.path().join("vault.md.age");
    fs::write(&other, "чужой").unwrap();
    assert!(matches!(vault.rename_to(&other), Err(VaultError::AlreadyExists)));
    assert_eq!(fs::read_to_string(&other).unwrap(), "чужой");
    assert_eq!(vault.path(), path);
}

#[test]
fn new_and_saved_vaults_carry_the_format_header() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("vault.md");
    Vault::create_plain(&path).unwrap();
    assert!(fs::read_to_string(&path).unwrap().starts_with("<!-- mdpass:1 -->"));

    let old = dir.path().join("old.md");
    fs::write(&old, "**a**\nk: v\n").unwrap();
    let mut vault = Vault::open_plain(&old).unwrap();
    vault.save().unwrap();
    let saved = fs::read_to_string(&old).unwrap();
    let mut lines = saved.lines();
    assert_eq!(lines.next(), Some("<!-- mdpass:1 -->"));
    assert!(lines.next().unwrap().starts_with("<!-- mdpass-sync rev="), "{saved}");
    assert_eq!(lines.collect::<Vec<_>>(), ["", "**a**", "k: v"]);
}

#[test]
fn vault_from_a_newer_app_is_not_opened() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("vault.md");
    fs::write(&path, "<!-- mdpass:2 -->\n\n**a**\nk: v\n").unwrap();
    assert!(matches!(Vault::open_plain(&path), Err(VaultError::NewerFormat(2))));
}

#[test]
fn vault_changed_elsewhere_can_be_reloaded_and_saved_again() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut ours = Vault::create(&path, pass("p"), FAST).unwrap();
    let mut theirs = Vault::open(&path, pass("p")).unwrap();
    theirs.document_mut().add(sample_draft()).unwrap();
    theirs.save().unwrap();

    ours.reload().unwrap();
    assert_eq!(ours.document().entries().len(), 1, "видна запись из другой копии");
    ours.document_mut().add(sample_draft()).unwrap();
    ours.save().unwrap();
    assert_eq!(Vault::open(&path, pass("p")).unwrap().document().entries().len(), 2);
}

#[test]
fn reload_after_a_passphrase_change_elsewhere_reports_it() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut ours = Vault::create(&path, pass("p"), FAST).unwrap();
    let mut theirs = Vault::open(&path, pass("p")).unwrap();
    theirs.change_passphrase(pass("другой-пароль"), FAST).unwrap();
    assert!(matches!(ours.reload(), Err(VaultError::WrongPassphrase)));
}

fn titled_draft(title: &str) -> EntryDraft {
    EntryDraft { title: title.into(), ..sample_draft() }
}

#[test]
fn second_instance_cannot_save_while_the_first_is_writing() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut first = Vault::create(&path, pass("p"), FAST).unwrap();
    first.document_mut().add(titled_draft("alpha")).unwrap();
    first.save().unwrap();

    let mut second = Vault::open(&path, pass("p")).unwrap();
    second.document_mut().add(titled_draft("beta")).unwrap();

    // Второе окно пытается сохранить ровно тогда, когда первое пишет файл.
    let mut while_writing = None;
    first
        .save_with_backup(|_| {
            while_writing = Some(second.save().map(|_| ()));
            Ok(())
        })
        .unwrap();
    assert!(matches!(&while_writing, Some(Err(VaultError::Locked))), "второе окно записало файл");

    // Когда первое окно закончило, правки второго дописываются, а не теряются.
    second.save().unwrap();
    let reopened = Vault::open(&path, pass("p")).unwrap();
    let titles: Vec<_> = reopened.document().entries().iter().map(|entry| entry.title.clone()).collect();
    assert_eq!(titles, ["alpha", "beta"]);
}

#[test]
fn write_from_outside_the_app_inside_the_window_is_not_overwritten() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut vault = Vault::create(&path, pass("p"), FAST).unwrap();
    vault.document_mut().add(titled_draft("alpha")).unwrap();
    vault.save().unwrap();

    // Клиент облака или age в консоли замок не берут: их версия должна остаться.
    let foreign = b"version from the cloud";
    let err = vault
        .save_with_backup(|_| {
            fs::write(&path, foreign)?;
            Ok(())
        })
        .unwrap_err();
    assert!(matches!(err, VaultError::ChangedOnDisk));
    assert_eq!(fs::read(&path).unwrap(), foreign);
}

#[test]
fn rename_waits_until_the_file_is_free() {
    let dir = TempDir::new().unwrap();
    let path = vault_path(&dir);
    let mut first = Vault::create(&path, pass("p"), FAST).unwrap();
    let mut second = Vault::open(&path, pass("p")).unwrap();
    let target = dir.path().join("moved.md.age");

    let mut outcome = None;
    first
        .save_with_backup(|_| {
            outcome = Some(second.rename_to(&target));
            Ok(())
        })
        .unwrap();
    assert!(matches!(&outcome, Some(Err(VaultError::Locked))));
    assert!(path.exists());
    assert!(!target.exists());
}
