//! Folder sync between Macs: opt-in, one JSON file per note in a folder the user picks
//! (iCloud Drive, Dropbox, Syncthing, ...). The SQLite file itself is never synced.
//!
//! Each side remembers, per note, the content hash both sides agreed on last time (`sync_state`).
//! Comparing both sides against that base tells a one-sided edit (apply it) from a two-sided one
//! (keep the newer as the note and the older as a "conflict copy"), so no edit is silently dropped.
//! Only an explicit tombstone deletes a note; a file that merely vanished is restored from the local copy.

use crate::store::{Meta, OCR_SEP, Result, Store};
use crate::vault;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::Mutex;

/// Folders being synced right now; a second request for the same folder is skipped, not queued.
static RUNNING: Mutex<Vec<std::path::PathBuf>> = Mutex::new(Vec::new());

struct Running(std::path::PathBuf);
impl Running {
    fn claim(folder: &Path) -> Option<Running> {
        let mut busy = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        if busy.iter().any(|p| p == folder) {
            return None;
        }
        busy.push(folder.to_path_buf());
        Some(Running(folder.to_path_buf()))
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        RUNNING.lock().unwrap_or_else(|e| e.into_inner()).retain(|p| p != &self.0);
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct NoteFile {
    pub v: u32,
    pub id: String,
    /// Tombstone: the note was deleted for good.
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub trashed: bool,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub meta: Meta,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Notes whose local content changed because of this sync (the UI reloads them).
    pub changed: Vec<String>,
    pub pushed: usize,
    pub conflicts: usize,
    /// Attachment files that arrived (the OCR worker should read them).
    pub new_attachments: Vec<String>,
    /// Flashcard progress or PDF marks arrived from another Mac.
    pub records_changed: bool,
}

/// Stable 64-bit FNV-1a; the value is persisted, so it must never depend on the Rust version.
fn fnv(parts: &[&[u8]]) -> i64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for p in parts {
        for b in *p {
            h ^= u64::from(*b);
            h = h.wrapping_mul(0x100000001b3);
        }
        h ^= 0xff;
        h = h.wrapping_mul(0x100000001b3);
    }
    h as i64
}

fn hash_of(f: &NoteFile) -> i64 {
    let flags = format!("{}{}{}{}", f.locked as u8, f.pinned as u8, f.archived as u8, f.trashed as u8);
    fnv(&[f.body.as_bytes(), flags.as_bytes()])
}

fn local_stamp_sql() -> &'static str {
    "SELECT id, updated_at || ':' || length(body) || ':' || locked || pinned || archived || trashed FROM notes"
}

fn read_local(conn: &Connection, id: &str) -> Result<Option<NoteFile>> {
    let row = conn
        .query_row(
            "SELECT rowid, body, locked, pinned, archived, trashed, created_at, updated_at, title, snippet, has_todo, has_images FROM notes WHERE id=?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    NoteFile {
                        v: 1,
                        id: id.to_string(),
                        body: r.get(1)?,
                        locked: r.get(2)?,
                        pinned: r.get(3)?,
                        archived: r.get(4)?,
                        trashed: r.get(5)?,
                        created_at: r.get(6)?,
                        updated_at: r.get(7)?,
                        meta: Meta { title: r.get(8)?, snippet: r.get(9)?, has_todo: r.get(10)?, has_images: r.get(11)?, ..Meta::default() },
                        deleted: false,
                    },
                ))
            },
        )
        .optional()?;
    let Some((rowid, mut f)) = row else { return Ok(None) };
    let strings = |sql: &str| -> Result<Vec<String>> {
        let mut st = conn.prepare(sql)?;
        Ok(st.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    };
    f.meta.tags = strings("SELECT tag FROM note_tags WHERE note_id=?1")?;
    f.meta.links = strings("SELECT target FROM note_links WHERE note_id=?1")?;
    if !f.locked {
        let indexed: Option<String> = conn.query_row("SELECT body FROM notes_fts WHERE rowid=?1", [rowid], |r| r.get(0)).optional()?;
        f.meta.plain = indexed.map(|b| b.split(OCR_SEP).next().unwrap_or("").to_string()).unwrap_or_default();
    }
    Ok(Some(f))
}

fn stamp_of(conn: &Connection, id: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT updated_at || ':' || length(body) || ':' || locked || pinned || archived || trashed FROM notes WHERE id=?1", [id], |r| r.get(0))
        .optional()?)
}

/// Writes a remote note into the database, keeping its timestamps. `expect` guards against a local edit
/// that landed since we looked: if the note changed meanwhile nothing is written and false is returned.
fn apply(store: &Store, f: &NoteFile, expect: Option<&str>) -> Result<bool> {
    let mut conn = store.conn();
    let tx = conn.transaction()?;
    let current = stamp_of(&tx, &f.id)?;
    if current.as_deref() != expect {
        return Ok(false);
    }
    if current.is_none() {
        tx.execute(
            "INSERT INTO notes(id, title, title_key, body, created_at, updated_at) VALUES(?1, 'Untitled', 'untitled', '', ?2, ?3)",
            params![f.id, f.created_at, f.updated_at],
        )?;
    }
    let fts = if f.locked { "" } else { f.meta.fts_text(&f.body) };
    Store::write(&tx, &f.id, &f.body, fts, &f.meta, f.locked)?;
    if f.locked {
        // Locked on another Mac: earlier readable versions kept here must go too.
        tx.execute("DELETE FROM versions WHERE note_id=?1", [&f.id])?;
    }
    tx.execute(
        "UPDATE notes SET pinned=?2, archived=?3, trashed=?4, trashed_at=CASE WHEN ?4 THEN ?6 ELSE NULL END, created_at=?5, updated_at=?6 WHERE id=?1",
        params![f.id, f.pinned, f.archived, f.trashed, f.created_at, f.updated_at],
    )?;
    tx.commit()?;
    Ok(true)
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

fn file_stamp(path: &Path) -> Option<String> {
    let m = std::fs::metadata(path).ok()?;
    let ms = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis();
    Some(format!("{ms}:{}", m.len()))
}

fn read_remote(path: &Path) -> Option<NoteFile> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

struct State {
    hash: i64,
    local: String,
    remote: String,
}

fn load_state(conn: &Connection) -> Result<HashMap<String, State>> {
    let mut st = conn.prepare("SELECT note_id, hash, local_stamp, remote_stamp FROM sync_state")?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, State { hash: r.get(1)?, local: r.get(2)?, remote: r.get(3)? })))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn put_state(store: &Store, id: &str, hash: i64, notes_dir: &Path) -> Result<()> {
    let conn = store.conn();
    let local = stamp_of(&conn, id)?.unwrap_or_default();
    let remote = file_stamp(&notes_dir.join(format!("{id}.json"))).unwrap_or_default();
    conn.execute(
        "INSERT OR REPLACE INTO sync_state(note_id, hash, local_stamp, remote_stamp) VALUES(?1, ?2, ?3, ?4)",
        params![id, hash, local, remote],
    )?;
    Ok(())
}

fn drop_state(store: &Store, id: &str) -> Result<()> {
    store.conn().execute("DELETE FROM sync_state WHERE note_id=?1", [id])?;
    Ok(())
}

pub fn folder(store: &Store) -> Result<Option<String>> {
    Ok(store.conn().query_row("SELECT value FROM kv WHERE key='sync_folder'", [], |r| r.get(0)).optional()?)
}

/// Turns sync on for `path` or off (None). Switching folders forgets what was agreed before, so a
/// different folder can never be mistaken for "everything was deleted elsewhere".
pub fn set_folder(store: &Store, path: Option<&str>) -> Result<()> {
    let conn = store.conn();
    conn.execute("DELETE FROM sync_state", [])?;
    match path {
        Some(p) => conn.execute("INSERT OR REPLACE INTO kv(key, value) VALUES('sync_folder', ?1)", [p])?,
        None => conn.execute("DELETE FROM kv WHERE key='sync_folder'", [])?,
    };
    Ok(())
}

/// iCloud Drive keeps not-yet-downloaded files as hidden `.name.icloud` stubs; ask it to fetch them.
fn request_downloads(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') && name.ends_with(".icloud") {
            let _ = std::process::Command::new("brctl").arg("download").arg(e.path()).status();
        }
    }
}

const TOMBSTONE: &str = ".deleted";

/// Attachments that were removed on purpose (their note was locked), as noted in either folder.
/// Copies the markers across and removes the readable file from the shared folder.
fn share_removals(store: &Store, local: &Path, shared: &Path) -> Result<BTreeSet<String>> {
    let marked = |dir: &Path| -> BTreeSet<String> {
        std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok()?.strip_suffix(TOMBSTONE).map(String::from))
            .collect()
    };
    let (here, there) = (marked(local), marked(shared));
    let all: BTreeSet<String> = here.union(&there).cloned().collect();
    for name in &all {
        let marker = format!("{name}{TOMBSTONE}");
        std::fs::create_dir_all(local).map_err(|e| e.to_string())?;
        std::fs::write(shared.join(&marker), b"").map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(shared.join(name));
        // The local file goes through the same checks as everywhere else before it is removed.
        if local.join(name).is_file() {
            vault::queue_purge(store, name)?;
        } else {
            std::fs::write(local.join(&marker), b"").map_err(|e| e.to_string())?;
        }
    }
    Ok(all)
}

type RecordRow = (String, String, Option<String>, i64);

/// Each Mac writes only its own file of records, so two Macs can never overwrite each other's changes;
/// everyone reads all the files and the newest value of each record wins.
fn sync_records(store: &Store, dir: &Path) -> Result<bool> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    request_downloads(dir);
    let device = match store.kv_get("device_id")? {
        Some(d) => d,
        None => {
            let d = uuid::Uuid::new_v4().to_string();
            store.kv_set("device_id", &d)?;
            d
        }
    };
    let own = dir.join(format!("{device}.json"));
    let mut changed = false;
    for e in std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let path = e.path();
        if path == own || path.extension().is_none_or(|x| x != "json") {
            continue;
        }
        let Some(rows) = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Vec<RecordRow>>(&b).ok()) else { continue };
        for (kind, key, value, at) in rows {
            changed |= store.record_merge(&kind, &key, value.as_deref(), at)?;
        }
    }
    let mine = store.records_all()?;
    if !mine.is_empty() {
        let bytes = serde_json::to_vec(&mine).map_err(|e| e.to_string())?;
        if std::fs::read(&own).ok().as_deref() != Some(&bytes[..]) {
            write_atomic(&own, &bytes)?;
        }
    }
    Ok(changed)
}

fn copy_missing(from: &Path, to: &Path, removed: &BTreeSet<String>, only_new: &mut Vec<String>) {
    let _ = std::fs::create_dir_all(to);
    let Ok(entries) = std::fs::read_dir(from) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name.ends_with(TOMBSTONE) || removed.contains(&name) || !e.path().is_file() {
            continue;
        }
        let dest = to.join(&name);
        if !dest.exists() {
            let tmp = to.join(format!(".{name}.tmp"));
            if std::fs::copy(e.path(), &tmp).is_ok() && std::fs::rename(&tmp, &dest).is_ok() {
                only_new.push(name);
            }
        }
    }
}

/// One full sync pass. Safe to call at any time; a second call while one is running returns immediately.
pub fn run(store: &Store, folder: &Path, local_attachments: &Path) -> Result<Report> {
    let Some(_guard) = Running::claim(folder) else { return Ok(Report::default()) };
    let root = folder.join("Cub");
    let notes_dir = root.join("notes");
    let att_dir = root.join("attachments");
    std::fs::create_dir_all(&notes_dir).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&att_dir).map_err(|e| e.to_string())?;
    request_downloads(&notes_dir);
    request_downloads(&att_dir);

    let mut report = Report::default();
    // Pictures first, so every note we write can show its images.
    let mut pushed_files = Vec::new();
    let removed = share_removals(store, local_attachments, &att_dir)?;
    copy_missing(local_attachments, &att_dir, &removed, &mut pushed_files);
    copy_missing(&att_dir, local_attachments, &removed, &mut report.new_attachments);

    let remote: HashMap<String, String> = std::fs::read_dir(&notes_dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let id = name.strip_suffix(".json")?.to_string();
            (!id.starts_with('.')).then(|| file_stamp(&e.path()).map(|s| (id, s))).flatten()
        })
        .collect();
    let (state, local): (HashMap<String, State>, HashMap<String, String>) = {
        let conn = store.conn();
        let mut st = conn.prepare(local_stamp_sql())?;
        let local = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        (load_state(&conn)?, local)
    };

    let ids: BTreeSet<&String> = local.keys().chain(remote.keys()).chain(state.keys()).collect();
    let path_of = |id: &str| notes_dir.join(format!("{id}.json"));
    let read_local_note = |id: &str| -> Result<Option<NoteFile>> { read_local(&store.conn(), id) };

    for id in ids {
        let (st, lcur, rcur) = (state.get(id), local.get(id), remote.get(id));
        let push = |f: &NoteFile, report: &mut Report| -> Result<()> {
            write_atomic(&path_of(&f.id), &serde_json::to_vec(f).map_err(|e| e.to_string())?)?;
            put_state(store, &f.id, hash_of(f), &notes_dir)?;
            report.pushed += 1;
            Ok(())
        };
        match (lcur, rcur) {
            (None, None) => drop_state(store, id)?,
            // Only here: push it (a note we created, or a remote file that vanished).
            (Some(_), None) => {
                if let Some(f) = read_local_note(id)? {
                    push(&f, &mut report)?;
                }
            }
            (None, Some(_)) => {
                let Some(r) = read_remote(&path_of(id)) else { continue };
                if r.deleted {
                    drop_state(store, id)?;
                } else if st.is_some_and(|s| s.hash == hash_of(&r)) {
                    // We deleted it for good locally and nobody changed it since: tell the other side.
                    let tomb = NoteFile { v: 1, id: id.clone(), deleted: true, updated_at: crate::store::now(), ..NoteFile::default() };
                    write_atomic(&path_of(id), &serde_json::to_vec(&tomb).map_err(|e| e.to_string())?)?;
                    put_state(store, id, 0, &notes_dir)?;
                    report.pushed += 1;
                } else if apply(store, &r, None)? {
                    put_state(store, id, hash_of(&r), &notes_dir)?;
                    report.changed.push(id.clone());
                }
            }
            (Some(lstamp), Some(rstamp)) => {
                if st.is_some_and(|s| s.local == *lstamp && s.remote == *rstamp) {
                    continue; // nothing moved on either side
                }
                let Some(r) = read_remote(&path_of(id)) else { continue };
                let Some(l) = read_local_note(id)? else { continue };
                let base = st.map(|s| s.hash);
                let lh = hash_of(&l);
                if r.deleted {
                    if base == Some(lh) {
                        // Deleted elsewhere and untouched here: delete for good.
                        Store::purge(&store.conn(), "id = ?1", [id])?;
                        drop_state(store, id)?;
                        report.changed.push(id.clone());
                    } else {
                        push(&l, &mut report)?; // edited here after it was deleted there: keep it
                    }
                    continue;
                }
                let rh = hash_of(&r);
                if lh == rh {
                    put_state(store, id, lh, &notes_dir)?;
                    continue;
                }
                match (base != Some(lh), base != Some(rh)) {
                    (true, false) => push(&l, &mut report)?,
                    (false, true) => {
                        if apply(store, &r, Some(lstamp))? {
                            put_state(store, id, rh, &notes_dir)?;
                            report.changed.push(id.clone());
                        }
                    }
                    _ => {
                        // Both sides changed: the newer edit stays the note, the older becomes a visible copy.
                        report.conflicts += 1;
                        let (winner, loser) = if r.updated_at > l.updated_at { (&r, &l) } else { (&l, &r) };
                        let mut copy = loser.clone();
                        copy.id = uuid::Uuid::new_v4().to_string();
                        copy.meta.title = format!("{} (conflict copy)", copy.meta.title);
                        if !copy.locked {
                            copy.body.push_str("\n\n— Conflict copy kept by sync: this note was edited on two Macs.\n");
                        }
                        copy.pinned = false;
                        apply(store, &copy, None)?;
                        push(&copy, &mut report)?;
                        report.changed.push(copy.id.clone());
                        if std::ptr::eq(winner, &r) {
                            if apply(store, &r, Some(lstamp))? {
                                put_state(store, id, rh, &notes_dir)?;
                                report.changed.push(id.clone());
                            }
                        } else {
                            push(&l, &mut report)?;
                        }
                    }
                }
            }
        }
    }
    report.records_changed = sync_records(store, &root.join("records"))?;
    // After the notes and records, so a file is only removed once this Mac has the locked version of its note.
    vault::sweep(store, local_attachments)?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Filter;
    use std::path::PathBuf;
    use std::thread::sleep;
    use std::time::Duration;

    struct Mac {
        store: Store,
        att: PathBuf,
    }

    fn meta(title: &str, tags: &[&str]) -> Meta {
        Meta { title: title.into(), snippet: format!("about {title}"), tags: tags.iter().map(|s| s.to_string()).collect(), ..Meta::default() }
    }

    fn tick() {
        sleep(Duration::from_millis(15)); // timestamps are milliseconds
    }

    fn setup() -> (PathBuf, Mac, Mac) {
        let root = std::env::temp_dir().join(format!("cub-sync-{}", uuid::Uuid::new_v4()));
        let mk = |n: &str| {
            let att = root.join(n).join("attachments");
            std::fs::create_dir_all(&att).unwrap();
            Mac { store: Store::open_memory().unwrap(), att }
        };
        let (a, b) = (mk("a"), mk("b"));
        std::fs::create_dir_all(root.join("shared")).unwrap();
        (root, a, b)
    }

    fn sync(root: &Path, m: &Mac) -> Report {
        tick();
        run(&m.store, &root.join("shared"), &m.att).unwrap()
    }

    fn bodies(m: &Mac) -> Vec<String> {
        let f = Filter { view: "all".into(), tag: None, query: None, limit: None };
        let mut v: Vec<String> = m.store.list(&f).unwrap().iter().map(|s| m.store.get(&s.id).unwrap().body).collect();
        v.sort();
        v
    }

    #[test]
    fn note_travels_both_ways_with_tags_and_flags() {
        let (root, a, b) = setup();
        let n = a.store.create("Trip\n#travel", &meta("Trip", &["travel"])).unwrap();
        let id = n.summary.id;
        sync(&root, &a);
        let r = sync(&root, &b);
        assert_eq!(r.changed, vec![id.clone()]);
        let got = b.store.get(&id).unwrap();
        assert_eq!(got.body, "Trip\n#travel");
        assert_eq!(got.summary.tags, vec!["travel"]);
        assert_eq!(got.summary.title, "Trip");

        tick();
        b.store.save(&id, "Trip\n#travel\nmore", &meta("Trip", &["travel"]), None).unwrap();
        sync(&root, &b);
        sync(&root, &a);
        assert_eq!(a.store.get(&id).unwrap().body, "Trip\n#travel\nmore");

        // Flags change without touching the text.
        a.store.set_flag(&id, "pinned", true).unwrap();
        sync(&root, &a);
        sync(&root, &b);
        assert!(b.store.get(&id).unwrap().summary.pinned);
        // Nothing left to do: a quiet sync changes and pushes nothing.
        let quiet = sync(&root, &a);
        assert!(quiet.changed.is_empty() && quiet.pushed == 0, "{quiet:?}");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn two_sided_edit_keeps_both_versions() {
        let (root, a, b) = setup();
        let id = a.store.create("Plan", &meta("Plan", &[])).unwrap().summary.id;
        sync(&root, &a);
        sync(&root, &b);
        tick();
        a.store.save(&id, "Plan edited on A", &meta("Plan", &[]), None).unwrap();
        tick();
        b.store.save(&id, "Plan edited on B", &meta("Plan", &[]), None).unwrap(); // newer
        sync(&root, &a);
        let r = sync(&root, &b);
        assert_eq!(r.conflicts, 1);
        sync(&root, &a);
        for mac in [&a, &b] {
            let all = bodies(mac);
            assert_eq!(all.len(), 2, "{all:?}");
            assert!(all.iter().any(|x| x == "Plan edited on B"), "newer edit stays the note: {all:?}");
            assert!(all.iter().any(|x| x.starts_with("Plan edited on A") && x.contains("Conflict copy")), "older edit kept as a copy: {all:?}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn deletes_need_a_tombstone_and_never_beat_a_newer_edit() {
        let (root, a, b) = setup();
        let keep = a.store.create("Keep", &meta("Keep", &[])).unwrap().summary.id;
        let gone = a.store.create("Gone", &meta("Gone", &[])).unwrap().summary.id;
        let edited = a.store.create("Edited", &meta("Edited", &[])).unwrap().summary.id;
        sync(&root, &a);
        sync(&root, &b);

        a.store.delete(&gone).unwrap();
        a.store.delete(&edited).unwrap();
        sync(&root, &a); // writes tombstones
        tick();
        b.store.save(&edited, "Edited again on B", &meta("Edited", &[]), None).unwrap();
        sync(&root, &b);
        assert!(b.store.get(&gone).is_err(), "unchanged note deleted elsewhere is removed");
        assert_eq!(b.store.get(&edited).unwrap().body, "Edited again on B", "a later edit survives a delete");
        sync(&root, &a);
        assert_eq!(a.store.get(&edited).unwrap().body, "Edited again on B", "...and comes back to the deleting Mac");
        assert!(a.store.get(&keep).is_ok() && b.store.get(&keep).is_ok());

        // A vanished file (not a tombstone) is restored from the local copy, never deleted locally.
        std::fs::remove_file(root.join("shared/Cub/notes").join(format!("{keep}.json"))).unwrap();
        sync(&root, &b);
        assert!(b.store.get(&keep).is_ok());
        assert!(root.join("shared/Cub/notes").join(format!("{keep}.json")).exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn locked_notes_sync_only_as_ciphertext() {
        let (root, a, b) = setup();
        let id = a.store.create("Secret diary\nthe butler did it", &meta("Secret diary", &[])).unwrap().summary.id;
        a.store.lock(&id, "pw").unwrap();
        sync(&root, &a);
        let file = std::fs::read_to_string(root.join("shared/Cub/notes").join(format!("{id}.json"))).unwrap();
        assert!(!file.contains("butler"), "body must not be readable in the synced file: {file}");
        sync(&root, &b);
        let got = b.store.get(&id).unwrap();
        assert!(got.summary.locked && got.body.is_empty());
        assert_eq!(b.store.unlock(&id, "pw").unwrap(), "Secret diary\nthe butler did it");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn locking_removes_the_readable_attachment_everywhere_and_unlocking_restores_it() {
        let (root, a, b) = setup();
        let vault = crate::vault::Vault::default();
        std::fs::write(a.att.join("p.png"), b"picture").unwrap();
        let mut m = meta("Diary", &[]);
        m.has_images = true;
        let id = a.store.create("Diary\n![](att:p.png)", &m).unwrap().summary.id;
        sync(&root, &a);
        sync(&root, &b);
        assert!(b.att.join("p.png").exists());

        vault.lock(&a.store, &a.att, &id, "pw").unwrap();
        for _ in 0..2 {
            sync(&root, &a);
            sync(&root, &b);
        }
        sync(&root, &a);
        for dir in [a.att.clone(), b.att.clone(), root.join("shared/Cub/attachments")] {
            assert!(!dir.join("p.png").exists(), "readable copy left in {}", dir.display());
        }
        assert!(b.store.versions(&id).unwrap().is_empty());

        // Remove the lock on B: both Macs can show the picture again.
        let bv = crate::vault::Vault::default();
        bv.remove_lock(&b.store, &b.att, &id, "pw", &m).unwrap();
        sync(&root, &b);
        sync(&root, &a);
        let body = a.store.get(&id).unwrap().body;
        let name = crate::vault::references(&body).into_iter().next().unwrap();
        assert!(!crate::vault::is_sealed(&name));
        assert_eq!(std::fs::read(a.att.join(&name)).unwrap(), b"picture");
        assert_eq!(std::fs::read(b.att.join(&name)).unwrap(), b"picture");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn records_merge_newest_wins_and_removals_travel() {
        let (root, a, b) = setup();
        a.store.record_put("card", "one", Some("a1")).unwrap();
        b.store.record_put("card", "two", Some("b1")).unwrap();
        sync(&root, &a);
        sync(&root, &b);
        sync(&root, &a);
        let both = vec![("one".to_string(), "a1".to_string()), ("two".to_string(), "b1".to_string())];
        assert_eq!(a.store.records("card", "").unwrap(), both);
        assert_eq!(b.store.records("card", "").unwrap(), both);

        sleep(Duration::from_millis(5));
        b.store.record_put("card", "one", Some("b2")).unwrap();
        a.store.record_put("card", "two", None).unwrap();
        sync(&root, &a);
        sync(&root, &b);
        sync(&root, &a);
        let want = vec![("one".to_string(), "b2".to_string())];
        assert_eq!(a.store.records("card", "").unwrap(), want);
        assert_eq!(b.store.records("card", "").unwrap(), want);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn attachments_are_copied_both_ways_and_stubs_ignored() {
        let (root, a, b) = setup();
        std::fs::write(a.att.join("one.png"), b"1").unwrap();
        std::fs::write(b.att.join("two.png"), b"2").unwrap();
        std::fs::write(root.join("shared").join(".ignored.tmp"), b"x").unwrap();
        sync(&root, &a);
        let rb = sync(&root, &b);
        sync(&root, &a);
        assert_eq!(rb.new_attachments, vec!["one.png"]);
        assert!(b.att.join("one.png").exists() && a.att.join("two.png").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn switching_folder_forgets_history() {
        let (root, a, _b) = setup();
        a.store.create("x", &meta("x", &[])).unwrap();
        sync(&root, &a);
        let known = || a.store.conn().query_row("SELECT count(*) FROM sync_state", [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(known(), 1);
        set_folder(&a.store, Some("/elsewhere")).unwrap();
        assert_eq!(known(), 0);
        assert_eq!(folder(&a.store).unwrap().as_deref(), Some("/elsewhere"));
        set_folder(&a.store, None).unwrap();
        assert_eq!(folder(&a.store).unwrap(), None);
        std::fs::remove_dir_all(root).unwrap();
    }
}
