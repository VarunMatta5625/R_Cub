mod backup;
mod biometric;
mod crypto;
mod meaning;
mod menu;
mod ocr;
mod pdf;
mod store;
mod sync;
mod vault;

use std::path::PathBuf;
use store::{Counts, Filter, Meta, Note, Result, Store, Summary, TagPair, Version};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_global_shortcut::{Code, Modifiers, ShortcutState};
use vault::Vault;
use meaning::Meaning;

struct Paths {
    attachments: PathBuf,
}

/// Set once the frontend has flushed pending saves and the app may really exit.
static QUIT_OK: AtomicBool = AtomicBool::new(false);

/// Asks the frontend to flush unsaved text, then exits. Falls back to exiting after a short grace period.
fn request_quit(app: &tauri::AppHandle) {
    let _ = app.emit("flush-quit", ());
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(2000));
        QUIT_OK.store(true, Ordering::SeqCst);
        handle.exit(0);
    });
}

#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> std::result::Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    QUIT_OK.store(true, Ordering::SeqCst);
    app.exit(0);
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
async fn list_notes(store: State<'_, Store>, filter: Filter) -> Result<Vec<Summary>> {
    store.list(&filter)
}
#[tauri::command]
async fn get_note(store: State<'_, Store>, id: String) -> Result<Note> {
    store.get(&id)
}
#[tauri::command]
async fn note_summary(store: State<'_, Store>, id: String) -> Result<Summary> {
    store.summary(&id)
}
#[tauri::command]
async fn create_note(store: State<'_, Store>, body: String, meta: Meta) -> Result<Note> {
    store.create(&body, &meta)
}
#[tauri::command]
async fn save_note(store: State<'_, Store>, vault: State<'_, Vault>, id: String, body: String, meta: Meta, password: Option<String>) -> Result<()> {
    vault.save_note(&store, &id, &body, &meta, password.as_deref())
}
#[tauri::command]
async fn set_flag(store: State<'_, Store>, id: String, flag: String, value: bool) -> Result<()> {
    store.set_flag(&id, &flag, value)
}
#[tauri::command]
async fn delete_note(store: State<'_, Store>, vault: State<'_, Vault>, paths: State<'_, Paths>, id: String) -> Result<()> {
    store.delete(&id)?;
    vault.forget(&id);
    vault::sweep(&store, &paths.attachments)?;
    forget_orphans(&store)
}
#[tauri::command]
async fn empty_trash(store: State<'_, Store>) -> Result<()> {
    store.empty_trash()?;
    forget_orphans(&store)
}

/// Notes that match the search in other words; empty when search by meaning is off.
#[tauri::command]
async fn related_notes(app: tauri::AppHandle, filter: Filter) -> Result<Vec<meaning::Related>> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        if !store.meaning_enabled()? || filter.for_meaning().is_none() {
            return Ok(Vec::new());
        }
        meaning::related(&store, &*app.state::<Meaning>().model()?, &filter)
    })
    .await
    .map_err(|e| e.to_string())?
}
/// Whether search by meaning is on, and how many notes it has still to read.
#[tauri::command]
async fn meaning_status(store: State<'_, Store>) -> Result<(bool, usize)> {
    let on = store.meaning_enabled()?;
    Ok((on, if on { store.meaning_pending()?.len() } else { 0 }))
}
#[tauri::command]
async fn meaning_set_enabled(store: State<'_, Store>, meaning: State<'_, Meaning>, on: bool) -> Result<()> {
    store.meaning_set_enabled(on)?;
    if !on {
        meaning.unload();
    }
    Ok(())
}

/// Deletes keychain passwords of notes that are gone or no longer locked.
fn forget_orphans(store: &Store) -> Result<()> {
    for id in store.bio_prune()? {
        biometric::delete(&id);
    }
    Ok(())
}

#[tauri::command]
async fn bio_available() -> bool {
    biometric::available()
}
#[tauri::command]
async fn bio_has(store: State<'_, Store>, id: String) -> Result<bool> {
    Ok(biometric::available() && store.bio_has(&id)?)
}
/// Saves a note's password to the keychain for Touch ID unlock, after checking it is the right one.
#[tauri::command]
async fn bio_remember(store: State<'_, Store>, id: String, password: String) -> Result<()> {
    store.unlock(&id, &password)?;
    biometric::save(&id, &password)?;
    store.bio_mark(&id)
}
/// Touch ID prompt, then the remembered password (verified before it is returned).
#[tauri::command]
async fn bio_unlock(app: tauri::AppHandle, id: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let password = biometric::recall(&id)?;
        store.unlock(&id, &password)?;
        Ok::<_, store::Error>(password)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn counts(store: State<'_, Store>) -> Result<Counts> {
    store.counts()
}
#[tauri::command]
async fn tag_pairs(store: State<'_, Store>) -> Result<Vec<TagPair>> {
    store.tag_pairs()
}
#[tauri::command]
async fn lock_note(store: State<'_, Store>, vault: State<'_, Vault>, paths: State<'_, Paths>, id: String, password: String) -> Result<()> {
    vault.lock(&store, &paths.attachments, &id, &password)
}
/// The note's text. Its attachments stay readable until `forget_note`.
#[tauri::command]
async fn unlock_note(store: State<'_, Store>, vault: State<'_, Vault>, paths: State<'_, Paths>, id: String, password: String) -> Result<String> {
    vault.open(&store, &paths.attachments, &id, &password)
}
#[tauri::command]
async fn forget_note(vault: State<'_, Vault>, id: String) -> Result<()> {
    vault.forget(&id);
    Ok(())
}
/// Readable copies of an unlocked note's attachments, for duplicating or exporting its text elsewhere.
#[tauri::command]
async fn reveal_attachments(store: State<'_, Store>, vault: State<'_, Vault>, paths: State<'_, Paths>, id: String, text: String) -> Result<String> {
    vault.reveal(&store, &paths.attachments, &id, &text)
}
#[tauri::command]
async fn remove_lock(store: State<'_, Store>, vault: State<'_, Vault>, paths: State<'_, Paths>, id: String, password: String, meta: Meta) -> Result<()> {
    vault.remove_lock(&store, &paths.attachments, &id, &password, &meta)?;
    forget_orphans(&store)
}

#[tauri::command]
async fn records_get(store: State<'_, Store>, kind: String, prefix: String) -> Result<Vec<(String, String)>> {
    store.records(&kind, &prefix)
}
#[tauri::command]
async fn record_put(store: State<'_, Store>, kind: String, key: String, value: Option<String>) -> Result<()> {
    store.record_put(&kind, &key, value.as_deref())
}
#[tauri::command]
async fn annotations_get(store: State<'_, Store>, vault: State<'_, Vault>, name: String) -> Result<Vec<(String, String)>> {
    vault.annotations(&store, &name)
}
#[tauri::command]
async fn annotation_put(store: State<'_, Store>, vault: State<'_, Vault>, name: String, id: String, json: Option<String>) -> Result<()> {
    vault.put_annotation(&store, &name, &id, json.as_deref())
}
#[tauri::command]
async fn backlinks(store: State<'_, Store>, id: String, title: String) -> Result<Vec<Summary>> {
    store.backlinks(&id, &title)
}
#[tauri::command]
async fn find_by_title(store: State<'_, Store>, title: String) -> Result<Option<String>> {
    store.find_by_title(&title)
}
#[tauri::command]
async fn suggest_titles(store: State<'_, Store>, prefix: String) -> Result<Vec<String>> {
    store.suggest_titles(&prefix, 8)
}
#[tauri::command]
async fn versions(store: State<'_, Store>, id: String) -> Result<Vec<Version>> {
    store.versions(&id)
}
#[tauri::command]
async fn version_body(store: State<'_, Store>, version_id: i64) -> Result<String> {
    store.version_body(version_id)
}
#[tauri::command]
async fn bodies_for_tag(store: State<'_, Store>, tag: String) -> Result<Vec<(String, String)>> {
    store.bodies_for_tag(&tag)
}

/// Stores a pasted/dropped image; returns the file name used in `![](att:NAME)`.
#[tauri::command]
async fn save_attachment(paths: State<'_, Paths>, vault: State<'_, Vault>, queue: State<'_, ocr::OcrQueue>, data_b64: String, ext: String, note_id: Option<String>) -> Result<String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect::<String>().to_lowercase();
    let bytes = STANDARD.decode(data_b64).map_err(|e| e.to_string())?;
    let name = vault.save(&paths.attachments, note_id.as_deref(), &bytes, if ext.is_empty() { "png" } else { &ext })?;
    if !vault::is_sealed(&name) {
        queue.push(name.clone()); // text inside the picture becomes searchable shortly after
    }
    Ok(name)
}

/// Copies a PDF chosen in the file dialog into the attachments, without passing it through the web view.
#[tauri::command]
async fn import_pdf(paths: State<'_, Paths>, vault: State<'_, Vault>, queue: State<'_, ocr::OcrQueue>, path: String, note_id: Option<String>) -> Result<String> {
    if !pdf::is_pdf(&path) {
        return Err("not a PDF file".to_string().into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    keep_pdf(&paths, &vault, &queue, &bytes, note_id.as_deref())
}

/// A pasted or dropped PDF, sent as raw bytes; the note's id is in the `x-note` header.
#[tauri::command]
async fn save_pdf(paths: State<'_, Paths>, vault: State<'_, Vault>, queue: State<'_, ocr::OcrQueue>, request: tauri::ipc::Request<'_>) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the file's bytes".to_string().into());
    };
    let note_id = request.headers().get("x-note").and_then(|v| v.to_str().ok()).map(str::to_string);
    keep_pdf(&paths, &vault, &queue, bytes, note_id.as_deref())
}

fn keep_pdf(paths: &Paths, vault: &Vault, queue: &ocr::OcrQueue, bytes: &[u8], note_id: Option<&str>) -> Result<String> {
    if !bytes.starts_with(b"%PDF") {
        return Err("not a PDF file".to_string().into());
    }
    let name = vault.save(&paths.attachments, note_id, bytes, "pdf")?;
    if !vault::is_sealed(&name) {
        queue.push(name.clone());
    }
    Ok(name)
}

/// Writes a copy of an attached PDF with its annotations in it.
#[tauri::command]
async fn export_annotated_pdf(app: tauri::AppHandle, name: String, path: String) -> Result<()> {
    if !safe_name(&name) {
        return Err("bad attachment name".to_string().into());
    }
    let (store, vault, dirs) = (app.state::<Store>(), app.state::<Vault>(), app.state::<Paths>());
    let bytes = vault.read(&dirs.attachments, &name).ok_or_else(|| "unlock the note first".to_string())?;
    let marks: Vec<pdf::Mark> = vault.annotations(&store, &name)?.into_iter().filter_map(|(_, json)| serde_json::from_str(&json).ok()).collect();
    let out = pdf::annotated(&bytes, &marks)?;
    std::fs::write(path, out).map_err(|e| e.to_string())?;
    Ok(())
}

/// Attachment names are file names the app made itself; anything else never touches the disk.
fn safe_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// Text found inside an attached image. Uses the result the background reader already stored, or reads the image now.
#[tauri::command]
async fn image_text(app: tauri::AppHandle, name: String) -> Result<String> {
    if !safe_name(&name) {
        return Err("bad attachment name".into());
    }
    let store = app.state::<Store>();
    if let Some(text) = store.attachment_text(&name)? {
        return Ok(text);
    }
    let path = app.state::<Paths>().attachments.join(&name);
    tauri::async_runtime::spawn_blocking(move || {
        if !ocr::is_image(&name) || !path.is_file() {
            return Err("this attachment is not an image that can be read".to_string());
        }
        let text = ocr::recognize(&path)?.trim().to_string();
        app.state::<Store>().set_attachment_text(&name, &text).map_err(|e| e.to_string())?;
        Ok(text)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(Into::into)
}

/// Puts text on the macOS clipboard. The webview only allows that during a click in the page, which a native menu is not.
#[tauri::command]
async fn copy_text(text: String) -> Result<()> {
    use std::io::Write;
    let mut child = std::process::Command::new("pbcopy").stdin(std::process::Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    child.stdin.take().ok_or("pbcopy has no input")?.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    child.wait().map_err(|e| e.to_string())?;
    Ok(())
}

/// The user's saved LaTeX templates, as the JSON the frontend wrote.
#[tauri::command]
async fn templates_get(store: State<'_, Store>) -> Result<String> {
    Ok(store.kv_get("templates")?.unwrap_or_else(|| "[]".into()))
}
#[tauri::command]
async fn templates_set(store: State<'_, Store>, json: String) -> Result<()> {
    store.kv_set("templates", &json)
}

#[tauri::command]
async fn read_text_file(path: String) -> Result<String> {
    Ok(std::fs::read_to_string(path).map_err(|e| e.to_string())?)
}
#[tauri::command]
async fn write_text_file(path: String, text: String) -> Result<()> {
    Ok(std::fs::write(path, text).map_err(|e| e.to_string())?)
}

#[tauri::command]
async fn sync_folder(store: State<'_, Store>) -> Result<Option<String>> {
    sync::folder(&store)
}
#[tauri::command]
async fn sync_set_folder(store: State<'_, Store>, path: Option<String>) -> Result<()> {
    sync::set_folder(&store, path.as_deref())
}
/// Runs one sync pass if a folder is set. Files and database work happen off the async threads.
#[tauri::command]
async fn sync_now(app: tauri::AppHandle) -> Result<sync::Report> {
    let report = tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let Some(folder) = sync::folder(&store)? else { return Ok::<_, store::Error>((sync::Report::default(), app.clone())) };
        let report = sync::run(&store, &PathBuf::from(folder), &app.state::<Paths>().attachments)?;
        for name in &report.new_attachments {
            app.state::<ocr::OcrQueue>().push(name.clone());
        }
        Ok((report, app.clone()))
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(report.0)
}

/// Writes the database to `path` and the attached files into a folder beside it.
#[tauri::command]
async fn backup_db(store: State<'_, Store>, paths: State<'_, Paths>, path: String) -> Result<()> {
    let path = PathBuf::from(path);
    store.backup(&path)?;
    backup::copy_attachments(&paths.attachments, &backup::attachments_folder_for(&path))
}

/// Writes every unlocked note as a .md file (plus attachments/) into `dir`. Returns the count.
#[tauri::command]
async fn export_all(store: State<'_, Store>, paths: State<'_, Paths>, dir: String) -> Result<usize> {
    let dir = PathBuf::from(dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut used = std::collections::HashSet::new();
    let notes = store.all_bodies()?;
    for (title, body) in &notes {
        let base: String = title.chars().map(|c| if "/\\:*?\"<>|".contains(c) || c.is_control() { '-' } else { c }).collect();
        let base = base.trim().chars().take(100).collect::<String>();
        let mut name = base.clone();
        let mut n = 2;
        while !used.insert(name.to_lowercase()) {
            name = format!("{base} {n}");
            n += 1;
        }
        let text = body.replace("](att:", "](attachments/");
        std::fs::write(dir.join(format!("{name}.md")), text).map_err(|e| e.to_string())?;
    }
    if paths.attachments.is_dir() {
        let dest = dir.join("attachments");
        std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        // Only files an exported (unlocked) note refers to: never those of locked notes.
        for (_, body) in &notes {
            for name in vault::references(body).into_iter().filter(|n| !vault::is_sealed(n)) {
                let source = paths.attachments.join(&name);
                if source.is_file() {
                    std::fs::copy(source, dest.join(&name)).map_err(|e| e.to_string())?;
                }
            }
        }
    }
    Ok(notes.len())
}

fn mime_for(name: &str) -> &'static str {
    match name.trim_end_matches(".enc").rsplit('.').next().unwrap_or("") {
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // SAFETY: the first thing the app does; no other thread has started.
    unsafe { meaning::limit_threads() };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_shortcuts(["cmd+shift+space"])
                .expect("valid shortcut")
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed && shortcut.matches(Modifiers::SUPER | Modifiers::SHIFT, Code::Space) {
                        show_main(app);
                        let _ = app.emit("quick-new", ());
                    }
                })
                .build(),
        )
        // att://localhost/<file> serves images from the attachments folder.
        .register_uri_scheme_protocol("att", |ctx, request| {
            let respond = |status: u16, mime: &str, body: Vec<u8>| {
                tauri::http::Response::builder()
                    .status(status)
                    .header("Content-Type", mime)
                    .header("Access-Control-Allow-Origin", "*")
                    .body(body)
                    .unwrap()
            };
            let name = request.uri().path().trim_start_matches('/').to_string();
            let safe = safe_name(&name);
            let dir = ctx.app_handle().state::<Paths>().attachments.clone();
            let vault = ctx.app_handle().state::<Vault>();
            match safe.then(|| vault.read(&dir, &name)).flatten() {
                Some(bytes) => respond(200, mime_for(&name), bytes),
                None => respond(404, "text/plain", Vec::new()),
            }
        })
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            app.manage(Store::open(&data.join("cub.db")).map_err(|e| e.to_string())?);
            app.manage(Paths { attachments: data.join("attachments") });
            app.manage(Vault::default());
            app.manage(ocr::start(app.handle().clone(), data.join("attachments")));
            app.manage(Meaning::new(app.path().resource_dir()?.join("minilm")));
            meaning::start(app.handle().clone());
            // Daily rolling backup; the thread sleeps between checks so it costs nothing while idle.
            let handle = app.handle().clone();
            let backups = data.join("backups");
            std::thread::spawn(move || {
                loop {
                    if let Err(e) = backup::rotate(&handle.state::<Store>(), &backups) {
                        eprintln!("backup failed: {e}");
                    }
                    std::thread::sleep(backup::CHECK_EVERY);
                }
            });
            app.set_menu(menu::build(app.handle())?)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id == "quit" {
                request_quit(app);
            } else {
                let _ = app.emit("menu", id);
            }
        })
        // Closing the window hides it (Mac convention); the Dock icon or ⇧⌘Space brings it back.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_notes, get_note, note_summary, create_note, save_note, set_flag, delete_note, empty_trash, counts, tag_pairs,
            lock_note, unlock_note, forget_note, reveal_attachments, remove_lock, records_get, record_put, annotations_get, annotation_put, backlinks, find_by_title, suggest_titles, versions, version_body,
            bodies_for_tag, save_attachment, import_pdf, save_pdf, export_annotated_pdf, image_text, copy_text, templates_get, templates_set, read_text_file, write_text_file, backup_db, export_all, quit_app, print_page,
            sync_folder, sync_set_folder, sync_now, related_notes, meaning_status, meaning_set_enabled, bio_available, bio_has, bio_remember, bio_unlock
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            // Dock quit / system shutdown: let the frontend flush first.
            RunEvent::ExitRequested { api, code: None, .. } if !QUIT_OK.load(Ordering::SeqCst) => {
                api.prevent_exit();
                request_quit(app);
            }
            RunEvent::Reopen { has_visible_windows: false, .. } => show_main(app),
            _ => {}
        });
}
