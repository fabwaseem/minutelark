// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! SQLite storage: one connection behind a mutex, WAL, versioned migrations.
pub mod account;
pub mod edits;
pub mod library;
pub mod organise;
pub mod store;

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;

use crate::error::{AppError, Result};

const MIGRATIONS: &[&str] = &[include_str!("schema.sql"), include_str!("v2.sql")];

pub struct Db {
    conn: Mutex<Connection>,
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Ids become file names, so only our own format is accepted.
pub fn check_id(id: &str) -> Result<()> {
    if id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(AppError::invalid("That item reference is not valid."))
    }
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        // An upgrade that goes wrong must never cost anyone their notes.
        if version > 0 && (version as usize) < MIGRATIONS.len() {
            let copy = path.with_file_name(format!("library-before-v{}.db", MIGRATIONS.len()));
            if !copy.exists() {
                conn.execute("VACUUM INTO ?1", [copy.to_string_lossy()])?;
            }
        }
        Self::setup(conn)
    }

    #[cfg(test)]
    pub fn memory() -> Self {
        Self::setup(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn setup(mut conn: Connection) -> Result<Self> {
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;",
        )?;
        let version: usize = conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? as usize;
        if version > MIGRATIONS.len() {
            return Err(AppError::new(
                "newer_data",
                "This library was made by a newer version of Minutelark.",
                "Install the latest version to open it.",
            ));
        }
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(version) {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", (i + 1) as i64)?;
            tx.commit()?;
        }
        let db = Self {
            conn: Mutex::new(conn),
        };
        store::seed_templates(&db)?;
        Ok(db)
    }

    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Runs `f` in a transaction that rolls back on error.
    pub fn tx<T>(&self, f: impl FnOnce(&rusqlite::Transaction) -> Result<T>) -> Result<T> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    /// A complete, consistent copy of the database in one file.
    pub fn copy_to(&self, path: &Path) -> Result<()> {
        self.lock()
            .execute("VACUUM INTO ?1", [path.to_string_lossy()])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_library_from_the_first_version_is_copied_then_upgraded() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("library.db");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(MIGRATIONS[0]).unwrap();
        old.pragma_update(None, "user_version", 1).unwrap();
        old.execute("INSERT INTO meetings (id, title, started_at, updated_at, source, phase) VALUES ('0123456789abcdef0123456789abcdef', 'Old call', 5, 5, 'recorded', 'ready')", []).unwrap();
        old.execute("INSERT INTO points (id, meeting_id, section, kind, text, line_ids, position) VALUES ('p', '0123456789abcdef0123456789abcdef', 'Action items', 'action', 'Send the plan', '[]', 0)", []).unwrap();
        drop(old);
        for _ in 0..2 {
            let m = Db::open(&path).unwrap().full("0123456789abcdef0123456789abcdef").unwrap();
            assert_eq!((m.meeting.title.as_str(), m.points[0].text.as_str(), m.points[0].due.clone()), ("Old call", "Send the plan", None));
        }
        let copy = Connection::open(d.path().join("library-before-v2.db")).unwrap();
        assert_eq!(copy.query_row("SELECT title FROM meetings", [], |r| r.get::<_, String>(0)).unwrap(), "Old call");
    }
}
