#[tauri::command]
fn reader_lookup(kind: String, text: String, german: bool) -> Result<()> {
    let lang = if german { "de" } else { "en" };
    let mut url = match kind.as_str() {
        "wiki" => Url::parse(&format!("https://{lang}.wikipedia.org/wiki/Special:Search")),
        "define" => Url::parse(&format!(
            "https://{lang}.wiktionary.org/wiki/Special:Search"
        )),
        "translate" => Url::parse("https://translate.google.com/"),
        _ => return Err("Unknown lookup".into()),
    }
    .map_err(|e| e.to_string())?;
    if text.len() > 4000 {
        return Err("Selection too long".into());
    }
    if kind == "translate" {
        url.query_pairs_mut()
            .append_pair("sl", "auto")
            .append_pair("tl", lang)
            .append_pair("text", &text);
    } else {
        url.query_pairs_mut().append_pair("search", &text);
    }
    browse(url.as_str())
}
