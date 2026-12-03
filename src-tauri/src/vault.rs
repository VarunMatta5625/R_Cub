//! Keeps the attached files of locked notes private.
//!
//! Locking writes an encrypted copy of each attachment under a new name (`<uuid>.<ext>.enc`) and points
//! the note at it. The readable original is removed once nothing else can need it, and a marker file
//! `<name>.deleted` tells other Macs to do the same. While a note is unlocked its keys are held here,
//! in memory only, so the webview can show its pictures and PDFs.
//!
//! A locked note's text is unreadable, so which files it uses is unknown until it has been unlocked once.
//! Until every locked note has been checked, originals are kept rather than risk breaking one of them.

use crate::crypto;
use crate::store::{Meta, Result, Store};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

const SALT_LEN: usize = 16;
type Salt = [u8; SALT_LEN];
type Key = [u8; 32];

/// Marks a record value (a PDF annotation) that is encrypted with its file's key.
const SEALED_VALUE: &str = "CUBA:";

/// Record kind: the readable attachments a locked note still refers to. Having one means the note was
/// checked. It is a record so that the other Macs learn it too.
const KEEPS: &str = "keeps";
/// Record kind: `<note id>/<name>`, every readable attachment the note has shown. A picture that was cropped or
/// taken out is no longer in the text, but locking the note must still not leave it lying around.
pub(crate) const HELD: &str = "held";
/// kv prefix: originals that should be removed as soon as nothing can need them.
const PURGE: &str = "purge:";

struct Session {
    salt: Salt,
    key: Key,
    files: HashMap<String, (Salt, Key)>,
}

/// Keys of the notes that are unlocked right now.
#[derive(Default)]
pub struct Vault(Mutex<HashMap<String, Session>>);

/// Names referred to as `att:NAME` in a note, each once.
pub fn references(body: &str) -> BTreeSet<String> {
    body.match_indices("att:")
        .map(|(i, _)| body[i + 4..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-').collect::<String>())
        .filter(|n| !n.is_empty())
        .collect()
}

pub fn is_sealed(name: &str) -> bool {
    name.ends_with(".enc")
}

/// Replaces whole references only, so `att:a.png` never rewrites part of `att:a.png.enc`.
fn rename_reference(body: &str, from: &str, to: &str) -> String {
    let needle = format!("att:{from}");
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some(i) = rest.find(&needle) {
        let end = i + needle.len();
        let whole = !rest[end..].starts_with(|c: char| c.is_ascii_alphanumeric() || c == '-' || (c == '.' && rest[end + 1..].starts_with(|d: char| d.is_ascii_alphanumeric())));
        out.push_str(&rest[..i]);
        out.push_str("att:");
        out.push_str(if whole { to } else { from });
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

fn extension(name: &str) -> &str {
    name.trim_end_matches(".enc").rsplit('.').next().filter(|e| e.len() <= 8).unwrap_or("bin")
}

fn write_file(dir: &Path, name: &str, bytes: &[u8]) -> Result<()> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!(".{name}.tmp"));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(name)).map_err(|e| e.to_string())?;
    Ok(())
}

fn seal_value(value: &str, salt: &Salt, key: &Key) -> Result<String> {
    Ok(format!("{SEALED_VALUE}{}", B64.encode(crypto::seal_bytes(value.as_bytes(), salt, key)?)))
}

fn open_value(value: &str, key: &Key) -> Option<String> {
    let data = B64.decode(value.strip_prefix(SEALED_VALUE)?).ok()?;
    String::from_utf8(crypto::open_bytes(&data, key).ok()?).ok()
}

/// Writes an encrypted copy of `name` and moves its annotations over to the copy. Returns the new name.
fn seal_file(store: &Store, dir: &Path, name: &str, salt: &Salt, key: &Key) -> Result<String> {
    let plain = std::fs::read(dir.join(name)).map_err(|e| e.to_string())?;
    let sealed = format!("{}.{}.enc", uuid::Uuid::new_v4(), extension(name));
    write_file(dir, &sealed, &crypto::seal_bytes(&plain, salt, key)?)?;
    for (k, v) in store.records("annot", &format!("{name}/"))? {
        let moved = format!("{sealed}/{}", &k[name.len() + 1..]);
        store.record_put("annot", &moved, Some(&seal_value(&v, salt, key)?))?;
    }
    Ok(sealed)
}

/// Encrypts every readable attachment of a note that no unlocked note uses.
/// Returns the new text, the originals to remove, and the readable names the note still uses.
fn seal_body(store: &Store, dir: &Path, id: &str, body: &str, salt: &Salt, key: &Key) -> Result<(String, Vec<String>, Vec<String>)> {
    let mut text = body.to_string();
    let (mut originals, mut kept) = (Vec::new(), Vec::new());
    for name in references(body) {
        if is_sealed(&name) || !dir.join(&name).is_file() {
            continue;
        }
        if used_elsewhere(store, id, &name)? {
            kept.push(name);
            continue;
        }
        let sealed = seal_file(store, dir, &name, salt, key)?;
        text = rename_reference(&text, &name, &sealed);
        originals.push(name);
    }
    Ok((text, originals, kept))
}

/// Whether an unlocked note other than `id` (which is about to be locked) shows this attachment.
fn used_elsewhere(store: &Store, id: &str, name: &str) -> Result<bool> {
    let needle = format!("att:{name}");
    Ok(store
        .conn()
        .prepare(
            "SELECT 1 FROM notes WHERE locked = 0 AND id != ?1 AND instr(body, ?2) > 0
             UNION ALL SELECT 1 FROM versions v JOIN notes n ON n.id = v.note_id WHERE n.locked = 0 AND n.id != ?1 AND instr(v.body, ?2) > 0 LIMIT 1",
        )?
        .exists(rusqlite::params![id, needle])?)
}

/// Readable attachments the note used to show: ones it was seen holding, and ones only its history refers to.
fn dropped_files(store: &Store, dir: &Path, id: &str, body: &str) -> Result<Vec<String>> {
    let prefix = format!("{id}/");
    let mut seen: BTreeSet<String> = store.records(HELD, &prefix)?.into_iter().map(|(k, _)| k[prefix.len()..].to_string()).collect();
    for version in store.versions(id)? {
        seen.extend(references(&store.version_body(version.id)?));
    }
    let now = references(body);
    let mut dropped = Vec::new();
    for name in seen {
        if !now.contains(&name) && !is_sealed(&name) && dir.join(&name).is_file() && !used_elsewhere(store, id, &name)? {
            dropped.push(name);
        }
    }
    Ok(dropped)
}

fn remember_checked(store: &Store, id: &str, kept: &[String], originals: &[String]) -> Result<()> {
    let list = kept.join("\n");
    if store.records(KEEPS, id)?.first().is_none_or(|(_, v)| *v != list) {
        store.record_put(KEEPS, id, Some(&list))?;
    }
    for name in originals {
        store.kv_set(&format!("{PURGE}{name}"), "1")?;
    }
    Ok(())
}

/// Removes originals that nothing can need any more. Safe to call at any time.
pub fn sweep(store: &Store, dir: &Path) -> Result<()> {
    let queued = store.kv_prefixed(PURGE)?;
    if queued.is_empty() {
        return Ok(());
    }
    let checked: HashMap<String, String> = store.records(KEEPS, "")?.into_iter().collect();
    let locked = store.locked_ids()?;
    // A locked note that has never been opened since pictures became private could use any of them.
    if locked.iter().any(|id| !checked.contains_key(id)) {
        return Ok(());
    }
    for (name, _) in queued {
        let held = locked.iter().any(|id| checked[id].lines().any(|n| n == name));
        if held || store.attachment_in_use(&name)? {
            continue;
        }
        match std::fs::remove_file(dir.join(&name)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string().into()),
        }
        write_file(dir, &format!("{name}.deleted"), b"")?;
        store.forget_attachment_text(&name)?;
        for (k, _) in store.records("annot", &format!("{name}/"))? {
            store.record_put("annot", &k, None)?;
        }
        store.kv_delete(&format!("{PURGE}{name}"))?;
    }
    Ok(())
}

/// Another Mac removed an original: queue the same here.
pub fn queue_purge(store: &Store, name: &str) -> Result<()> {
    store.kv_set(&format!("{PURGE}{name}"), "1")
}

impl Vault {
    fn sessions(&self) -> MutexGuard<'_, HashMap<String, Session>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Locks a note together with its attachments.
    pub fn lock(&self, store: &Store, dir: &Path, id: &str, password: &str) -> Result<()> {
        let note = store.get(id)?;
        if note.summary.locked {
            return Err("note is already locked".into());
        }
        let salt = crypto::new_salt();
        let key = crypto::derive_key(password, &salt)?;
        // Read before locking, which deletes the history.
        let dropped = dropped_files(store, dir, id, &note.body)?;
        let (text, mut originals, kept) = seal_body(store, dir, id, &note.body, &salt, &key)?;
        store.lock_as(id, password, Some(&text))?;
        originals.extend(dropped);
        remember_checked(store, id, &kept, &originals)?;
        sweep(store, dir)
    }

    /// Checks the password, protects any attachment that is still readable, and holds the keys until
    /// `forget`. Returns the note's text.
    pub fn open(&self, store: &Store, dir: &Path, id: &str, password: &str) -> Result<String> {
        let mut body = store.unlock(id, password)?;
        let salt = crypto::new_salt();
        let key = crypto::derive_key(password, &salt)?;
        let (text, originals, kept) = seal_body(store, dir, id, &body, &salt, &key)?;
        if text != body {
            store.reseal(id, &text, password)?;
            body = text;
        }
        remember_checked(store, id, &kept, &originals)?;
        sweep(store, dir)?;

        let mut derived: HashMap<Salt, Key> = HashMap::from([(salt, key)]);
        let mut files = HashMap::new();
        for name in references(&body).into_iter().filter(|n| is_sealed(n)) {
            // A file that has not synced yet is simply not shown.
            let Some(file_salt) = std::fs::read(dir.join(&name)).ok().and_then(|d| crypto::salt_of(&d)) else { continue };
            let file_key = match derived.get(&file_salt) {
                Some(k) => *k,
                None => {
                    let k = crypto::derive_key(password, &file_salt)?;
                    derived.insert(file_salt, k);
                    k
                }
            };
            files.insert(name, (file_salt, file_key));
        }
        self.sessions().insert(id.to_string(), Session { salt, key, files });
        Ok(body)
    }

    /// Turns the lock off: attachments become ordinary files again, under new names.
    pub fn remove_lock(&self, store: &Store, dir: &Path, id: &str, password: &str, meta: &Meta) -> Result<()> {
        let body = self.open(store, dir, id, password)?;
        let text = self.reveal(store, dir, id, &body)?;
        store.remove_lock_as(id, &text, meta)?;
        store.record_put(KEEPS, id, None)?;
        self.forget(id);
        Ok(())
    }

    pub fn forget(&self, id: &str) {
        self.sessions().remove(id);
    }

    /// Writes readable copies of the encrypted attachments in `text` and points the text at them.
    pub fn reveal(&self, store: &Store, dir: &Path, id: &str, text: &str) -> Result<String> {
        let mut out = text.to_string();
        for name in references(text).into_iter().filter(|n| is_sealed(n)) {
            let found = self.sessions().get(id).and_then(|s| s.files.get(&name).copied());
            let Some((_, key)) = found else { continue };
            let plain = crypto::open_bytes(&std::fs::read(dir.join(&name)).map_err(|e| e.to_string())?, &key)?;
            let open_name = format!("{}.{}", uuid::Uuid::new_v4(), extension(&name));
            write_file(dir, &open_name, &plain)?;
            for (k, v) in store.records("annot", &format!("{name}/"))? {
                if let Some(v) = open_value(&v, &key) {
                    store.record_put("annot", &format!("{open_name}/{}", &k[name.len() + 1..]), Some(&v))?;
                }
            }
            out = rename_reference(&out, &name, &open_name);
        }
        Ok(out)
    }

    /// Saves a note's text. For a locked note, also records which readable files the new text names,
    /// so that locking another note never removes one that was pasted in here.
    pub fn save_note(&self, store: &Store, id: &str, body: &str, meta: &Meta, password: Option<&str>) -> Result<()> {
        store.save(id, body, meta, password)?;
        if store.summary(id)?.locked {
            let kept: Vec<String> = references(body).into_iter().filter(|n| !is_sealed(n)).collect();
            remember_checked(store, id, &kept, &[])?;
        }
        Ok(())
    }

    /// Stores a new attachment for a note; encrypted from the start if the note is an unlocked locked one.
    pub fn save(&self, dir: &Path, note_id: Option<&str>, bytes: &[u8], ext: &str) -> Result<String> {
        let plain_name = format!("{}.{ext}", uuid::Uuid::new_v4());
        let mut sessions = self.sessions();
        let Some(s) = note_id.and_then(|id| sessions.get_mut(id)) else {
            write_file(dir, &plain_name, bytes)?;
            return Ok(plain_name);
        };
        let name = format!("{plain_name}.enc");
        write_file(dir, &name, &crypto::seal_bytes(bytes, &s.salt, &s.key)?)?;
        s.files.insert(name.clone(), (s.salt, s.key));
        Ok(name)
    }

    fn key_of(&self, name: &str) -> Option<(Salt, Key)> {
        self.sessions().values().find_map(|s| s.files.get(name).copied())
    }

    /// The readable bytes of an attachment, if it is not encrypted or its note is unlocked.
    pub fn read(&self, dir: &Path, name: &str) -> Option<Vec<u8>> {
        let data = std::fs::read(dir.join(name)).ok()?;
        if !is_sealed(name) {
            return Some(data);
        }
        crypto::open_bytes(&data, &self.key_of(name)?.1).ok()
    }

    /// Annotations of one attachment, as (id, json).
    pub fn annotations(&self, store: &Store, name: &str) -> Result<Vec<(String, String)>> {
        let rows = store.records("annot", &format!("{name}/"))?;
        let key = if is_sealed(name) { self.key_of(name) } else { None };
        Ok(rows
            .into_iter()
            .filter_map(|(k, v)| {
                let id = k[name.len() + 1..].to_string();
                if is_sealed(name) { Some((id, open_value(&v, &key?.1)?)) } else { Some((id, v)) }
            })
            .collect())
    }

    pub fn put_annotation(&self, store: &Store, name: &str, id: &str, json: Option<&str>) -> Result<()> {
        let value = match json {
            Some(v) if is_sealed(name) => {
                let (salt, key) = self.key_of(name).ok_or("unlock the note first")?;
                Some(seal_value(v, &salt, &key)?)
            }
            other => other.map(String::from),
        };
        store.record_put("annot", &format!("{name}/{id}"), value.as_deref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Box_ {
        store: Store,
        vault: Vault,
        dir: PathBuf,
    }

    fn setup() -> Box_ {
        let dir = std::env::temp_dir().join(format!("cub-vault-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Box_ { store: Store::open_memory().unwrap(), vault: Vault::default(), dir }
    }

    fn meta(title: &str) -> Meta {
        Meta { title: title.into(), has_images: true, ..Meta::default() }
    }

    fn only_ref(body: &str) -> String {
        references(body).into_iter().next().unwrap()
    }

    #[test]
    fn reference_names_are_found_and_renamed_whole() {
        let body = "![a](att:a.png) [p](att:b.pdf#page=2) att:a.png.enc end att:a.png.";
        assert_eq!(references(body).into_iter().collect::<Vec<_>>(), vec!["a.png", "a.png.", "a.png.enc", "b.pdf"]);
        assert_eq!(rename_reference("(att:a.png) att:a.png.enc att:a.png.", "a.png", "z"), "(att:z) att:a.png.enc att:z.");
        // PDF embeds keep their page list and layout when the file is renamed.
        assert_eq!(rename_reference("![L](att:b.pdf#pages=2,5&view=side)", "b.pdf", "z.pdf.enc"), "![L](att:z.pdf.enc#pages=2,5&view=side)");
    }

    #[test]
    fn lock_hides_attachments_and_their_text() {
        let t = setup();
        std::fs::write(t.dir.join("p.png"), b"picture").unwrap();
        t.store.set_attachment_text("p.png", "secret words").unwrap();
        t.store.record_put("annot", "p.png/1", Some("mark")).unwrap();
        let id = t.store.create("Diary\n![](att:p.png)", &meta("Diary")).unwrap().summary.id;

        t.vault.lock(&t.store, &t.dir, &id, "pw").unwrap();
        assert!(!t.dir.join("p.png").exists(), "the readable original is gone");
        assert!(t.dir.join("p.png.deleted").exists());
        assert_eq!(t.store.attachment_text("p.png").unwrap(), None);
        assert!(t.store.records("annot", "p.png/").unwrap().is_empty());

        let body = t.vault.open(&t.store, &t.dir, &id, "pw").unwrap();
        let sealed = only_ref(&body);
        assert!(is_sealed(&sealed));
        assert!(!std::fs::read(t.dir.join(&sealed)).unwrap().windows(7).any(|w| w == b"picture"));
        assert_eq!(t.vault.read(&t.dir, &sealed).unwrap(), b"picture");
        assert_eq!(t.vault.annotations(&t.store, &sealed).unwrap(), vec![("1".to_string(), "mark".to_string())]);
        assert!(!t.store.records("annot", &sealed).unwrap()[0].1.contains("mark"), "annotations are encrypted too");

        t.vault.forget(&id);
        assert!(t.vault.read(&t.dir, &sealed).is_none(), "no key, no picture");

        t.vault.remove_lock(&t.store, &t.dir, &id, "pw", &meta("Diary")).unwrap();
        let open = t.store.get(&id).unwrap().body;
        let name = only_ref(&open);
        assert!(!is_sealed(&name) && name != "p.png");
        assert_eq!(std::fs::read(t.dir.join(&name)).unwrap(), b"picture");
        assert_eq!(t.vault.annotations(&t.store, &name).unwrap()[0].1, "mark");
        std::fs::remove_dir_all(&t.dir).unwrap();
    }

    #[test]
    fn lock_removes_pictures_the_note_no_longer_shows() {
        let t = setup();
        for name in ["full.png", "crop.png", "lent.png"] {
            std::fs::write(t.dir.join(name), name.as_bytes()).unwrap();
        }
        t.store.set_attachment_text("full.png", "secret words").unwrap();
        let id = t.store.create("N ![](att:full.png) ![](att:lent.png)", &meta("N")).unwrap().summary.id;
        let other = t.store.create("O ![](att:lent.png)", &meta("O")).unwrap().summary.id;
        // Cropped, and one picture taken out.
        t.store.save(&id, "N ![](att:crop.png)", &meta("N"), None).unwrap();

        t.vault.lock(&t.store, &t.dir, &id, "pw").unwrap();
        assert!(!t.dir.join("full.png").exists(), "the uncropped original is gone");
        assert!(t.dir.join("full.png.deleted").exists());
        assert_eq!(t.store.attachment_text("full.png").unwrap(), None);
        assert!(!t.dir.join("crop.png").exists(), "the shown picture is encrypted");
        assert!(t.dir.join("lent.png").exists(), "another note still shows it");
        assert!(t.store.get(&other).unwrap().body.contains("att:lent.png"));
        std::fs::remove_dir_all(&t.dir).unwrap();
    }

    #[test]
    fn shared_and_unchecked_attachments_are_never_removed() {
        let t = setup();
        std::fs::write(t.dir.join("s.png"), b"shared").unwrap();
        std::fs::write(t.dir.join("o.png"), b"old").unwrap();
        // A note that was locked before attachments were protected: its references are unknown.
        let old = t.store.create("Old ![](att:o.png)", &meta("Old")).unwrap().summary.id;
        t.store.lock(&old, "pw").unwrap();
        let open = t.store.create("Open ![](att:s.png)", &meta("Open")).unwrap().summary.id;
        let secret = t.store.create("S ![](att:s.png) ![](att:o.png)", &meta("S")).unwrap().summary.id;

        t.vault.lock(&t.store, &t.dir, &secret, "pw").unwrap();
        assert!(t.dir.join("s.png").exists(), "another unlocked note shows it");
        assert!(t.dir.join("o.png").exists(), "the old locked note may use it");

        // Opening the old note checks it; its picture is then encrypted for it and the original can go.
        let body = t.vault.open(&t.store, &t.dir, &old, "pw").unwrap();
        assert!(is_sealed(&only_ref(&body)));
        assert!(!t.dir.join("o.png").exists());
        assert!(t.dir.join("s.png").exists());
        assert!(t.store.get(&open).unwrap().body.contains("att:s.png"));
        std::fs::remove_dir_all(&t.dir).unwrap();
    }

    #[test]
    fn a_file_pasted_into_a_locked_note_survives_locking_its_owner() {
        let t = setup();
        std::fs::write(t.dir.join("m.png"), b"map").unwrap();
        let secret = t.store.create("S", &meta("S")).unwrap().summary.id;
        t.vault.lock(&t.store, &t.dir, &secret, "pw").unwrap();
        let owner = t.store.create("O ![](att:m.png)", &meta("O")).unwrap().summary.id;
        t.vault.open(&t.store, &t.dir, &secret, "pw").unwrap();
        t.vault.save_note(&t.store, &secret, "S ![](att:m.png)", &meta("S"), Some("pw")).unwrap();

        t.vault.lock(&t.store, &t.dir, &owner, "pw").unwrap();
        assert!(t.dir.join("m.png").exists(), "the locked note still names it");
        std::fs::remove_dir_all(&t.dir).unwrap();
    }

    #[test]
    fn pictures_added_to_an_open_locked_note_are_encrypted() {
        let t = setup();
        let id = t.store.create("N", &meta("N")).unwrap().summary.id;
        t.vault.lock(&t.store, &t.dir, &id, "pw").unwrap();
        t.vault.open(&t.store, &t.dir, &id, "pw").unwrap();
        let name = t.vault.save(&t.dir, Some(&id), b"new", "png").unwrap();
        assert!(is_sealed(&name));
        assert_eq!(t.vault.read(&t.dir, &name).unwrap(), b"new");
        let plain = t.vault.save(&t.dir, Some("some-other-note"), b"new", "png").unwrap();
        assert!(!is_sealed(&plain));
        std::fs::remove_dir_all(&t.dir).unwrap();
    }
}
