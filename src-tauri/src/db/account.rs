// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The running account with one client or person: what each side promised,
//! decided and left open, over every meeting with them.
use rusqlite::params;
use serde::{Deserialize, Serialize};

use super::Db;
use super::library::{Point, point};
use crate::core::promises::{FIGURES, QUESTIONS};
use crate::error::Result;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum With {
    Folder { id: String },
    Person { name: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub point: Point,
    /// "mine", "theirs", "question", "decision" or "figure".
    pub side: &'static str,
    pub meeting_id: String,
    pub title: String,
    pub started_at: i64,
    /// Where it was said, if the line is still there.
    pub start_ms: Option<i64>,
    pub end_ms: Option<i64>,
    pub audio: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub entries: Vec<Entry>,
    pub meetings: i64,
    pub first_at: Option<i64>,
    pub last_at: Option<i64>,
}

impl Db {
    /// Newest meeting first.
    pub fn account(&self, with: &With) -> Result<Account> {
        let (folder, person) = match with {
            With::Folder { id } => (Some(id), None),
            With::Person { name } => (None, Some(name)),
        };
        const SCOPE: &str = "m.trashed_at IS NULL AND (?1 IS NULL OR m.folder_id = ?1)
            AND (?2 IS NULL OR EXISTS (SELECT 1 FROM meeting_people x JOIN people n ON n.id = x.person_id WHERE x.meeting_id = m.id AND n.name = ?2))";
        let c = self.lock();
        let (meetings, first_at, last_at) = c.query_row(
            &format!("SELECT count(*), min(m.started_at), max(m.started_at) FROM meetings m WHERE {SCOPE}"),
            params![folder, person],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        // The microphone's speaker is the user, whatever name they gave it.
        let mut st = c.prepare_cached(&format!(
            "SELECT p.id, p.section, p.kind, p.text, p.owner, p.done, p.line_ids, p.due, m.id, m.title, m.started_at, m.audio = 'present',
                    (SELECT start_ms FROM lines WHERE id = json_extract(p.line_ids, '$[0]')),
                    (SELECT max(end_ms) FROM lines WHERE id IN (SELECT value FROM json_each(p.line_ids))),
                    p.owner = 'You' COLLATE NOCASE OR (m.source <> 'imported' AND EXISTS (
                      SELECT 1 FROM speakers s WHERE s.meeting_id = m.id AND s.track = 0 AND s.name = p.owner COLLATE NOCASE))
             FROM points p JOIN meetings m ON m.id = p.meeting_id
             WHERE {SCOPE} AND (p.kind <> 'point' OR p.section IN (?3, ?4))
             ORDER BY m.started_at DESC, p.position LIMIT 3000"
        ))?;
        let entries = st
            .query_map(params![folder, person, QUESTIONS, FIGURES], |r| {
                let point = point(r)?;
                let mine: Option<bool> = r.get(14)?;
                let side = match (point.kind.as_str(), point.section.as_str()) {
                    ("action", _) if mine == Some(true) => "mine",
                    ("action", _) => "theirs",
                    ("decision", _) => "decision",
                    (_, QUESTIONS) => "question",
                    _ => "figure",
                };
                Ok(Entry {
                    point,
                    side,
                    meeting_id: r.get(8)?,
                    title: r.get(9)?,
                    started_at: r.get(10)?,
                    audio: r.get(11)?,
                    start_ms: r.get(12)?,
                    end_ms: r.get(13)?,
                })
            })?
            .collect::<Result<_, _>>()?;
        Ok(Account { entries, meetings, first_at, last_at })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::promises::{ACTIONS, DECISIONS};
    use crate::core::speech::lines::{Draft, Word};
    use crate::db::library::NewMeeting;
    use crate::db::new_id;

    #[test]
    fn keeps_both_sides_over_every_meeting() {
        let db = Db::memory();
        let folder = db.save_folder(None, "Hartwell").unwrap();
        let add = |title: &str, at: i64, items: &[(&str, &str, &str, Option<&str>, bool)]| {
            let id = db
                .create_meeting(&NewMeeting { title, started_at: at, source: "recorded", phase: "ready", folder_id: Some(&folder), speakers: &[(0, "Sam"), (1, "Others")], ..Default::default() })
                .unwrap();
            let word = |t: &str, s| Word { t: t.into(), s, e: s + 500, p: 1.0 };
            db.replace_transcript(&id, &[Draft { track: 0, voice: 0, words: vec![word("Yes.", 4000)] }], "m").unwrap();
            let line = db.full(&id).unwrap().lines[0].id.clone();
            let points: Vec<Point> = items
                .iter()
                .map(|(section, kind, text, owner, done)| Point {
                    id: new_id(), section: (*section).into(), kind: (*kind).into(), text: (*text).into(), owner: owner.map(Into::into),
                    done: *done, due: None, line_ids: vec![line.clone()],
                })
                .collect();
            db.replace_points(&id, &points).unwrap();
            id
        };
        add("First", 1000, &[(ACTIONS, "action", "Old promise", Some("Sam"), false), (ACTIONS, "action", "Old and kept", Some("Sam"), true)]);
        let second = add("Second", 5000, &[
            (DECISIONS, "decision", "Fixed price", None, false),
            (ACTIONS, "action", "Send plan", Some("sam"), false),
            (ACTIONS, "action", "Ask Daniel", Some("Others"), false),
            (QUESTIONS, "point", "Who signs?", None, false),
            ("Key points", "point", "Not part of the account", None, false),
        ]);
        let with = With::Folder { id: folder.clone() };
        let all = db.account(&with).unwrap();
        let got: Vec<(&str, &str)> = all.entries.iter().map(|e| (e.side, e.point.text.as_str())).collect();
        assert_eq!(got, [("decision", "Fixed price"), ("mine", "Send plan"), ("theirs", "Ask Daniel"), ("question", "Who signs?"), ("mine", "Old promise"), ("mine", "Old and kept")]);
        assert_eq!((all.meetings, all.first_at), (2, Some(1000)));
        assert_eq!((all.entries[0].start_ms, all.entries[0].end_ms), (Some(4000), Some(4500)));

        db.set_people(&second, &["Dana".into()]).unwrap();
        assert_eq!(db.account(&With::Person { name: "Dana".into() }).unwrap().entries.len(), 4);
        db.set_trashed(&second, true).unwrap();
        assert_eq!(db.account(&with).unwrap().entries.len(), 2);
        assert!(db.account(&With::Person { name: "Nobody".into() }).unwrap().entries.is_empty());
    }
}
