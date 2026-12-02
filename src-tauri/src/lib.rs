mod backup;
mod biometric;
mod crypto;
mod menu;
mod ocr;
mod store;
mod sync;

use std::path::PathBuf;
use store::{Counts, Filter, Meta, Note, Result, Store, Summary, TagPair, Version};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_global_shortcut::{Code, Modifiers, ShortcutState};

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
async fn save_note(store: State<'_, Store>, id: String, body: String, meta: Meta, password: Option<String>) -> Result<()> {
    store.save(&id, &body, &meta, password.as_deref())
}
#[tauri::command]
async fn set_flag(store: State<'_, Store>, id: String, flag: String, value: bool) -> Result<()> {
    store.set_flag(&id, &flag, value)
}
#[tauri::command]
async fn delete_note(store: State<'_, Store>, id: String) -> Result<()> {
    store.delete(&id)?;
    forget_orphans(&store)
}
#[tauri::command]
async fn empty_trash(store: State<'_, Store>) -> Result<()> {
    store.empty_trash()?;
    forget_orphans(&store)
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
async fn lock_note(store: State<'_, Store>, id: String, password: String) -> Result<()> {
    store.lock(&id, &password)
}
#[tauri::command]
async fn unlock_note(store: State<'_, Store>, id: String, password: String) -> Result<String> {
    store.unlock(&id, &password)
}
#[tauri::command]
async fn remove_lock(store: State<'_, Store>, id: String, password: String, meta: Meta) -> Result<()> {
    store.remove_lock(&id, &password, &meta)?;
    forget_orphans(&store)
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
async fn save_attachment(paths: State<'_, Paths>, queue: State<'_, ocr::OcrQueue>, data_b64: String, ext: String) -> Result<String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect::<String>().to_lowercase();
    let bytes = STANDARD.decode(data_b64).map_err(|e| e.to_string())?;
    let name = format!("{}.{}", uuid::Uuid::new_v4(), if ext.is_empty() { "png" } else { &ext });
    std::fs::create_dir_all(&paths.attachments).map_err(|e| e.to_string())?;
    std::fs::write(paths.attachments.join(&name), bytes).map_err(|e| e.to_string())?;
    queue.push(name.clone()); // text inside the picture becomes searchable shortly after
    Ok(name)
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

#[tauri::command]
async fn backup_db(store: State<'_, Store>, path: String) -> Result<()> {
    store.backup(&PathBuf::from(path))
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
        for entry in std::fs::read_dir(&paths.attachments).map_err(|e| e.to_string())?.flatten() {
            let _ = std::fs::copy(entry.path(), dest.join(entry.file_name()));
        }
    }
    Ok(notes.len())
}

fn mime_for(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("") {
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
            match safe.then(|| std::fs::read(dir.join(&name)).ok()).flatten() {
                Some(bytes) => respond(200, mime_for(&name), bytes),
                None => respond(404, "text/plain", Vec::new()),
            }
        })
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            app.manage(Store::open(&data.join("cub.db")).map_err(|e| e.to_string())?);
            app.manage(Paths { attachments: data.join("attachments") });
            app.manage(ocr::start(app.handle().clone(), data.join("attachments")));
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
            lock_note, unlock_note, remove_lock, backlinks, find_by_title, suggest_titles, versions, version_body,
            bodies_for_tag, save_attachment, image_text, copy_text, templates_get, templates_set, read_text_file, write_text_file, backup_db, export_all, quit_app, print_page,
            sync_folder, sync_set_folder, sync_now, bio_available, bio_has, bio_remember, bio_unlock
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
