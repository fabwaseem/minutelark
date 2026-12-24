// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Folders, people, tags and search.
use rusqlite::{OptionalExtension, params};
use serde::Serialize;

use super::library::{Point, point};
use super::{Db, new_id, now_ms};
use crate::error::{AppError, Result};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Named {
    pub id: String,
    pub name: String,
    pub count: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shelf {
    pub folders: Vec<Named>,
    pub people: Vec<Named>,
    pub tags: Vec<Named>,
    pub total: i64,
    pub trashed: i64,
    pub open_actions: i64,
}

/// An action item, with the meeting it came from.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub point: Point,
    pub meeting_id: String,
    pub title: String,
    pub started_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub kind: String,
    pub reference: String,
    /// Text with matches wrapped in \u{1} and \u{2}.
    pub snippet: String,
    pub at_ms: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HitGroup {
    pub meeting_id: String,
    pub title: String,
    pub started_at: i64,
    pub hits: Vec<Hit>,
}

fn clean_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(AppError::invalid("A name needs between 1 and 80 characters."));
    }
    Ok(name)
}

/// Turns what the user typed into a safe full-text query. Quoted parts stay
/// together, and the last word also matches as a prefix.
pub fn fts_query(input: &str) -> Option<String> {
    let mut parts = Vec::new();
    for (i, seg) in input.split('"').enumerate() {
        let words: Vec<String> = seg
            .split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '’')
            .filter(|w| w.chars().any(char::is_alphanumeric))
            .map(str::to_owned)
            .collect();
        if words.is_empty() {
            continue;
        }
        if i % 2 == 1 {
            parts.push(format!("\"{}\"", words.join(" ")));
        } else {
            parts.extend(words.into_iter().map(|w| format!("\"{w}\"*")));
        }
    }
    (!parts.is_empty()).then(|| parts.join(" "))
}

impl Db {
    pub fn shelf(&self) -> Result<Shelf> {
        let c = self.lock();
        let list = |sql: &str| -> Result<Vec<Named>> {
            let mut st = c.prepare_cached(sql)?;
            let v = st
                .query_map([], |r| Ok(Named { id: r.get(0)?, name: r.get(1)?, count: r.get(2)? }))?
                .collect::<Result<_, _>>()?;
            Ok(v)
        };
        Ok(Shelf {
            folders: list(
                "SELECT f.id, f.name, (SELECT count(*) FROM meetings m WHERE m.folder_id = f.id AND m.trashed_at IS NULL)
                 FROM folders f ORDER BY f.name",
            )?,
            people: list(
                "SELECT p.id, p.name, count(*) FROM people p JOIN meeting_people x ON x.person_id = p.id
                 JOIN meetings m ON m.id = x.meeting_id AND m.trashed_at IS NULL GROUP BY p.id ORDER BY p.name",
            )?,
            tags: list(
                "SELECT t.id, t.name, count(*) FROM tags t JOIN meeting_tags x ON x.tag_id = t.id
                 JOIN meetings m ON m.id = x.meeting_id AND m.trashed_at IS NULL GROUP BY t.id ORDER BY t.name",
            )?,
            total: c.query_row("SELECT count(*) FROM meetings WHERE trashed_at IS NULL", [], |r| r.get(0))?,
            trashed: c.query_row("SELECT count(*) FROM meetings WHERE trashed_at IS NOT NULL", [], |r| r.get(0))?,
            open_actions: c.query_row(
                "SELECT count(*) FROM points p JOIN meetings m ON m.id = p.meeting_id
                 WHERE p.kind = 'action' AND p.done = 0 AND m.trashed_at IS NULL AND m.source <> 'sample'",
                [],
                |r| r.get(0),
            )?,
        })
    }

    /// Action items from every meeting, newest meeting first. Finished ones stay
    /// for a week after their meeting last changed, so a slip can be undone.
    pub fn actions(&self) -> Result<Vec<Action>> {
        let c = self.lock();
        let mut st = c.prepare_cached(
            "SELECT p.id, p.section, p.kind, p.text, p.owner, p.done, p.line_ids, p.due, m.id, m.title, m.started_at
             FROM points p JOIN meetings m ON m.id = p.meeting_id
             WHERE p.kind = 'action' AND m.trashed_at IS NULL AND m.source <> 'sample'
               AND (p.done = 0 OR m.updated_at > ?1)
             ORDER BY m.started_at DESC, p.position LIMIT 2000",
        )?;
        let v = st
            .query_map([now_ms() - 7 * 86_400_000], |r| {
                Ok(Action { point: point(r)?, meeting_id: r.get(8)?, title: r.get(9)?, started_at: r.get(10)? })
            })?
            .collect::<Result<_, _>>()?;
        Ok(v)
    }

    pub fn save_folder(&self, id: Option<&str>, name: &str) -> Result<String> {
        let name = clean_name(name)?;
        let c = self.lock();
        let taken: Option<String> = c
            .query_row("SELECT id FROM folders WHERE name = ?1", [name], |r| r.get(0))
            .optional()?;
        if taken.as_deref().is_some_and(|t| Some(t) != id) {
            return Err(AppError::invalid("There is already a folder with that name."));
        }
        match id {
            Some(id) => {
                c.execute("UPDATE folders SET name = ?2 WHERE id = ?1", params![id, name])?;
                Ok(id.to_owned())
            }
            None => {
                let id = new_id();
                c.execute("INSERT INTO folders(id, name, created_at) VALUES (?1, ?2, ?3)", params![id, name, now_ms()])?;
                Ok(id)
            }
        }
    }

    /// Meetings inside are kept and become unfiled.
    pub fn delete_folder(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM folders WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn set_people(&self, meeting_id: &str, names: &[String]) -> Result<()> {
        self.set_labels(meeting_id, names, "people", "person_id")
    }

    pub fn set_tags(&self, meeting_id: &str, names: &[String]) -> Result<()> {
        self.set_labels(meeting_id, names, "tags", "tag_id")
    }

    fn set_labels(&self, meeting_id: &str, names: &[String], table: &'static str, col: &'static str) -> Result<()> {
        self.tx(|t| {
            t.execute(&format!("DELETE FROM meeting_{table} WHERE meeting_id = ?1"), [meeting_id])?;
            for n in names {
                let n = clean_name(n.trim_start_matches('#'))?;
                t.execute(
                    &format!("INSERT INTO {table}(id, name) VALUES (?1, ?2) ON CONFLICT(name) DO NOTHING"),
                    params![new_id(), n],
                )?;
                t.execute(
                    &format!("INSERT OR IGNORE INTO meeting_{table}(meeting_id, {col}) SELECT ?1, id FROM {table} WHERE name = ?2"),
                    params![meeting_id, n],
                )?;
            }
            t.execute(&format!("DELETE FROM {table} WHERE id NOT IN (SELECT {col} FROM meeting_{table})"), [])?;
            Ok(())
        })
    }

    pub fn search(&self, input: &str, limit: usize) -> Result<Vec<HitGroup>> {
        let Some(q) = fts_query(input) else {
            return Ok(vec![]);
        };
        let c = self.lock();
        let mut st = c.prepare_cached(
            "SELECT s.meeting_id, m.title, m.started_at, s.kind, s.ref,
                    snippet(search, 0, char(1), char(2), '…', 18),
                    CASE s.kind WHEN 'line' THEN (SELECT start_ms FROM lines WHERE id = s.ref)
                                WHEN 'note' THEN (SELECT at_ms FROM notes WHERE id = s.ref) END
             FROM search s JOIN meetings m ON m.id = s.meeting_id
             WHERE search MATCH ?1 AND m.trashed_at IS NULL
             ORDER BY (s.kind = 'title') DESC, rank LIMIT ?2",
        )?;
        let rows = st.query_map(params![q, limit as i64], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                Hit { kind: r.get(3)?, reference: r.get(4)?, snippet: r.get(5)?, at_ms: r.get(6)? },
            ))
        })?;
        let mut out: Vec<HitGroup> = Vec::new();
        for row in rows {
            let (meeting_id, title, started_at, hit) = row?;
            match out.iter_mut().find(|g| g.meeting_id == meeting_id) {
                Some(g) => g.hits.push(hit),
                None => out.push(HitGroup { meeting_id, title, started_at, hits: vec![hit] }),
            }
        }
        for g in &mut out {
            g.hits.sort_by_key(|h| h.at_ms.unwrap_or(-1));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queries_are_safe() {
        assert_eq!(fts_query("fixed pri").unwrap(), "\"fixed\"* \"pri\"*");
        assert_eq!(fts_query("\"fixed price\" cap").unwrap(), "\"fixed price\" \"cap\"*");
        assert_eq!(fts_query(" \" ( * "), None);
        assert_eq!(fts_query("NEAR(a b)").unwrap(), "\"NEAR\"* \"a\"* \"b\"*");
    }

    #[test]
    fn folders_reject_duplicates_and_release_meetings() {
        let db = Db::memory();
        let f = db.save_folder(None, " Clients ").unwrap();
        assert!(db.save_folder(None, "clients").is_err());
        db.save_folder(Some(&f), "CLIENTS").unwrap();
        db.delete_folder(&f).unwrap();
        assert!(db.shelf().unwrap().folders.is_empty());
    }

    #[test]
    fn action_items_come_from_every_live_meeting() {
        use crate::db::library::{NewMeeting, Point};
        let db = Db::memory();
        let add = |title: &str, source: &str, at: i64, done: bool| {
            let m = NewMeeting {
                title,
                started_at: at,
                source,
                phase: "ready",
                folder_id: None,
                template_id: None,
                language: None,
                speakers: &[(0, "You")],
            };
            let id = db.create_meeting(&m).unwrap();
            let p = |kind: &str| Point {
                id: new_id(),
                section: "Action items".into(),
                kind: kind.into(),
                text: format!("{title} {kind}"),
                owner: None,
                done,
                due: None,
                line_ids: vec![],
            };
            db.replace_points(&id, &[p("action"), p("decision")]).unwrap();
            id
        };
        add("Old", "recorded", 1, false);
        add("New", "imported", 2, false);
        add("Finished", "recorded", 3, true);
        add("Sample", "sample", 4, false);
        let gone = add("Trashed", "recorded", 5, false);
        db.set_trashed(&gone, true).unwrap();
        let got: Vec<String> = db.actions().unwrap().into_iter().map(|a| a.point.text).collect();
        assert_eq!(got, ["Finished action", "New action", "Old action"]);
        assert_eq!(db.shelf().unwrap().open_actions, 2);
    }
}
