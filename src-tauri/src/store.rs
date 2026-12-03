//! SQLite-backed note store. The frontend owns markdown parsing (title, tags,
//! links, todo/image flags arrive as `Meta`); this layer stores, searches and encrypts.

use crate::crypto;
use rusqlite::{Connection, OptionalExtension, Transaction, params, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug)]
pub struct Error(pub String);
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error(e.to_string())
    }
}
impl From<String> for Error {
    fn from(s: String) -> Self {
        Error(s)
    }
}
impl From<&str> for Error {
    fn from(s: &str) -> Self {
        Error(s.to_string())
    }
}
impl Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.0)
    }
}
pub type Result<T> = std::result::Result<T, Error>;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS notes(
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  title_key TEXT NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  locked INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  trashed INTEGER NOT NULL DEFAULT 0,
  has_todo INTEGER NOT NULL DEFAULT 0,
  has_images INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  trashed_at INTEGER
);
CREATE INDEX IF NOT EXISTS notes_title_key ON notes(title_key);
CREATE TABLE IF NOT EXISTS note_tags(
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY(note_id, tag)
);
CREATE INDEX IF NOT EXISTS note_tags_tag ON note_tags(tag);
CREATE TABLE IF NOT EXISTS note_links(
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  target TEXT NOT NULL,
  PRIMARY KEY(note_id, target)
);
CREATE INDEX IF NOT EXISTS note_links_target ON note_links(target);
CREATE TABLE IF NOT EXISTS versions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_note ON versions(note_id, created_at);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_state(
  note_id TEXT PRIMARY KEY,
  hash INTEGER NOT NULL,
  local_stamp TEXT NOT NULL,
  remote_stamp TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attachment_text(
  name TEXT PRIMARY KEY,
  text TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(title, body, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS records(
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(kind, key)
);
CREATE TABLE IF NOT EXISTS meaning(
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  hash INTEGER NOT NULL,
  vector BLOB NOT NULL,
  PRIMARY KEY(note_id, seq)
);
CREATE TABLE IF NOT EXISTS meaning_done(note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE);
";

/// Separates a note's own text from the text recognised in its images inside the search index.
pub(crate) const OCR_SEP: &str = "\u{1}";
const VERSION_INTERVAL_MS: i64 = 5 * 60 * 1000;
const VERSION_LIMIT: i64 = 100;
const TRASH_RETENTION_MS: i64 = 30 * 24 * 60 * 60 * 1000;

pub(crate) fn now() -> i64 {
    now_ms()
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub title: String,
    pub snippet: String,
    pub tags: Vec<String>,
    pub links: Vec<String>,
    pub has_todo: bool,
    pub has_images: bool,
    /// Visible text (URLs stripped) for the search index; empty means "index the raw body".
    #[serde(default)]
    pub plain: String,
}

impl Meta {
    pub(crate) fn fts_text<'a>(&'a self, body: &'a str) -> &'a str {
        if self.plain.is_empty() { body } else { &self.plain }
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub pinned: bool,
    pub locked: bool,
    pub archived: bool,
    pub trashed: bool,
    pub has_todo: bool,
    pub tags: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Debug)]
pub struct Note {
    #[serde(flatten)]
    pub summary: Summary,
    /// Empty for locked notes; call `unlock` to read them.
    pub body: String,
}

#[derive(Deserialize, Debug)]
pub struct Filter {
    /// notes | todo | untagged | archive | trash | locked | all | tag
    pub view: String,
    pub tag: Option<String>,
    pub query: Option<String>,
    /// Page size; the frontend asks for more as the list is scrolled. Defaults to 2000.
    #[serde(default)]
    pub limit: Option<i64>,
}

#[derive(Serialize, Debug)]
pub struct Counts {
    pub notes: i64,
    pub todo: i64,
    pub untagged: i64,
    pub archive: i64,
    pub trash: i64,
    pub locked: i64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: i64,
    pub created_at: i64,
    pub size: i64,
}

#[derive(Serialize, Debug)]
pub struct TagPair {
    pub tag: String,
    pub note_id: String,
}

const SUMMARY_COLS: &str = "n.id, n.title, n.snippet, n.pinned, n.locked, n.archived, n.trashed, n.has_todo, n.created_at, n.updated_at, (SELECT group_concat(tag, char(31)) FROM note_tags WHERE note_id = n.id)";

fn summary_from_row(r: &rusqlite::Row) -> rusqlite::Result<Summary> {
    let tags: Option<String> = r.get(10)?;
    Ok(Summary {
        id: r.get(0)?,
        title: r.get(1)?,
        snippet: r.get(2)?,
        pinned: r.get(3)?,
        locked: r.get(4)?,
        archived: r.get(5)?,
        trashed: r.get(6)?,
        has_todo: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
        tags: tags.map(|t| t.split('\u{1f}').map(String::from).collect()).unwrap_or_default(),
    })
}

/// SQLite's `snippet()` takes time with the square of the matches: seconds for one keystroke in a note
/// holding a textbook. Beyond this many characters the excerpt is cut here instead.
const SNIPPET_LIMIT: usize = 100_000;
/// Stands in for the snippet of such a note until it is cut.
const LONG_NOTE: &str = "\u{3}";

/// The words around the first place `term` appears, marked the way `snippet()` marks them.
fn excerpt(text: &str, term: &str) -> Option<String> {
    // ASCII lowering keeps every byte where it was, so positions carry over to `text`.
    // Word search matches from the start of a word, so the highlight must too.
    let (lower, term) = (text.to_ascii_lowercase(), term.to_ascii_lowercase());
    let at = lower.match_indices(&term).map(|(i, _)| i).find(|&i| !text[..i].ends_with(char::is_alphanumeric))?;
    let end = at + term.len();
    let clean = |s: &str| s.replace(['\n', '\u{c}', '\u{1}'], " ");
    let from = text[..at].char_indices().rev().nth(40).map_or(0, |(i, _)| i);
    let to = text[end..].char_indices().nth(90).map_or(text.len(), |(i, _)| end + i);
    Some(format!("…{}\u{1}{}\u{2}{}…", clean(&text[from..at]), clean(&text[at..end]), clean(&text[end..to])))
}

fn like_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

#[derive(Default, Debug, PartialEq)]
struct Query {
    fts: Option<String>,
    /// The first word looked for, to cut an excerpt from very long notes.
    term: Option<String>,
    flags: Vec<&'static str>,
    tags: Vec<String>,
}

/// Search syntax: words (prefix match), "phrases", -excluded, #tag, @todo @untagged
/// @locked @images @pinned, and @title (following words match titles only).
fn parse_query(input: &str) -> Query {
    let mut tokens: Vec<(String, bool)> = Vec::new(); // (text, quoted)
    let mut cur = String::new();
    let mut in_quote = false;
    let mut quoted = false;
    for c in input.chars() {
        match c {
            '"' => {
                if in_quote && !cur.is_empty() {
                    tokens.push((std::mem::take(&mut cur), true));
                }
                in_quote = !in_quote;
                quoted = in_quote;
            }
            c if c.is_whitespace() && !in_quote => {
                if !cur.is_empty() {
                    tokens.push((std::mem::take(&mut cur), quoted));
                }
                quoted = false;
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        tokens.push((cur, quoted));
    }

    let mut q = Query::default();
    let (mut pos, mut neg) = (Vec::new(), Vec::new());
    let mut title_only = false;
    for (tok, quoted) in tokens {
        if !quoted {
            if let Some(flag) = tok.strip_prefix('@') {
                match flag.to_lowercase().as_str() {
                    "todo" => q.flags.push("n.has_todo = 1"),
                    "untagged" => q.flags.push("NOT EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id)"),
                    "locked" => q.flags.push("n.locked = 1"),
                    "images" => q.flags.push("n.has_images = 1"),
                    "pinned" => q.flags.push("n.pinned = 1"),
                    "title" => title_only = true,
                    _ => {}
                }
                continue;
            }
            if let Some(tag) = tok.strip_prefix('#') {
                if !tag.is_empty() {
                    q.tags.push(tag.to_lowercase());
                }
                continue;
            }
        }
        let (negated, text) = match tok.strip_prefix('-') {
            Some(rest) if !quoted && !rest.is_empty() => (true, rest.to_string()),
            _ => (false, tok),
        };
        let text = text.replace('"', "");
        if !text.chars().any(|c| c.is_alphanumeric()) {
            continue;
        }
        let star = if quoted { "" } else { "*" };
        let term = format!("{}\"{}\"{}", if title_only { "title : " } else { "" }, text, star);
        if !negated && q.term.is_none() {
            q.term = Some(text.clone());
        }
        if negated { neg.push(term) } else { pos.push(term) }
    }
    if !pos.is_empty() {
        let mut s = pos.join(" ");
        if !neg.is_empty() {
            s = format!("({s}) NOT ({})", neg.join(" OR "));
        }
        q.fts = Some(s);
    }
    q
}

impl Filter {
    /// For search by meaning: the plain words asked for, and a filter for the notes in scope.
    /// `None` for an exact search (quotes, exclusions, titles only) or one without words.
    pub fn for_meaning(&self) -> Option<(String, Filter)> {
        let query = self.query.as_deref()?;
        let (mut words, mut scope) = (Vec::new(), Vec::new());
        if query.contains('"') {
            return None;
        }
        for token in query.split_whitespace() {
            if token.eq_ignore_ascii_case("@title") || (token.len() > 1 && token.starts_with('-')) {
                return None;
            }
            if token.starts_with('#') || token.starts_with('@') { scope.push(token) } else { words.push(token) }
        }
        let words = words.join(" ");
        if words.chars().filter(|c| c.is_alphanumeric()).count() < 3 {
            return None;
        }
        Some((words, Filter { view: self.view.clone(), tag: self.tag.clone(), query: Some(scope.join(" ")), limit: Some(5000) }))
    }
}

pub struct Store(Mutex<Connection>);

impl Store {
    pub fn open(path: &Path) -> Result<Store> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        // WAL makes NORMAL durable across app crashes; it only risks the last commit on power loss.
        // Fewer fsyncs per save; cap the WAL file so it never lingers at a large size.
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "journal_size_limit", 4 * 1024 * 1024)?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn open_memory() -> Result<Store> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Store> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.execute_batch(SCHEMA)?;
        let store = Store(Mutex::new(conn));
        store.purge_old_trash()?;
        Ok(store)
    }

    pub(crate) fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn purge_old_trash(&self) -> Result<()> {
        let cutoff = now_ms() - TRASH_RETENTION_MS;
        let conn = self.conn();
        Self::purge(&conn, "trashed = 1 AND trashed_at < ?1", params![cutoff])
    }

    pub(crate) fn purge(conn: &Connection, cond: &str, args: impl rusqlite::Params + Clone) -> Result<()> {
        conn.execute(&format!("DELETE FROM notes_fts WHERE rowid IN (SELECT rowid FROM notes WHERE {cond})"), args.clone())?;
        conn.execute(&format!("DELETE FROM notes WHERE {cond}"), args)?;
        Ok(())
    }

    /// Writes content + derived metadata and refreshes tags/links/FTS. `stored_body` is what
    /// goes in the column (ciphertext for locked notes); `fts_body` is what search may see.
    pub(crate) fn write(tx: &Transaction, id: &str, stored_body: &str, fts_body: &str, meta: &Meta, locked: bool) -> Result<()> {
        let title = if meta.title.trim().is_empty() { "Untitled" } else { meta.title.trim() };
        let snippet = if locked { "" } else { meta.snippet.as_str() };
        tx.execute(
            "UPDATE notes SET title=?2, title_key=?3, snippet=?4, body=?5, locked=?6, has_todo=?7, has_images=?8, updated_at=?9 WHERE id=?1",
            params![id, title, title.to_lowercase(), snippet, stored_body, locked, !locked && meta.has_todo, !locked && meta.has_images, now_ms()],
        )?;
        if !locked {
            for name in crate::vault::references(stored_body) {
                tx.execute(
                    "INSERT OR IGNORE INTO records(kind, key, value, updated_at) VALUES(?1, ?2, '1', ?3)",
                    params![crate::vault::HELD, format!("{id}/{name}"), now_ms()],
                )?;
            }
        }
        // The text changed, so search by meaning reads it again; a locked note keeps nothing.
        tx.execute("DELETE FROM meaning_done WHERE note_id=?1", [id])?;
        if locked {
            tx.execute("DELETE FROM meaning WHERE note_id=?1", [id])?;
        }
        tx.execute("DELETE FROM note_tags WHERE note_id=?1", [id])?;
        tx.execute("DELETE FROM note_links WHERE note_id=?1", [id])?;
        if !locked {
            for tag in &meta.tags {
                tx.execute("INSERT OR IGNORE INTO note_tags(note_id, tag) VALUES(?1, ?2)", params![id, tag.to_lowercase()])?;
            }
            for link in &meta.links {
                tx.execute("INSERT OR IGNORE INTO note_links(note_id, target) VALUES(?1, ?2)", params![id, link.trim().to_lowercase()])?;
            }
        }
        tx.execute("DELETE FROM notes_fts WHERE rowid = (SELECT rowid FROM notes WHERE id=?1)", [id])?;
        // Text inside the note's images and PDFs is searchable too (after a separator the tokenizer ignores).
        let ocr = if locked || !stored_body.contains("att:") { String::new() } else { Self::image_text(tx, stored_body)? };
        let indexed = if ocr.is_empty() { fts_body.to_string() } else { format!("{fts_body}{OCR_SEP}{ocr}") };
        tx.execute(
            "INSERT INTO notes_fts(rowid, title, body) VALUES((SELECT rowid FROM notes WHERE id=?1), ?2, ?3)",
            params![id, title, indexed],
        )?;
        Ok(())
    }

    /// Recognised text of every attachment the body refers to (`att:NAME`), joined by newlines.
    fn image_text(conn: &Connection, body: &str) -> Result<String> {
        let text: Option<String> = conn.query_row(
            "SELECT group_concat(text, char(10)) FROM attachment_text WHERE text != '' AND instr(?1, 'att:' || name) > 0",
            [body],
            |r| r.get(0),
        )?;
        Ok(text.unwrap_or_default())
    }

    /// Records the text found in an image and re-indexes the notes that show it.
    pub fn set_attachment_text(&self, name: &str, text: &str) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute("INSERT OR REPLACE INTO attachment_text(name, text) VALUES(?1, ?2)", params![name, text])?;
        if !text.is_empty() {
            let mut stmt = tx.prepare("SELECT n.id, n.body, n.rowid, n.title FROM notes n WHERE n.locked = 0 AND instr(n.body, ?1) > 0")?;
            let hits: Vec<(String, String, i64, String)> =
                stmt.query_map([format!("att:{name}")], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<rusqlite::Result<_>>()?;
            drop(stmt);
            for (id, body, rowid, title) in hits {
                // Keep the visible-text part of the existing index entry; swap only the image-text part.
                let current: Option<String> = tx.query_row("SELECT body FROM notes_fts WHERE rowid=?1", [rowid], |r| r.get(0)).optional()?;
                let base = current.as_deref().map(|c| c.split(OCR_SEP).next().unwrap_or("")).unwrap_or(&body);
                let ocr = Self::image_text(&tx, &body)?;
                let indexed = if ocr.is_empty() { base.to_string() } else { format!("{base}{OCR_SEP}{ocr}") };
                tx.execute("DELETE FROM notes_fts WHERE rowid=?1", [rowid])?;
                tx.execute("INSERT INTO notes_fts(rowid, title, body) VALUES(?1, ?2, ?3)", params![rowid, title, indexed])?;
                tx.execute("DELETE FROM meaning_done WHERE note_id=?1", [&id])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Text already recognised in an attachment; `None` if it has not been read yet.
    pub fn attachment_text(&self, name: &str) -> Result<Option<String>> {
        Ok(self.conn().query_row("SELECT text FROM attachment_text WHERE name=?1", [name], |r| r.get(0)).optional()?)
    }

    /// Small app-level values that must travel with the database (backups, sync of the file).
    pub fn kv_get(&self, key: &str) -> Result<Option<String>> {
        Ok(self.conn().query_row("SELECT value FROM kv WHERE key=?1", [key], |r| r.get(0)).optional()?)
    }
    pub fn kv_set(&self, key: &str, value: &str) -> Result<()> {
        self.conn().execute("INSERT OR REPLACE INTO kv(key, value) VALUES(?1, ?2)", params![key, value])?;
        Ok(())
    }

    pub fn kv_delete(&self, key: &str) -> Result<()> {
        self.conn().execute("DELETE FROM kv WHERE key=?1", [key])?;
        Ok(())
    }
    /// (key without the prefix, value) of every small value whose key starts with `prefix`.
    pub fn kv_prefixed(&self, prefix: &str) -> Result<Vec<(String, String)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT substr(key, length(?1) + 1), value FROM kv WHERE key LIKE ?2 ESCAPE '\\'")?;
        let rows = stmt.query_map(params![prefix, format!("{}%", like_escape(prefix))], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // Records are small pieces of state that sync between Macs (flashcard progress, PDF marks).
    // A removed record stays behind with no value, so the removal reaches the other Macs too.

    /// (key, value) of the live records of one kind whose key starts with `prefix`.
    pub fn records(&self, kind: &str, prefix: &str) -> Result<Vec<(String, String)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT key, value FROM records WHERE kind=?1 AND value IS NOT NULL AND key LIKE ?2 ESCAPE '\\' ORDER BY key")?;
        let rows = stmt.query_map(params![kind, format!("{}%", like_escape(prefix))], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn record_put(&self, kind: &str, key: &str, value: Option<&str>) -> Result<()> {
        // Never stamp a change older than what it replaces, even if this Mac's clock is behind.
        self.conn().execute(
            "INSERT INTO records(kind, key, value, updated_at) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(kind, key) DO UPDATE SET value=?3, updated_at=MAX(?4, updated_at + 1)",
            params![kind, key, value, now_ms()],
        )?;
        Ok(())
    }

    /// (kind, key, value, updated_at) of everything, removals included, for sync.
    pub(crate) fn records_all(&self) -> Result<Vec<(String, String, Option<String>, i64)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT kind, key, value, updated_at FROM records ORDER BY kind, key")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Takes another Mac's record if it is newer than ours. Returns whether anything changed.
    pub(crate) fn record_merge(&self, kind: &str, key: &str, value: Option<&str>, updated_at: i64) -> Result<bool> {
        let n = self.conn().execute(
            "INSERT INTO records(kind, key, value, updated_at) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(kind, key) DO UPDATE SET value=?3, updated_at=?4 WHERE ?4 > updated_at",
            params![kind, key, value, updated_at],
        )?;
        Ok(n > 0)
    }

    /// Whether an unlocked note, or an earlier version of one, still refers to this attachment.
    pub fn attachment_in_use(&self, name: &str) -> Result<bool> {
        let needle = format!("att:{name}");
        Ok(self
            .conn()
            .prepare(
                "SELECT 1 FROM notes WHERE locked = 0 AND instr(body, ?1) > 0
                 UNION ALL SELECT 1 FROM versions v JOIN notes n ON n.id = v.note_id WHERE n.locked = 0 AND instr(v.body, ?1) > 0 LIMIT 1",
            )?
            .exists([needle])?)
    }

    pub fn locked_ids(&self) -> Result<Vec<String>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT id FROM notes WHERE locked = 1")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn forget_attachment_text(&self, name: &str) -> Result<()> {
        self.conn().execute("DELETE FROM attachment_text WHERE name=?1", [name])?;
        Ok(())
    }

    /// Replaces the stored text of a locked note (used when its attachment names change).
    pub fn reseal(&self, id: &str, body: &str, password: &str) -> Result<()> {
        let enc = crypto::encrypt(body, password)?;
        self.conn().execute("UPDATE notes SET body=?2, updated_at=?3 WHERE id=?1 AND locked=1", params![id, enc, now_ms()])?;
        Ok(())
    }

    /// Image files in `dir` that have not been read yet.
    pub fn pending_ocr(&self, dir: &Path) -> Result<Vec<String>> {
        let Ok(entries) = std::fs::read_dir(dir) else { return Ok(Vec::new()) };
        let conn = self.conn();
        let mut known = conn.prepare("SELECT 1 FROM attachment_text WHERE name=?1")?;
        let mut out = Vec::new();
        for e in entries.flatten() {
            let Ok(name) = e.file_name().into_string() else { continue };
            let internal = name.starts_with('.') || name.ends_with(".enc") || name.ends_with(".deleted");
            if !internal && !known.exists([&name])? {
                out.push(name);
            }
        }
        Ok(out)
    }

    fn snapshot_if_due(tx: &Transaction, id: &str, old_body: &str, new_body: &str) -> Result<()> {
        if old_body == new_body || old_body.trim().is_empty() {
            return Ok(());
        }
        let now = now_ms();
        let last: Option<i64> = tx.query_row("SELECT MAX(created_at) FROM versions WHERE note_id=?1", [id], |r| r.get(0))?;
        if last.is_some_and(|t| now - t < VERSION_INTERVAL_MS) {
            return Ok(());
        }
        tx.execute("INSERT INTO versions(note_id, body, created_at) VALUES(?1, ?2, ?3)", params![id, old_body, now])?;
        tx.execute(
            "DELETE FROM versions WHERE note_id=?1 AND id NOT IN (SELECT id FROM versions WHERE note_id=?1 ORDER BY created_at DESC LIMIT ?2)",
            params![id, VERSION_LIMIT],
        )?;
        Ok(())
    }

    pub fn create(&self, body: &str, meta: &Meta) -> Result<Note> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();
        {
            let mut conn = self.conn();
            let tx = conn.transaction()?;
            tx.execute(
                "INSERT INTO notes(id, title, title_key, body, created_at, updated_at) VALUES(?1, 'Untitled', 'untitled', '', ?2, ?2)",
                params![id, now],
            )?;
            Self::write(&tx, &id, body, meta.fts_text(body), meta, false)?;
            tx.commit()?;
        }
        self.get(&id)
    }

    /// Saves new content. Locked notes need the password (verified against the stored
    /// ciphertext so a wrong password can never overwrite) and are re-encrypted.
    pub fn save(&self, id: &str, body: &str, meta: &Meta, password: Option<&str>) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let (locked, old): (bool, String) =
            tx.query_row("SELECT locked, body FROM notes WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        if locked {
            let pw = password.ok_or("note is locked")?;
            crypto::decrypt(&old, pw)?;
            let enc = crypto::encrypt(body, pw)?;
            Self::write(&tx, id, &enc, "", meta, true)?;
        } else {
            Self::snapshot_if_due(&tx, id, &old, body)?;
            Self::write(&tx, id, body, meta.fts_text(body), meta, false)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<Note> {
        let conn = self.conn();
        let sql = format!("SELECT {SUMMARY_COLS}, n.body FROM notes n WHERE n.id=?1");
        let note = conn
            .query_row(&sql, [id], |r| Ok((summary_from_row(r)?, r.get::<_, String>(11)?)))
            .optional()?
            .ok_or("note not found")?;
        let (summary, body) = note;
        let body = if summary.locked { String::new() } else { body };
        Ok(Note { summary, body })
    }

    pub fn summary(&self, id: &str) -> Result<Summary> {
        let conn = self.conn();
        let sql = format!("SELECT {SUMMARY_COLS} FROM notes n WHERE n.id=?1");
        conn.query_row(&sql, [id], summary_from_row).optional()?.ok_or_else(|| "note not found".into())
    }

    pub fn list(&self, f: &Filter) -> Result<Vec<Summary>> {
        let q = parse_query(f.query.as_deref().unwrap_or(""));
        let mut wheres: Vec<String> = Vec::new();
        let mut args: Vec<Value> = Vec::new();
        let mut tags = q.tags.clone();
        let mut flags: Vec<&str> = q.flags.clone();
        let notes_only = "n.archived = 0 AND n.trashed = 0";
        match f.view.as_str() {
            "notes" => wheres.push(notes_only.into()),
            "todo" => {
                wheres.push(notes_only.into());
                flags.push("n.has_todo = 1");
            }
            "untagged" => {
                wheres.push(notes_only.into());
                flags.push("NOT EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id)");
            }
            "archive" => wheres.push("n.archived = 1 AND n.trashed = 0".into()),
            "trash" => wheres.push("n.trashed = 1".into()),
            "locked" => wheres.push("n.locked = 1 AND n.trashed = 0".into()),
            "all" => wheres.push("n.trashed = 0".into()),
            "tag" => {
                wheres.push(notes_only.into());
                tags.push(f.tag.clone().unwrap_or_default().to_lowercase());
            }
            other => return Err(format!("unknown view: {other}").into()),
        }
        wheres.extend(flags.iter().map(|s| s.to_string()));
        for tag in &tags {
            wheres.push("EXISTS (SELECT 1 FROM note_tags t WHERE t.note_id = n.id AND (t.tag = ? OR t.tag LIKE ? ESCAPE '\\'))".into());
            args.push(Value::Text(tag.clone()));
            args.push(Value::Text(format!("{}/%", like_escape(tag))));
        }

        let searching = q.fts.is_some();
        let (select, from, order) = if searching {
            wheres.insert(0, "notes_fts MATCH ?".into());
            args.insert(0, Value::Text(q.fts.clone().unwrap()));
            (
                SUMMARY_COLS.replace(
                    "n.snippet",
                    // PDF pages are joined with a form feed, which would show as a box.
                    &format!("CASE WHEN length(notes_fts.body) > {SNIPPET_LIMIT} THEN char(3) ELSE COALESCE(NULLIF(replace(snippet(notes_fts, 1, char(1), char(2), '…', 14), char(12), ' '), ''), n.snippet) END"),
                ),
                "notes_fts JOIN notes n ON n.rowid = notes_fts.rowid",
                "n.pinned DESC, bm25(notes_fts, 10.0, 1.0)",
            )
        } else {
            (SUMMARY_COLS.to_string(), "notes n", "n.pinned DESC, n.updated_at DESC")
        };
        let sql = format!("SELECT {select} FROM {from} WHERE {} ORDER BY {order} LIMIT {}", wheres.join(" AND "), f.limit.unwrap_or(2000).clamp(1, 5000));
        let conn = self.conn();
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params_from_iter(args), summary_from_row)?;
        let mut found = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        for note in found.iter_mut().filter(|n| n.snippet == LONG_NOTE) {
            let (own, text): (String, String) = conn.query_row(
                "SELECT n.snippet, f.body FROM notes n JOIN notes_fts f ON f.rowid = n.rowid WHERE n.id = ?1",
                [&note.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            note.snippet = q.term.as_deref().and_then(|t| excerpt(&text, t)).unwrap_or(own);
        }
        Ok(found)
    }

    pub fn counts(&self) -> Result<Counts> {
        let conn = self.conn();
        Ok(conn.query_row(
            "SELECT
               COALESCE(SUM(archived=0 AND trashed=0),0),
               COALESCE(SUM(archived=0 AND trashed=0 AND has_todo=1),0),
               COALESCE(SUM(archived=0 AND trashed=0 AND NOT EXISTS(SELECT 1 FROM note_tags t WHERE t.note_id=notes.id)),0),
               COALESCE(SUM(archived=1 AND trashed=0),0),
               COALESCE(SUM(trashed=1),0),
               COALESCE(SUM(locked=1 AND trashed=0),0)
             FROM notes",
            [],
            |r| {
                Ok(Counts { notes: r.get(0)?, todo: r.get(1)?, untagged: r.get(2)?, archive: r.get(3)?, trash: r.get(4)?, locked: r.get(5)? })
            },
        )?)
    }

    /// (tag, note) pairs for notes in the main list; the frontend folds them into the nested tree.
    pub fn tag_pairs(&self) -> Result<Vec<TagPair>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT t.tag, t.note_id FROM note_tags t JOIN notes n ON n.id = t.note_id WHERE n.archived = 0 AND n.trashed = 0",
        )?;
        let rows = stmt.query_map([], |r| Ok(TagPair { tag: r.get(0)?, note_id: r.get(1)? }))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn set_flag(&self, id: &str, flag: &str, value: bool) -> Result<()> {
        let sql = match flag {
            "pinned" => "UPDATE notes SET pinned=?2 WHERE id=?1",
            "archived" => "UPDATE notes SET archived=?2 WHERE id=?1",
            "trashed" => "UPDATE notes SET trashed=?2, trashed_at=CASE WHEN ?2 THEN ?3 ELSE NULL END WHERE id=?1",
            other => return Err(format!("unknown flag: {other}").into()),
        };
        let conn = self.conn();
        if flag == "trashed" {
            conn.execute(sql, params![id, value, now_ms()])?;
        } else {
            conn.execute(&sql.replace(", trashed_at", ""), params![id, value])?;
        }
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        Self::purge(&self.conn(), "id = ?1", [id])
    }

    pub fn empty_trash(&self) -> Result<()> {
        Self::purge(&self.conn(), "trashed = 1", [])
    }

    #[cfg(test)]
    pub fn lock(&self, id: &str, password: &str) -> Result<()> {
        self.lock_as(id, password, None)
    }

    /// Locks a note, storing `body` instead of the current text when given.
    pub fn lock_as(&self, id: &str, password: &str, body: Option<&str>) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let (locked, current, title): (bool, String, String) =
            tx.query_row("SELECT locked, body, title FROM notes WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        if locked {
            return Err("note is already locked".into());
        }
        let enc = crypto::encrypt(body.unwrap_or(&current), password)?;
        let meta = Meta { title, ..Meta::default() };
        Self::write(&tx, id, &enc, "", &meta, true)?;
        tx.execute("DELETE FROM versions WHERE note_id=?1", [id])?;
        tx.commit()?;
        Ok(())
    }

    pub fn unlock(&self, id: &str, password: &str) -> Result<String> {
        let conn = self.conn();
        let (locked, body): (bool, String) = conn.query_row("SELECT locked, body FROM notes WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        if !locked {
            return Err("note is not locked".into());
        }
        Ok(crypto::decrypt(&body, password)?)
    }

    /// Permanently removes the lock; `meta` is the frontend's parse of the decrypted text.
    #[cfg(test)]
    pub fn remove_lock(&self, id: &str, password: &str, meta: &Meta) -> Result<()> {
        let plain = self.unlock(id, password)?;
        self.remove_lock_as(id, &plain, meta)
    }

    /// Stores `plain` as the note's now unencrypted text. The caller has checked the password.
    pub fn remove_lock_as(&self, id: &str, plain: &str, meta: &Meta) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        Self::write(&tx, id, plain, meta.fts_text(plain), meta, false)?;
        tx.commit()?;
        Ok(())
    }

    pub fn backlinks(&self, id: &str, title: &str) -> Result<Vec<Summary>> {
        let conn = self.conn();
        let sql = format!(
            "SELECT {SUMMARY_COLS} FROM notes n WHERE n.trashed = 0 AND n.id != ?1
             AND EXISTS (SELECT 1 FROM note_links l WHERE l.note_id = n.id AND l.target = ?2) ORDER BY n.updated_at DESC"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![id, title.trim().to_lowercase()], summary_from_row)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn find_by_title(&self, title: &str) -> Result<Option<String>> {
        let conn = self.conn();
        Ok(conn
            .query_row(
                "SELECT id FROM notes WHERE title_key = ?1 AND trashed = 0 ORDER BY updated_at DESC LIMIT 1",
                [title.trim().to_lowercase()],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn suggest_titles(&self, prefix: &str, limit: i64) -> Result<Vec<String>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT title FROM notes WHERE trashed = 0 AND title_key LIKE ?1 ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?2",
        )?;
        let pat = format!("%{}%", like_escape(&prefix.to_lowercase()));
        let rows = stmt.query_map(params![pat, limit], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn versions(&self, id: &str) -> Result<Vec<Version>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT id, created_at, length(body) FROM versions WHERE note_id=?1 ORDER BY created_at DESC")?;
        let rows = stmt.query_map([id], |r| Ok(Version { id: r.get(0)?, created_at: r.get(1)?, size: r.get(2)? }))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn version_body(&self, version_id: i64) -> Result<String> {
        Ok(self.conn().query_row("SELECT body FROM versions WHERE id=?1", [version_id], |r| r.get(0))?)
    }

    /// (id, body) of unlocked, non-trashed notes carrying `tag` or a sub-tag; used by tag rename/delete.
    pub fn bodies_for_tag(&self, tag: &str) -> Result<Vec<(String, String)>> {
        let conn = self.conn();
        let tag = tag.to_lowercase();
        let mut stmt = conn.prepare(
            "SELECT n.id, n.body FROM notes n WHERE n.trashed = 0 AND n.locked = 0 AND EXISTS
             (SELECT 1 FROM note_tags t WHERE t.note_id = n.id AND (t.tag = ?1 OR t.tag LIKE ?2 ESCAPE '\\'))",
        )?;
        let rows = stmt.query_map(params![tag, format!("{}/%", like_escape(&tag))], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// (title, body) of every unlocked, non-trashed note, for "export all".
    pub fn all_bodies(&self) -> Result<Vec<(String, String)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT title, body FROM notes WHERE trashed = 0 AND locked = 0 ORDER BY created_at")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// Remembers that note `id` has its password in the keychain (the password itself never enters the database).
    pub fn bio_mark(&self, id: &str) -> Result<()> {
        self.conn().execute("INSERT OR REPLACE INTO kv(key, value) VALUES(?1, '1')", [format!("bio:{id}")])?;
        Ok(())
    }

    pub fn bio_has(&self, id: &str) -> Result<bool> {
        Ok(self.conn().prepare("SELECT 1 FROM kv WHERE key=?1")?.exists([format!("bio:{id}")])?)
    }

    /// Forgets remembered passwords of notes that are no longer locked or no longer exist; returns their ids
    /// so the keychain entries can be deleted too.
    pub fn bio_prune(&self) -> Result<Vec<String>> {
        let conn = self.conn();
        let ids: Vec<String> = conn
            .prepare("SELECT substr(key, 5) FROM kv WHERE key LIKE 'bio:%' AND substr(key, 5) NOT IN (SELECT id FROM notes WHERE locked = 1)")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        conn.execute("DELETE FROM kv WHERE key LIKE 'bio:%' AND substr(key, 5) NOT IN (SELECT id FROM notes WHERE locked = 1)", [])?;
        Ok(ids)
    }

    // Search by meaning (see meaning.rs). Its vectors are derived from the word-search index.

    pub fn meaning_enabled(&self) -> Result<bool> {
        Ok(self.kv_get("meaning:off")?.is_none())
    }

    /// Turning it off also throws the vectors away.
    pub fn meaning_set_enabled(&self, on: bool) -> Result<()> {
        if on {
            return self.kv_delete("meaning:off");
        }
        self.kv_set("meaning:off", "1")?;
        self.conn().execute_batch("DELETE FROM meaning; DELETE FROM meaning_done;")?;
        Ok(())
    }

    /// Notes whose text has not been read since it last changed.
    pub fn meaning_pending(&self) -> Result<Vec<String>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id FROM notes WHERE locked = 0 AND trashed = 0 AND id NOT IN (SELECT note_id FROM meaning_done) ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    fn indexed_text(conn: &Connection, id: &str) -> Result<Option<(String, String)>> {
        Ok(conn
            .query_row(
                "SELECT f.title, f.body FROM notes n JOIN notes_fts f ON f.rowid = n.rowid WHERE n.id = ?1 AND n.locked = 0 AND n.trashed = 0",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
    }

    /// (title, searchable text) of a note that may be read: not locked, not trashed.
    pub fn meaning_source(&self, id: &str) -> Result<Option<(String, String)>> {
        Self::indexed_text(&self.conn(), id)
    }

    /// (passage hash, vector) as stored for a note.
    pub fn meaning_rows(&self, id: &str) -> Result<Vec<(i64, Vec<u8>)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT hash, vector FROM meaning WHERE note_id=?1 ORDER BY seq")?;
        let rows = stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Stores a note's vectors. If the note changed while they were made they are kept for reuse and the
    /// note still waits to be read; if it was locked or trashed meanwhile, nothing is stored.
    pub fn meaning_save(&self, id: &str, source: &(String, String), rows: &[(i64, Vec<u8>)]) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let on: bool = !tx.prepare("SELECT 1 FROM kv WHERE key='meaning:off'")?.exists([])?;
        let Some(current) = Self::indexed_text(&tx, id)? else { return Ok(()) };
        if !on {
            return Ok(());
        }
        tx.execute("DELETE FROM meaning WHERE note_id=?1", [id])?;
        for (seq, (hash, vector)) in rows.iter().enumerate() {
            tx.execute("INSERT INTO meaning(note_id, seq, hash, vector) VALUES(?1, ?2, ?3, ?4)", params![id, seq as i64, hash, vector])?;
        }
        if current == *source {
            tx.execute("INSERT OR REPLACE INTO meaning_done(note_id) VALUES(?1)", [id])?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Calls `each` with (note id, passage number, vector) for everything read so far.
    pub fn meaning_each(&self, mut each: impl FnMut(&str, usize, &[u8])) -> Result<()> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT note_id, seq, vector FROM meaning")?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let (id, seq): (String, i64) = (r.get(0)?, r.get(1)?);
            each(&id, seq as usize, r.get_ref(2)?.as_blob().map_err(|e| e.to_string())?);
        }
        Ok(())
    }

    pub fn backup(&self, dest: &Path) -> Result<()> {
        if dest.exists() {
            std::fs::remove_file(dest).map_err(|e| e.to_string())?;
        }
        self.conn().execute("VACUUM INTO ?1", [dest.to_string_lossy().as_ref()])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(title: &str, tags: &[&str], links: &[&str]) -> Meta {
        Meta {
            title: title.into(),
            snippet: format!("snippet of {title}"),
            tags: tags.iter().map(|s| s.to_string()).collect(),
            links: links.iter().map(|s| s.to_string()).collect(),
            ..Meta::default()
        }
    }

    fn filter(view: &str, tag: Option<&str>, query: Option<&str>) -> Filter {
        Filter { view: view.into(), tag: tag.map(String::from), query: query.map(String::from), limit: None }
    }

    #[test]
    fn fts5_is_available() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE VIRTUAL TABLE t USING fts5(x)").unwrap();
    }

    #[test]
    fn create_search_tags_and_flags() {
        let s = Store::open_memory().unwrap();
        let a = s.create("Apple pie\n#food/dessert", &meta("Apple pie", &["food/dessert"], &[])).unwrap();
        let b = s.create("Banana\n#food/fruit [[Apple pie]]", &meta("Banana", &["food/fruit"], &["Apple pie"])).unwrap();
        s.create("Plain", &meta("Plain", &[], &[])).unwrap();

        assert_eq!(s.list(&filter("notes", None, None)).unwrap().len(), 3);
        assert_eq!(s.list(&filter("tag", Some("food"), None)).unwrap().len(), 2, "parent tag includes sub-tags");
        assert_eq!(s.list(&filter("tag", Some("food/fruit"), None)).unwrap().len(), 1);
        assert_eq!(s.list(&filter("untagged", None, None)).unwrap().len(), 1);

        assert_eq!(s.list(&filter("notes", None, Some("appl"))).unwrap().len(), 2, "prefix search hits body mention too");
        let hits = s.list(&filter("notes", None, Some("@title appl"))).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, a.summary.id);
        assert_eq!(s.list(&filter("notes", None, Some("@title banana"))).unwrap().len(), 1);
        assert_eq!(s.list(&filter("notes", None, Some("plain -apple"))).unwrap().len(), 1);
        assert_eq!(s.list(&filter("notes", None, Some("banana -pie"))).unwrap().len(), 0);
        assert_eq!(s.list(&filter("notes", None, Some("#food/fruit"))).unwrap().len(), 1);

        let back = s.backlinks(&a.summary.id, "Apple pie").unwrap();
        assert_eq!(back.len(), 1);
        assert_eq!(back[0].id, b.summary.id);
        assert_eq!(s.find_by_title("apple PIE").unwrap(), Some(a.summary.id.clone()));

        s.set_flag(&a.summary.id, "trashed", true).unwrap();
        assert_eq!(s.list(&filter("notes", None, None)).unwrap().len(), 2);
        assert_eq!(s.list(&filter("trash", None, None)).unwrap().len(), 1);
        assert!(s.list(&filter("notes", None, Some("@title apple"))).unwrap().is_empty());
        s.empty_trash().unwrap();
        assert_eq!(s.counts().unwrap().trash, 0);
        assert!(s.get(&a.summary.id).is_err());
    }

    #[test]
    fn list_respects_limit() {
        let s = Store::open_memory().unwrap();
        for i in 0..5 {
            s.create(&format!("n{i}"), &meta(&format!("n{i}"), &[], &[])).unwrap();
        }
        let mut f = filter("notes", None, None);
        f.limit = Some(3);
        assert_eq!(s.list(&f).unwrap().len(), 3);
        f.limit = Some(0);
        assert_eq!(s.list(&f).unwrap().len(), 1, "limit is clamped to at least 1");
        assert_eq!(s.list(&filter("notes", None, None)).unwrap().len(), 5);
    }

    #[test]
    fn small_values_and_attachment_text_round_trip() {
        let s = Store::open_memory().unwrap();
        assert_eq!(s.kv_get("templates").unwrap(), None);
        s.kv_set("templates", "[1]").unwrap();
        s.kv_set("templates", "[1,2]").unwrap();
        assert_eq!(s.kv_get("templates").unwrap().as_deref(), Some("[1,2]"));
        assert_eq!(s.attachment_text("a.png").unwrap(), None, "not read yet");
        s.set_attachment_text("a.png", "").unwrap();
        assert_eq!(s.attachment_text("a.png").unwrap().as_deref(), Some(""), "read, no words");
        s.set_attachment_text("a.png", "hello").unwrap();
        assert_eq!(s.attachment_text("a.png").unwrap().as_deref(), Some("hello"));
    }

    #[test]
    fn pdf_text_is_searchable_without_pictures_in_the_note() {
        let s = Store::open_memory().unwrap();
        let mut m = meta("Lecture", &[], &[]);
        m.plain = "Lecture\n".into();
        assert!(!m.has_images);
        s.create("Lecture\n![L](att:x.pdf#pages=2&view=side)", &m).unwrap();
        // Pages are stored joined by form feeds, as the background reader writes them.
        s.set_attachment_text("x.pdf", "first page\x0cquokka theorem").unwrap();
        let hits = s.list(&filter("notes", None, Some("quokka"))).unwrap();
        assert_eq!(hits.len(), 1);
        assert!(!hits[0].snippet.contains('\x0c'), "no page break glyph in the list");
    }

    #[test]
    fn a_very_long_note_is_searched_quickly_and_still_shows_the_match() {
        let s = Store::open_memory().unwrap();
        s.create("Book\n![](att:b.pdf)", &meta("Book", &[], &[])).unwrap();
        let pages = format!("{}\u{c}the Quokka theorem{}", "on one occasion nonquokka ".repeat(40_000), " and so on".repeat(40_000));
        s.set_attachment_text("b.pdf", &pages).unwrap();
        let started = std::time::Instant::now();
        let hit = |q| s.list(&filter("notes", None, Some(q))).unwrap().remove(0).snippet;
        assert!(hit("o").contains("\u{1}"), "a single letter matches a hundred thousand times");
        let found = hit("quokka");
        assert!(found.contains("\u{1}Quokka\u{2} theorem") && !found.contains('\u{c}'), "{found:?}");
        assert!(started.elapsed().as_secs() < 5, "took {:?}", started.elapsed());
    }

    #[test]
    fn image_text_is_searchable_and_follows_the_note() {
        let s = Store::open_memory().unwrap();
        let mut m = meta("Pic", &[], &[]);
        m.has_images = true;
        m.plain = "Pic\nsee this\n".into();
        let n = s.create("Pic\nsee this ![](att:abc123.png)", &m).unwrap();
        let id = n.summary.id;
        assert!(s.list(&filter("notes", None, Some("pineapple"))).unwrap().is_empty());

        // Text arrives after the note was saved: the note becomes findable, normal words still work.
        s.set_attachment_text("abc123.png", "Pineapple receipt\nTotal 12").unwrap();
        assert_eq!(s.list(&filter("notes", None, Some("pineapple"))).unwrap().len(), 1);
        assert_eq!(s.list(&filter("notes", None, Some("see"))).unwrap().len(), 1);
        assert_eq!(s.list(&filter("notes", None, Some("deadbeef"))).unwrap().len(), 0);

        // Re-saving the note keeps the image text in its index entry.
        let mut m2 = m.clone();
        m2.plain = "Pic\nsee that\n".into();
        s.save(&id, "Pic\nsee that ![](att:abc123.png)", &m2, None).unwrap();
        assert_eq!(s.list(&filter("notes", None, Some("pineapple"))).unwrap().len(), 1);
        assert_eq!(s.list(&filter("notes", None, Some("that"))).unwrap().len(), 1);

        // Removing the image from the note drops its words from the index.
        let mut plain = meta("Pic", &[], &[]);
        plain.plain = "Pic\nsee that\n".into();
        s.save(&id, "Pic\nsee that", &plain, None).unwrap();
        assert!(s.list(&filter("notes", None, Some("pineapple"))).unwrap().is_empty());

        // Empty recognition results are remembered, so the image is not retried.
        let dir = std::env::temp_dir().join(format!("cub-ocr-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("abc123.png"), b"x").unwrap();
        std::fs::write(dir.join("new.png"), b"x").unwrap();
        assert_eq!(s.pending_ocr(&dir).unwrap(), vec!["new.png".to_string()]);
        s.set_attachment_text("new.png", "").unwrap();
        assert!(s.pending_ocr(&dir).unwrap().is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn remembered_passwords_are_pruned_when_no_longer_locked() {
        let s = Store::open_memory().unwrap();
        let a = s.create("A secret", &meta("A secret", &[], &[])).unwrap().summary.id;
        let b = s.create("B secret", &meta("B secret", &[], &[])).unwrap().summary.id;
        for id in [&a, &b] {
            s.lock(id, "pw").unwrap();
            s.bio_mark(id).unwrap();
        }
        assert!(s.bio_has(&a).unwrap() && s.bio_prune().unwrap().is_empty());
        s.remove_lock(&a, "pw", &meta("A secret", &[], &[])).unwrap(); // lock removed
        s.delete(&b).unwrap(); // note gone
        let mut gone = s.bio_prune().unwrap();
        gone.sort();
        let mut want = vec![a.clone(), b.clone()];
        want.sort();
        assert_eq!(gone, want);
        assert!(!s.bio_has(&a).unwrap() && !s.bio_has(&b).unwrap());
    }

    #[test]
    fn search_indexes_visible_text_not_urls() {
        let s = Store::open_memory().unwrap();
        let mut m = meta("Pic", &[], &[]);
        m.plain = "Pic\nsee this\n".into();
        s.create("Pic\nsee this ![](att:deadbeef.png)", &m).unwrap();
        assert_eq!(s.list(&filter("notes", None, Some("deadbeef"))).unwrap().len(), 0);
        let hit = s.list(&filter("notes", None, Some("see"))).unwrap();
        assert_eq!(hit.len(), 1);
        assert!(!hit[0].snippet.contains("att:"));
    }

    #[test]
    fn lock_unlock_and_wrong_password() {
        let s = Store::open_memory().unwrap();
        let n = s.create("Secret plans #x", &meta("Secret plans", &["x"], &[])).unwrap();
        let id = n.summary.id;
        s.lock(&id, "pw").unwrap();

        let locked = s.get(&id).unwrap();
        assert!(locked.summary.locked && locked.body.is_empty() && locked.summary.tags.is_empty());
        assert!(s.list(&filter("notes", None, Some("plans"))).unwrap().len() == 1, "title stays searchable");
        assert!(s.list(&filter("notes", None, Some("secret"))).unwrap().len() == 1);
        assert_eq!(s.unlock(&id, "bad").unwrap_err().0, "Wrong password");
        assert!(s.save(&id, "overwrite", &meta("x", &[], &[]), Some("bad")).is_err());
        assert!(s.save(&id, "hacked", &meta("x", &[], &[]), None).is_err());

        s.save(&id, "Secret plans v2", &meta("Secret plans", &[], &[]), Some("pw")).unwrap();
        assert_eq!(s.unlock(&id, "pw").unwrap(), "Secret plans v2");
        s.remove_lock(&id, "pw", &meta("Secret plans", &["y"], &[])).unwrap();
        let open = s.get(&id).unwrap();
        assert_eq!(open.body, "Secret plans v2");
        assert_eq!(open.summary.tags, vec!["y"]);
    }

    #[test]
    fn versions_snapshot_old_body() {
        let s = Store::open_memory().unwrap();
        let n = s.create("one", &meta("one", &[], &[])).unwrap();
        let id = n.summary.id;
        s.save(&id, "two", &meta("two", &[], &[]), None).unwrap();
        s.save(&id, "three", &meta("three", &[], &[]), None).unwrap();
        let v = s.versions(&id).unwrap();
        assert_eq!(v.len(), 1, "throttled to one snapshot per interval");
        assert_eq!(s.version_body(v[0].id).unwrap(), "one");
    }

    #[test]
    fn query_parser() {
        assert_eq!(parse_query("").fts, None);
        assert_eq!(parse_query("foo \"bar baz\"").fts.as_deref(), Some("\"foo\"* \"bar baz\""));
        assert_eq!(parse_query("a -b").fts.as_deref(), Some("(\"a\"*) NOT (\"b\"*)"));
        assert_eq!(parse_query("--- !!!").fts, None);
        assert_eq!(parse_query("@todo #Tag").tags, vec!["tag"]);
    }
}
