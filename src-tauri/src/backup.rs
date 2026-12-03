//! Automatic rolling backups: one consistent copy of the database per day, newest few kept.

use crate::store::{Result, Store};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const KEEP: usize = 7;
/// How often the background thread re-checks whether today's backup exists (the app can stay open for days).
pub const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// (year, month, day) in UTC for a Unix timestamp in seconds (Hinnant's civil-from-days).
fn ymd(secs: u64) -> (i64, u32, u32) {
    let z = (secs / 86_400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn file_name(secs: u64) -> String {
    let (y, m, d) = ymd(secs);
    format!("cub-{y:04}-{m:02}-{d:02}.db")
}

/// Where a manual backup puts the attached files: `notes.db` gets `notes-attachments/` beside it.
pub fn attachments_folder_for(db: &Path) -> PathBuf {
    let stem = db.file_stem().and_then(|s| s.to_str()).unwrap_or("cub-backup");
    db.with_file_name(format!("{stem}-attachments"))
}

/// Copies every attached file. Encrypted ones stay encrypted. The daily backups do not need this:
/// they sit beside the attachments folder, which the app never empties except when a note is locked.
pub fn copy_attachments(from: &Path, to: &Path) -> Result<()> {
    let Ok(entries) = std::fs::read_dir(from) else { return Ok(()) };
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name.ends_with(".deleted") || !e.path().is_file() {
            continue;
        }
        std::fs::copy(e.path(), to.join(name)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Writes today's backup into `dir` if it is missing and deletes all but the newest `KEEP`.
pub fn rotate(store: &Store, dir: &Path) -> Result<()> {
    rotate_at(store, dir, SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
}

fn rotate_at(store: &Store, dir: &Path, now_secs: u64) -> Result<()> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let today = dir.join(file_name(now_secs));
    if !today.exists() {
        // Write beside the final name, then rename, so a crash never leaves a half-written "backup".
        let tmp = dir.join("in-progress.tmp");
        store.backup(&tmp)?;
        std::fs::rename(&tmp, &today).map_err(|e| e.to_string())?;
    }
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with("cub-") && n.ends_with(".db"))
        .collect();
    names.sort();
    while names.len() > KEEP {
        let _ = std::fs::remove_file(dir.join(names.remove(0)));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_dates() {
        assert_eq!(ymd(0), (1970, 1, 1));
        assert_eq!(ymd(951_782_400), (2000, 2, 29));
        assert_eq!(ymd(1_764_547_200), (2025, 12, 1));
        assert_eq!(file_name(1_764_547_200), "cub-2025-12-01.db");
    }

    #[test]
    fn manual_backup_takes_the_attachments() {
        let root = std::env::temp_dir().join(format!("cub-backup-files-{}", uuid::Uuid::new_v4()));
        let (from, db) = (root.join("attachments"), root.join("out/notes.db"));
        std::fs::create_dir_all(&from).unwrap();
        std::fs::create_dir_all(db.parent().unwrap()).unwrap();
        std::fs::write(from.join("a.png"), b"a").unwrap();
        std::fs::write(from.join("gone.png.deleted"), b"").unwrap();
        let to = attachments_folder_for(&db);
        assert_eq!(to, root.join("out/notes-attachments"));
        copy_attachments(&from, &to).unwrap();
        assert!(to.join("a.png").is_file() && !to.join("gone.png.deleted").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn one_per_day_and_keeps_seven() {
        let dir = std::env::temp_dir().join(format!("cub-backup-test-{}", uuid::Uuid::new_v4()));
        let store = Store::open_memory().unwrap();
        for day in 0..10u64 {
            rotate_at(&store, &dir, 1_764_547_200 + day * 86_400).unwrap();
            rotate_at(&store, &dir, 1_764_547_200 + day * 86_400 + 5).unwrap(); // same day: no second file
        }
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names.len(), 7);
        assert_eq!(names[0], "cub-2025-12-04.db");
        assert_eq!(names[6], "cub-2025-12-10.db");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
