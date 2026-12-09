use mdpass_core::format::{Document, EntryDraft, EntryPlacement, EntryTemplate, Favorite, Field, FormatError};

fn field(key: &str, value: &str) -> Field {
    Field::new(key, value)
}

fn draft(path: &[&str], title: &str, fields: Vec<Field>, tags: &[&str]) -> EntryDraft {
    EntryDraft {
        path: path.iter().map(|s| s.to_string()).collect(),
        title: title.to_string(),
        fields,
        tags: tags.iter().map(|s| s.to_string()).collect(),
        favorite: Favorite::No,
    }
}

fn titles(doc: &Document) -> Vec<String> {
    doc.entries().into_iter().map(|e| e.title).collect()
}

const SAMPLE: &str = "\
# work

## server

**web-01 (тест)**
ssh: deploy@203.0.113.10
password: correct-horse

**beta**
port: 5432
user: app_user
password: battery-staple
note: старая таблица catalog_tmp не нужна

## site

**example**
url: https://example.test/
url_admin:  https://example.test/admin
login: admin
password: hunter2
tags: [server], [work], [prod]

# my

**почта**
login: me@example.test
password: secret
";

// Файл без изменений после разбора и сборки совпадает с исходным побайтно.
#[test]
fn unchanged_document_round_trips_byte_for_byte() {
    let inputs = [
        SAMPLE.to_string(),
        SAMPLE.replace('\n', "\r\n"),
        SAMPLE.trim_end().to_string(),
        format!("\u{feff}{SAMPLE}"),
        String::new(),
        "просто текст без заголовков\n".to_string(),
        "# work\nтекст раздела\n\n**a**\nssh:host-without-space\n   \nстрока без ключа\n\n\n# b\n".to_string(),
        "# 1\n## 2\n### 3\n#### 4\n##### 5\n###### 6\n**глубоко**\nk: v\n".to_string(),
    ];
    for input in inputs {
        assert_eq!(Document::parse(&input).to_markdown(), input);
    }
}

#[test]
fn entries_get_section_path_title_and_fields() {
    let doc = Document::parse(SAMPLE);
    let entries = doc.entries();
    assert_eq!(titles(&doc), ["web-01 (тест)", "beta", "example", "почта"]);

    let alpha = &entries[0];
    assert_eq!(alpha.path, ["work", "server"]);
    assert_eq!(alpha.fields, vec![field("ssh", "deploy@203.0.113.10"), field("password", "correct-horse")]);

    assert_eq!(entries[3].path, ["my"]);
}

#[test]
fn every_heading_is_a_section_and_entries_belong_to_the_last_open_one() {
    let doc = Document::parse("**top**\nk: v\n# a\n## b\n**x**\nk: v\n# c\n**y**\nk: v\n# пустой\n");
    let places: Vec<_> = doc.entries().into_iter().map(|e| (e.title, e.path)).collect();
    assert_eq!(
        places,
        vec![
            ("top".to_string(), vec![]),
            ("x".to_string(), vec!["a".to_string(), "b".to_string()]),
            ("y".to_string(), vec!["c".to_string()]),
        ]
    );
}

#[test]
fn sections_go_six_levels_deep() {
    let doc = Document::parse("# 1\n## 2\n### 3\n#### 4\n##### 5\n###### 6\n**глубоко**\nk: v\n");
    assert_eq!(doc.entries()[0].path, ["1", "2", "3", "4", "5", "6"]);
}

#[test]
fn only_a_whole_bold_line_at_the_start_is_an_entry_title() {
    let doc = Document::parse("**a**\nnote: x\n  **не запись**\nтекст **жирный** внутри\n**b** и хвост\n");
    let entries = doc.entries();
    assert_eq!(titles(&doc), ["a"]);
    assert_eq!(entries[0].fields[0].value, "x\n**не запись**");
    assert_eq!(entries[0].extra, ["текст **жирный** внутри", "**b** и хвост"]);
}

#[test]
fn value_starts_after_colon_and_spaces() {
    let doc = Document::parse("**a**\nssh:host\nurl_admin:  https://x.test:8080/a\n");
    let fields = &doc.entries()[0].fields;
    assert_eq!(fields[0].value, "host");
    assert_eq!(fields[1].value, "https://x.test:8080/a");
}

#[test]
fn tags_are_parsed_from_brackets() {
    let doc = Document::parse(SAMPLE);
    let example = &doc.entries()[2];
    assert_eq!(example.tags, ["server", "work", "prod"]);
    assert!(example.fields.iter().all(|f| f.key != "tags"));
}

#[test]
fn secret_fields_are_detected_by_name_or_marker() {
    let doc = Document::parse("**a**\npassword: p\napi_token: t\nPIN: 1\npin_hint!: h\nlogin: l\n");
    let entries = doc.entries();
    let secret: Vec<_> = entries[0].fields.iter().map(|f| (f.key.as_str(), f.secret)).collect();
    assert_eq!(secret, [("password", true), ("api_token", true), ("PIN", true), ("pin_hint", true), ("login", false)]);
}

#[test]
fn indented_lines_continue_the_previous_value() {
    let doc = Document::parse("**a**\nnote: первая строка\n  вторая строка\nlogin: l\n");
    let fields = &doc.entries()[0].fields;
    assert_eq!(fields[0].value, "первая строка\nвторая строка");
    assert_eq!(fields[1], field("login", "l"));
}

#[test]
fn adding_an_entry_creates_missing_sections() {
    let mut doc = Document::parse("");
    doc.add(draft(&["work", "server"], "alpha", vec![field("ssh", "h"), field("password", "p")], &["prod"])).unwrap();
    assert_eq!(doc.to_markdown(), "# work\n\n## server\n\n**alpha**\nssh: h\npassword: p\ntags: [prod]\n");
}

#[test]
fn adding_six_levels_deep_is_allowed() {
    let mut doc = Document::parse("");
    doc.add(draft(&["1", "2", "3", "4", "5", "6"], "глубоко", vec![field("k", "v")], &[])).unwrap();
    assert_eq!(doc.to_markdown(), "# 1\n\n## 2\n\n### 3\n\n#### 4\n\n##### 5\n\n###### 6\n\n**глубоко**\nk: v\n");
}

#[test]
fn email_template_round_trips_as_entry_metadata() {
    let input = "**Inbox**\nlogin: me@example.test\npassword: test-password\n<!-- mdpass-template=email -->\n";
    let doc = Document::parse(input);
    let entry = &doc.entries()[0];
    assert_eq!(serde_json::to_value(entry.template()).unwrap(), "email");
    assert_eq!(entry.fields, [field("login", "me@example.test"), field("password", "test-password")]);
    assert_eq!(doc.to_markdown(), input);
}

#[test]
fn entry_template_survives_reopen_and_restore_without_touching_fields() {
    let mut doc = Document::parse("**entry**\nlogin: user\n<!-- user comment -->\n");
    let id = doc.entries()[0].id;
    doc.set_template(id, EntryTemplate::Site).unwrap();
    let reopened = Document::parse(&doc.to_markdown());
    let entry = &reopened.entries()[0];
    assert_eq!(entry.template(), EntryTemplate::Site);
    assert_eq!(entry.fields, [field("login", "user")]);
    let mut restored = Document::parse("");
    let id = mdpass_core::diff::restore_entry(&mut restored, entry).unwrap();
    let entry = restored.entry(id).unwrap();
    assert_eq!(entry.template(), EntryTemplate::Site);
    assert!(!entry.fields.iter().any(|f| f.value.contains("mdpass-template")));
    doc.set_template(doc.entries()[0].id, EntryTemplate::Db).unwrap();
    let restored_id = mdpass_core::diff::restore_entry(&mut doc, &reopened.entries()[0]).unwrap();
    let restored = doc.entry(restored_id).unwrap();
    assert_eq!(restored.template(), EntryTemplate::Site);
    assert_eq!(restored.fields, [field("login", "user")]);
    doc.set_template(doc.entries()[0].id, EntryTemplate::Empty).unwrap();
    assert_eq!(doc.to_markdown(), "**entry**\nlogin: user\n<!-- user comment -->\n");
}

#[test]
fn adding_at_a_position_preserves_order_when_reopened() {
    let mut doc = Document::parse("# work\n\n**one**\n\n**two**\n\n## child\n\n**nested**\n");
    let anchor = doc.entries()[0].id;
    doc.add_at(draft(&["work"], "after one", vec![], &[]), Some(EntryPlacement::After(anchor))).unwrap();
    doc.add_at(draft(&["work"], "first", vec![], &[]), Some(EntryPlacement::First)).unwrap();
    let reopened = Document::parse(&doc.to_markdown());
    assert_eq!(titles(&reopened), ["first", "one", "after one", "two", "nested"]);
    assert_eq!(reopened.entries()[2].path, ["work"]);
    assert_eq!(reopened.entries()[4].path, ["work", "child"]);
}

#[test]
fn adding_to_an_existing_section_appends_after_its_last_entry() {
    let mut doc = Document::parse(SAMPLE);
    doc.add(draft(&["work", "server"], "gamma", vec![field("ssh", "g")], &[])).unwrap();
    assert_eq!(titles(&doc), ["web-01 (тест)", "beta", "gamma", "example", "почта"]);
    let md = doc.to_markdown();
    assert!(md.contains("note: старая таблица catalog_tmp не нужна\n\n**gamma**\nssh: g\n\n## site\n"), "{md}");
}

#[test]
fn entry_of_a_section_goes_before_its_subsections() {
    let mut doc = Document::parse("# work\n\n## server\n\n**a**\nk: v\n");
    doc.add(draft(&["work"], "своя", vec![field("k", "v")], &[])).unwrap();
    assert_eq!(doc.entry(doc.entries()[0].id).unwrap().path, ["work"]);
    assert_eq!(doc.to_markdown(), "# work\n\n**своя**\nk: v\n\n## server\n\n**a**\nk: v\n");
}

#[test]
fn top_level_entry_goes_before_the_first_heading() {
    let mut doc = Document::parse("# work\n\n**a**\nk: v\n");
    doc.add(draft(&[], "верх", vec![field("k", "v")], &[])).unwrap();
    assert_eq!(doc.to_markdown(), "**верх**\nk: v\n\n# work\n\n**a**\nk: v\n");
}

#[test]
fn adding_uses_the_line_endings_of_the_file() {
    let mut doc = Document::parse("# a\r\n\r\n**x**\r\nk: v\r\n");
    doc.add(draft(&["a"], "y", vec![field("k", "w")], &[])).unwrap();
    assert_eq!(doc.to_markdown(), "# a\r\n\r\n**x**\r\nk: v\r\n\r\n**y**\r\nk: w\r\n");
}

#[test]
fn adding_to_a_file_without_final_newline_starts_on_a_new_line() {
    let mut doc = Document::parse("**x**\nk: v");
    doc.add(draft(&[], "y", vec![field("k", "w")], &[])).unwrap();
    assert_eq!(doc.to_markdown(), "**x**\nk: v\n\n**y**\nk: w\n");
}

#[test]
fn updating_an_entry_rewrites_only_that_entry() {
    let mut doc = Document::parse(SAMPLE);
    let beta = doc.entries()[1].id;
    doc.update(beta, draft(&["work", "server"], "beta", vec![field("port", "6543")], &[])).unwrap();
    let expected = SAMPLE.replace(
        "port: 5432\nuser: app_user\npassword: battery-staple\nnote: старая таблица catalog_tmp не нужна\n",
        "port: 6543\n",
    );
    assert_eq!(doc.to_markdown(), expected);
}

#[test]
fn updated_entry_keeps_its_id_and_lines_without_a_key() {
    let mut doc = Document::parse("**a**\nk: v\nстрока без ключа\n");
    let id = doc.entries()[0].id;
    doc.update(id, draft(&[], "a", vec![field("k", "w")], &[])).unwrap();
    assert_eq!(doc.entry(id).unwrap().fields, vec![field("k", "w")]);
    assert_eq!(doc.to_markdown(), "**a**\nk: w\nстрока без ключа\n");
}

#[test]
fn custom_secret_and_multiline_values_are_written_back() {
    let mut doc = Document::parse("");
    let mut hint = field("pin_hint", "h");
    hint.secret = true;
    let mut plain_password = field("password", "p");
    plain_password.secret = false;
    doc.add(draft(&[], "a", vec![hint, plain_password, field("note", "раз\n**два**")], &[])).unwrap();
    let md = doc.to_markdown();
    assert_eq!(md, "**a**\npin_hint!: h\npassword: p\nnote: раз\n  **два**\n");
    // Поле с «секретным» именем всегда секретное: снять признак у него нельзя.
    let reread = Document::parse(&md);
    assert_eq!(reread.entries().len(), 1, "жирная строка внутри значения не становится записью");
    let fields = reread.entries()[0].fields.clone();
    assert!(fields[0].secret && fields[1].secret && !fields[2].secret);
}

#[test]
fn moving_an_entry_to_another_section_removes_the_emptied_section() {
    let mut doc = Document::parse("# work\n\n## old\n\n**a**\nk: v\n\n## keep\n\n**b**\nk: v\n");
    let a = doc.entries()[0].id;
    doc.update(a, draft(&["work", "keep"], "a", vec![field("k", "v")], &[])).unwrap();
    assert_eq!(doc.to_markdown(), "# work\n\n## keep\n\n**b**\nk: v\n\n**a**\nk: v\n");
    assert_eq!(doc.entry(a).unwrap().path, ["work", "keep"]);
}

#[test]
fn removing_an_entry_drops_sections_left_without_entries() {
    let mut doc = Document::parse(SAMPLE);
    let pochta = doc.entries()[3].id;
    doc.remove(pochta).unwrap();
    assert_eq!(doc.to_markdown(), SAMPLE[..SAMPLE.find("# my").unwrap()]);
    assert_eq!(doc.entries().len(), 3);
}

#[test]
fn removing_keeps_other_empty_sections() {
    let mut doc = Document::parse("# пустой\n\n# work\n\n**a**\nk: v\n");
    let a = doc.entries()[0].id;
    doc.remove(a).unwrap();
    assert_eq!(doc.to_markdown(), "# пустой\n\n");
}

#[test]
fn removing_keeps_a_section_that_has_its_own_text() {
    let mut doc = Document::parse("# work\nважный текст\n\n**a**\nk: v\n");
    let a = doc.entries()[0].id;
    doc.remove(a).unwrap();
    assert_eq!(doc.to_markdown(), "# work\nважный текст\n\n");
}

#[test]
fn invalid_drafts_are_rejected() {
    let mut doc = Document::parse("");
    let cases = [
        (draft(&[], "  ", vec![], &[]), FormatError::EmptyTitle),
        (draft(&[], "a\nb", vec![], &[]), FormatError::LineBreakInName),
        (draft(&[], "*звезда", vec![], &[]), FormatError::InvalidTitle),
        (draft(&["", "x"], "a", vec![], &[]), FormatError::EmptySection),
        (draft(&["1", "2", "3", "4", "5", "6", "7"], "a", vec![], &[]), FormatError::TooDeep),
        // Пробел внутри ключа разрешён, а невидимая табуляция — нет.
        (draft(&[], "a", vec![field("ключ\tимя", "v")], &[]), FormatError::InvalidKey("ключ\tимя".into())),
        (draft(&[], "a", vec![field("k:", "v")], &[]), FormatError::InvalidKey("k:".into())),
        (draft(&[], "a", vec![field("tags", "v")], &[]), FormatError::InvalidKey("tags".into())),
        (draft(&[], "a", vec![field("**k", "v")], &[]), FormatError::InvalidKey("**k".into())),
        (draft(&[], "a", vec![], &["a,b"]), FormatError::InvalidTag("a,b".into())),
    ];
    for (bad, err) in cases {
        assert_eq!(doc.add(bad), Err(err));
    }
    assert_eq!(doc.to_markdown(), "");
}

#[test]
fn unknown_entry_id_is_an_error() {
    let mut doc = Document::parse("**a**\nk: v\n");
    let id = doc.entries()[0].id;
    doc.remove(id).unwrap();
    assert_eq!(doc.remove(id), Err(FormatError::NotFound));
    assert_eq!(doc.update(id, draft(&[], "a", vec![], &[])), Err(FormatError::NotFound));
}

#[test]
fn debug_output_hides_secret_values() {
    let doc = Document::parse("**a**\npassword: hunter2\nlogin: admin\n");
    let entries = format!("{:?}", doc.entries());
    assert!(!entries.contains("hunter2") && entries.contains("admin"), "{entries}");
    assert!(!format!("{doc:?}").contains("hunter2"));
}

#[test]
fn format_header_is_read_and_added_once() {
    let doc = Document::parse("<!-- mdpass:1 -->\n\n# work\n");
    assert_eq!(doc.format_version(), Some(1));
    assert_eq!(Document::parse("# work\n").format_version(), None);

    let mut empty = Document::default();
    empty.ensure_header();
    empty.ensure_header();
    assert_eq!(empty.to_markdown(), "<!-- mdpass:1 -->\n");
    assert!(empty.is_blank());
    empty.add(draft(&["work"], "a", vec![field("k", "v")], &[])).unwrap();
    assert_eq!(empty.to_markdown(), "<!-- mdpass:1 -->\n\n# work\n\n**a**\nk: v\n");
    assert!(!empty.is_blank());

    let mut old = Document::parse("**a**\nk: v\n");
    old.ensure_header();
    assert_eq!(old.to_markdown(), "<!-- mdpass:1 -->\n\n**a**\nk: v\n");
    assert_eq!(old.entries().len(), 1);
}

// Найдено стресс-тестом: строка без ключа с отступом приклеивалась к последнему полю.
#[test]
fn indented_line_without_a_key_does_not_join_a_field_after_an_edit() {
    let mut doc = Document::parse("**a**\n  свободная строка\n");
    let id = doc.entries()[0].id;
    doc.update(id, draft(&[], "a", vec![field("password", "p")], &[])).unwrap();
    let reread = Document::parse(&doc.to_markdown());
    assert_eq!(reread.entries()[0].fields, vec![field("password", "p")]);
    assert_eq!(reread.entries()[0].extra, ["  свободная строка"]);
}

#[test]
fn favorite_line_marks_the_entry() {
    let doc =
        Document::parse("**a**\nk: v\nFavorite: TRUE\n\n**b**\nfavorite: Favorite::No\n\n**c**\nfavorite: pizza\n");
    let entries = doc.entries();
    assert_eq!(entries[0].favorite, Favorite::Yes);
    assert!(entries[0].fields.iter().all(|f| f.key != "Favorite"));
    assert_eq!(entries[1].favorite, Favorite::No);
    // Строка с другим значением — не признак: она остаётся в записи как есть.
    assert_eq!(entries[2].favorite, Favorite::No);
    assert_eq!(entries[2].extra, ["favorite: pizza"]);
}

#[test]
fn favorite_is_written_after_tags_and_before_the_note() {
    let mut doc = Document::parse("**a**\nlogin: l\ntags: [x]\nnote: n\n");
    let id = doc.entries()[0].id;
    doc.set_favorite(id, true).unwrap();
    assert_eq!(doc.to_markdown(), "**a**\nlogin: l\ntags: [x]\nfavorite: true\nnote: n\n");
    doc.set_favorite(id, false).unwrap();
    assert_eq!(doc.to_markdown(), "**a**\nlogin: l\ntags: [x]\nnote: n\n");

    let mut doc = Document::default();
    let mut d = draft(&["work"], "b", vec![field("k", "v")], &[]);
    d.favorite = Favorite::Yes;
    let id = doc.add(d).unwrap();
    assert_eq!(doc.to_markdown(), "# work\n\n**b**\nk: v\nfavorite: true\n");
    assert!(doc.entry(id).unwrap().favorite.is_on());
}

#[test]
fn setting_the_same_favorite_keeps_the_entry_text() {
    let source = "**a**\nk:v\nfavorite: true\n";
    let mut doc = Document::parse(source);
    let id = doc.entries()[0].id;
    doc.set_favorite(id, true).unwrap();
    assert_eq!(doc.to_markdown(), source);
}

#[test]
fn favorite_is_a_reserved_key() {
    let mut doc = Document::default();
    let err = doc.add(draft(&[], "a", vec![field("favorite", "true")], &[])).unwrap_err();
    assert_eq!(err, FormatError::InvalidKey("favorite".into()));
}

#[test]
fn favorite_number_is_its_place() {
    let doc = Document::parse("**a**\nfavorite: 2\n\n**b**\nfavorite: 1\n");
    let places: Vec<Favorite> = doc.entries().iter().map(|e| e.favorite).collect();
    assert_eq!(places, [Favorite::At(2), Favorite::At(1)]);
    assert_eq!(doc.to_markdown(), "**a**\nfavorite: 2\n\n**b**\nfavorite: 1\n");
}

#[test]
fn ordering_favorites_numbers_them_and_keeps_untouched_entries() {
    let source = "**a**\nk:v\nfavorite: true\n\n**b**\nk:v\nfavorite: 2\n\n**c**\nk:v\n";
    let mut doc = Document::parse(source);
    let ids: Vec<_> = doc.entries().iter().map(|e| e.id).collect();
    doc.order_favorites(&[ids[0], ids[1]]).unwrap();
    // У «b» номер не изменился: запись выводится как была, со слитным «k:v».
    assert_eq!(doc.to_markdown(), "**a**\nk: v\nfavorite: 1\n\n**b**\nk:v\nfavorite: 2\n\n**c**\nk:v\n");
    doc.order_favorites(&[ids[1], ids[0]]).unwrap();
    assert_eq!(doc.entry(ids[1]).unwrap().favorite, Favorite::At(1));
    assert_eq!(doc.entry(ids[0]).unwrap().favorite, Favorite::At(2));
}

#[test]
fn new_favorite_goes_after_numbered_ones() {
    let mut doc = Document::parse("**a**\nfavorite: 3\n\n**b**\nk: v\n");
    let b = doc.entries()[1].id;
    doc.set_favorite(b, true).unwrap();
    assert_eq!(doc.entry(b).unwrap().favorite, Favorite::At(4));
    doc.set_favorite(b, false).unwrap();
    assert_eq!(doc.entry(b).unwrap().favorite, Favorite::No);
}

// Найдено проверкой: ссылка, путь и время внутри записи читались полями и портились.
#[test]
fn links_paths_and_times_are_not_fields() {
    let doc = Document::parse(
        "**a**\nlogin: me\nhttps://bank.example\nC:\\keys\\id_rsa\nD:/keys\n10:30 звонок\nurl: https://x.test\nk:v\n",
    );
    let entry = &doc.entries()[0];
    let keys: Vec<&str> = entry.fields.iter().map(|f| f.key.as_str()).collect();
    assert_eq!(keys, ["login", "url", "k"]);
    assert_eq!(entry.extra, ["https://bank.example", "C:\\keys\\id_rsa", "D:/keys", "10:30 звонок"]);
}

// Ключ, который нельзя записать обратно, остаётся текстом: иначе запись не сохранилась бы.
#[test]
fn keys_that_cannot_be_written_back_stay_as_text() {
    let mut doc = Document::parse("**a**\n#x: 1\n*y: 2\na!!: 3\ntags!: 4\nlogin: l\n");
    let entry = doc.entries().remove(0);
    assert_eq!(entry.fields.len(), 1);
    assert_eq!(entry.extra, ["#x: 1", "*y: 2", "a!!: 3", "tags!: 4"]);
    doc.update(entry.id, draft(&[], "a", entry.fields.clone(), &[])).unwrap();
}

#[test]
fn section_names_that_would_not_read_back_are_rejected() {
    let mut doc = Document::default();
    let err = doc.add(draft(&["C #"], "a", vec![field("k", "v")], &[])).unwrap_err();
    assert_eq!(err, FormatError::InvalidSection("C #".into()));
    assert!(doc.add(draft(&["C#"], "a", vec![field("k", "v")], &[])).is_ok());
}

#[test]
fn huge_favorite_number_does_not_overflow() {
    let mut doc = Document::parse("**a**\nfavorite: 4294967295\n\n**b**\nk: v\n");
    let b = doc.entries()[1].id;
    doc.set_favorite(b, true).unwrap();
    assert_eq!(doc.entry(b).unwrap().favorite, Favorite::At(u32::MAX));
}

#[test]
fn ordering_part_of_the_favorites_keeps_numbers_unique() {
    let mut doc = Document::parse("**a**\nfavorite: 1\n\n**b**\nfavorite: 2\n\n**c**\nfavorite: 3\n");
    let ids: Vec<_> = doc.entries().iter().map(|e| e.id).collect();
    doc.order_favorites(&[ids[2], ids[0], ids[2]]).unwrap();
    let places: Vec<Favorite> = doc.entries().iter().map(|e| e.favorite).collect();
    assert_eq!(places, [Favorite::At(2), Favorite::At(3), Favorite::At(1)]);
}

#[test]
fn debug_output_hides_free_lines() {
    let doc = Document::parse("**a**\nсекретная строка без ключа\n");
    assert!(!format!("{:?}", doc.entries()[0]).contains("секретная"));
}

#[test]
fn key_with_a_space_inside_is_written_and_read_back() {
    let mut doc = Document::parse("");
    doc.add(draft(&[], "a", vec![field("API key", "v")], &[])).unwrap();
    assert_eq!(doc.to_markdown(), "**a**\nAPI key: v\n");
    // Ключ с пробелом и ключ с подчёркиванием — разные поля.
    let mut again = Document::parse(&doc.to_markdown());
    again.add(draft(&[], "b", vec![field("API_key", "w")], &[])).unwrap();
    let parsed = Document::parse(&again.to_markdown());
    assert_ne!(parsed.entries()[0].fields[0].key, parsed.entries()[1].fields[0].key);
    assert_eq!(parsed.to_markdown(), again.to_markdown());
}

#[test]
fn key_with_spaces_around_is_trimmed_and_an_indented_line_stays_text() {
    let mut doc = Document::parse("");
    doc.add(draft(&[], "a", vec![field("  API key  ", "v")], &[])).unwrap();
    assert_eq!(doc.to_markdown(), "**a**\nAPI key: v\n");
    // Строка с отступом — продолжение значения, а не поле с ведущим пробелом.
    let doc = Document::parse("**a**\nurl: x\n API key: v\n");
    assert_eq!(doc.entries()[0].fields.len(), 1);
    assert_eq!(doc.entries()[0].fields[0].value, "x\nAPI key: v");
}
