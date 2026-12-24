// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Transcript edits. Every edit is a patch, and applying a patch returns the
//! patch that undoes it, so undo and redo are the same operation.
use rusqlite::params;
use serde::{Deserialize, Serialize};

use super::library::{Line, lines, put_line, speakers};
use super::{Db, new_id, now_ms};
use crate::core::text;
use crate::error::{AppError, Result};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Patch {
    pub put: Vec<Line>,
    pub delete: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Edit {
    Text { line_id: String, text: String },
    Speaker { line_ids: Vec<String>, speaker_id: String },
    /// `word` is the first word of the new line.
    Split { line_id: String, word: usize },
    MergeUp { line_id: String },
    Delete { line_ids: Vec<String> },
    Replace { find: String, with: String, match_case: bool, whole_word: bool },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Edited {
    pub undo: Patch,
    pub changed: usize,
}

impl Db {
    pub fn edit(&self, meeting_id: &str, edit: &Edit) -> Result<Edited> {
        let patch = {
            let c = self.lock();
            let all = lines(&c, meeting_id)?;
            plan(&all, edit, |sid| {
                Ok(speakers(&c, meeting_id)?.iter().any(|s| s.id == sid))
            })?
        };
        let changed = patch.put.len() + patch.delete.len();
        Ok(Edited { undo: self.apply(meeting_id, &patch)?, changed })
    }

    pub fn apply(&self, meeting_id: &str, p: &Patch) -> Result<Patch> {
        self.tx(|t| {
            let before = lines(t, meeting_id)?;
            let old = |id: &str| before.iter().find(|l| l.id == id);
            let mut inverse = Patch::default();
            for id in &p.delete {
                if let Some(l) = old(id) {
                    inverse.put.push(l.clone());
                    t.execute("DELETE FROM lines WHERE id = ?1 AND meeting_id = ?2", params![id, meeting_id])?;
                }
            }
            for l in &p.put {
                super::check_id(&l.id)?;
                match old(&l.id) {
                    Some(o) => inverse.put.push(o.clone()),
                    None => inverse.delete.push(l.id.clone()),
                }
                put_line(t, meeting_id, l)?;
            }
            t.execute("UPDATE meetings SET updated_at = ?2 WHERE id = ?1", params![meeting_id, now_ms()])?;
            Ok(inverse)
        })
    }

    /// Returns the previous name.
    pub fn rename_speaker(&self, id: &str, name: &str) -> Result<String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 80 {
            return Err(AppError::invalid("A speaker name needs between 1 and 80 characters."));
        }
        self.tx(|t| {
            let old: String = t.query_row("SELECT name FROM speakers WHERE id = ?1", [id], |r| r.get(0))?;
            t.execute("UPDATE speakers SET name = ?2 WHERE id = ?1", params![id, name])?;
            // Promises this speaker made follow the new name.
            t.execute(
                "UPDATE points SET owner = ?2 WHERE owner = ?3 AND meeting_id = (SELECT meeting_id FROM speakers WHERE id = ?1)
                 AND EXISTS (SELECT 1 FROM json_each(points.line_ids) j JOIN lines l ON l.id = j.value WHERE l.speaker_id = ?1)",
                params![id, name, old],
            )?;
            Ok(old)
        })
    }

    pub fn add_speaker(&self, meeting_id: &str, name: &str) -> Result<String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 80 {
            return Err(AppError::invalid("A speaker name needs between 1 and 80 characters."));
        }
        let id = new_id();
        self.lock().execute(
            "INSERT INTO speakers(id, meeting_id, track, name, position)
             VALUES (?1, ?2, NULL, ?3, (SELECT count(*) FROM speakers WHERE meeting_id = ?2))",
            params![id, meeting_id, name],
        )?;
        Ok(id)
    }
}

fn plan(all: &[Line], edit: &Edit, speaker_ok: impl Fn(&str) -> Result<bool>) -> Result<Patch> {
    let index = |id: &str| {
        all.iter()
            .position(|l| l.id == id)
            .ok_or_else(|| AppError::not_found("line"))
    };
    let mut p = Patch::default();
    match edit {
        Edit::Text { line_id, text } => {
            let mut l = all[index(line_id)?].clone();
            let text = text::tidy(text);
            if text.is_empty() {
                p.delete.push(l.id);
            } else if text != l.text {
                l.words = text::realign(&l.words, &text, l.start_ms, l.end_ms);
                l.text = text;
                l.edited = true;
                p.put.push(l);
            }
        }
        Edit::Speaker { line_ids, speaker_id } => {
            if !speaker_ok(speaker_id)? {
                return Err(AppError::not_found("speaker"));
            }
            for id in line_ids {
                let mut l = all[index(id)?].clone();
                if l.speaker_id != *speaker_id {
                    l.speaker_id.clone_from(speaker_id);
                    p.put.push(l);
                }
            }
        }
        Edit::Split { line_id, word } => {
            let mut a = all[index(line_id)?].clone();
            if *word == 0 || *word >= a.words.len() {
                return Err(AppError::invalid("Put the cursor between two words to split a line."));
            }
            let tail = a.words.split_off(*word);
            let b = Line {
                id: new_id(),
                speaker_id: a.speaker_id.clone(),
                start_ms: tail[0].s,
                end_ms: a.end_ms,
                text: crate::core::speech::lines::join(&tail),
                words: tail,
                edited: true,
            };
            a.text = crate::core::speech::lines::join(&a.words);
            a.end_ms = a.words.last().map_or(a.end_ms, |w| w.e);
            a.edited = true;
            p.put.extend([a, b]);
        }
        Edit::MergeUp { line_id } => {
            let i = index(line_id)?;
            if i == 0 {
                return Err(AppError::invalid("There is no line above to join."));
            }
            let (mut a, b) = (all[i - 1].clone(), &all[i]);
            a.words.extend(b.words.iter().cloned());
            a.text = format!("{} {}", a.text, b.text);
            a.end_ms = a.end_ms.max(b.end_ms);
            a.edited = true;
            p.put.push(a);
            p.delete.push(b.id.clone());
        }
        Edit::Delete { line_ids } => {
            for id in line_ids {
                p.delete.push(all[index(id)?].id.clone());
            }
        }
        Edit::Replace { find, with, match_case, whole_word } => {
            if find.is_empty() {
                return Err(AppError::invalid("Type something to find first."));
            }
            for l in all {
                let text = text::tidy(&text::replace_all(&l.text, find, with, *match_case, *whole_word));
                if text != l.text && !text.is_empty() {
                    let mut l = l.clone();
                    l.words = text::realign(&l.words, &text, l.start_ms, l.end_ms);
                    l.text = text;
                    l.edited = true;
                    p.put.push(l);
                }
            }
        }
    }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::super::library::{Filter, NewMeeting, Note};
    use super::*;
    use crate::core::speech::lines::{Draft, Word};

    fn seed() -> (Db, String) {
        let db = Db::memory();
        let id = db
            .create_meeting(&NewMeeting {
                title: "Hartwell",
                started_at: 1,
                source: "recorded",
                phase: "ready",
                folder_id: None,
                template_id: None,
                language: None,
                speakers: &[(0, "You"), (1, "Others")],
            })
            .unwrap();
        let d = |track, at: i64, t: &str| Draft {
            track,
            voice: 0,
            words: t
                .split(' ')
                .enumerate()
                .map(|(i, w)| Word { t: w.into(), s: at + i as i64 * 200, e: at + i as i64 * 200 + 150, p: 1.0 })
                .collect(),
        };
        db.add_drafts(&id, &[d(0, 0, "send it to pria now"), d(1, 3000, "thanks pria")]).unwrap();
        (db, id)
    }

    #[test]
    fn every_edit_undoes_and_redoes_exactly() {
        let (db, id) = seed();
        let start = db.full(&id).unwrap().lines;
        let l = |i: usize| start[i].id.clone();
        let edits = [
            Edit::Text { line_id: l(0), text: "send it to Priya right now".into() },
            Edit::Text { line_id: l(1), text: "  ".into() },
            Edit::Speaker { line_ids: vec![l(0)], speaker_id: start[1].speaker_id.clone() },
            Edit::Split { line_id: l(0), word: 2 },
            Edit::MergeUp { line_id: l(1) },
            Edit::Delete { line_ids: vec![l(0), l(1)] },
            Edit::Replace { find: "pria".into(), with: "Priya".into(), match_case: false, whole_word: true },
        ];
        for e in &edits {
            let r = db.edit(&id, e).unwrap();
            let after = db.full(&id).unwrap().lines;
            assert_ne!(after, start, "{e:?}");
            let redo = db.apply(&id, &r.undo).unwrap();
            assert_eq!(db.full(&id).unwrap().lines, start, "{e:?}");
            db.apply(&id, &redo).unwrap();
            assert_eq!(db.full(&id).unwrap().lines, after, "{e:?}");
            db.apply(&id, &r.undo).unwrap();
        }
    }

    #[test]
    fn split_keeps_word_times() {
        let (db, id) = seed();
        let l = db.full(&id).unwrap().lines[0].id.clone();
        db.edit(&id, &Edit::Split { line_id: l, word: 2 }).unwrap();
        let lines = db.full(&id).unwrap().lines;
        assert_eq!((lines[0].text.as_str(), lines[0].end_ms), ("send it", 350));
        assert_eq!((lines[1].text.as_str(), lines[1].start_ms), ("to pria now", 400));
    }

    #[test]
    fn search_follows_edits_and_deletes() {
        let (db, id) = seed();
        db.save_note(&id, &Note { id: new_id(), at_ms: 10, text: "Ask about indemnity".into() }).unwrap();
        let n = |q: &str| db.search(q, 50).unwrap().iter().map(|g| g.hits.len()).sum::<usize>();
        assert_eq!((n("pria"), n("indem"), n("hartw")), (2, 1, 1));
        db.edit(&id, &Edit::Replace { find: "pria".into(), with: "Priya".into(), match_case: false, whole_word: true }).unwrap();
        assert_eq!((n("pria"), n("priya")), (0, 2));
        assert_eq!(n("\"unbalanced OR ( *"), 0);
        db.set_trashed(&id, true).unwrap();
        assert_eq!(n("priya"), 0);
        db.set_trashed(&id, false).unwrap();
        db.delete_meeting(&id).unwrap();
        assert_eq!((n("priya"), n("indem"), n("hartw")), (0, 0, 0));
        assert!(db.meetings(&Filter::default()).unwrap().is_empty());
    }

    #[test]
    fn retranscribing_keeps_summary_links() {
        use super::super::library::Point;
        let (db, id) = seed();
        let line = db.full(&id).unwrap().lines[1].id.clone();
        let p = Point {
            id: new_id(), section: "Next".into(), kind: "action".into(), text: "x".into(),
            owner: None, done: true, due: None, line_ids: vec![line],
        };
        db.replace_points(&id, &[p]).unwrap();
        let w = |t: &str, s| Word { t: t.into(), s, e: s + 100, p: 0.5 };
        db.replace_transcript(
            &id,
            &[Draft { track: 0, voice: 0, words: vec![w("a", 50)] }, Draft { track: 1, voice: 0, words: vec![w("b", 3100)] }],
            "small.en",
        )
        .unwrap();
        let f = db.full(&id).unwrap();
        assert_eq!(f.points[0].line_ids, [f.lines[1].id.clone()]);
        assert!(f.points[0].done);
    }
}
