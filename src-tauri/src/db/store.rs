// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Settings, templates, vocabulary, retention rules and usage.
use rusqlite::{OptionalExtension, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use super::{Db, new_id, now_ms};
use crate::error::{AppError, Result};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub title: String,
    pub kind: String,
    pub ask: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: String,
    pub name: String,
    pub sections: Vec<Section>,
    pub guidance: String,
    pub builtin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Term {
    pub id: String,
    pub term: String,
    /// Comma-separated ways the model tends to mishear it.
    pub hears: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub id: String,
    pub what: String,
    pub days: i64,
    pub folder_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Due {
    pub meeting_id: String,
    pub title: String,
    pub started_at: i64,
    pub what: String,
}

pub const GENERAL: &str = "00000000000000000000000000000001";

fn builtins() -> Vec<Template> {
    let s = |title: &str, kind: &str, ask: &str| Section { title: title.into(), kind: kind.into(), ask: ask.into() };
    let decisions = || s("Decisions", "decision", "What was agreed or decided.");
    let actions = || s("Action items", "action", "Tasks someone took on, with the owner and any date.");
    let t = |n: u8, name: &str, sections: Vec<Section>, guidance: &str| Template {
        id: format!("{n:032x}"),
        name: name.into(),
        sections,
        guidance: guidance.into(),
        builtin: true,
    };
    vec![
        t(1, "General", vec![s("Key points", "point", "The main topics, in the order they came up."), decisions(), actions()], ""),
        t(2, "1:1", vec![
            s("How things are going", "point", "Progress, morale and workload."),
            s("Feedback", "point", "Feedback given in either direction."),
            s("Blockers", "point", "What is in the way and what help was asked for."),
            decisions(), actions(),
        ], "This is a private conversation between a manager and a report. Be factual and kind."),
        t(3, "Sales call", vec![
            s("Needs", "point", "Problems the buyer described, in their words."),
            s("Budget and timing", "point", "Figures, dates and who approves."),
            s("Objections", "point", "Concerns raised and how they were answered."),
            decisions(), actions(),
        ], "Keep figures and names exactly as spoken."),
        t(4, "Interview", vec![
            s("Background", "point", "Relevant experience the candidate described."),
            s("Strengths", "point", "Evidence of strengths, with the example given."),
            s("Open questions", "point", "Gaps or topics to follow up."),
            decisions(), actions(),
        ], "Report what was said. Do not judge, score or infer personal characteristics."),
        t(5, "Stand-up", vec![
            s("Done", "point", "What each person finished."),
            s("Next", "point", "What each person will do next."),
            s("Blocked", "point", "What is stuck and on whom."),
            actions(),
        ], "Group by person. One short line each."),
    ]
}

pub(super) fn seed_templates(db: &Db) -> Result<()> {
    db.tx(|t| {
        for (i, b) in builtins().iter().enumerate() {
            t.execute(
                "INSERT INTO templates(id, name, sections, guidance, builtin, position) VALUES (?1, ?2, ?3, ?4, 1, ?5)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, sections = excluded.sections, guidance = excluded.guidance",
                params![b.id, b.name, serde_json::to_string(&b.sections)?, b.guidance, i as i64],
            )?;
        }
        Ok(())
    })
}

impl Db {
    pub fn setting<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let raw: Option<String> = self
            .lock()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()?;
        // A value from an older version that no longer parses falls back to the default.
        Ok(raw.and_then(|v| serde_json::from_str(&v).ok()))
    }

    pub fn set_setting<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        self.lock().execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, serde_json::to_string(value)?],
        )?;
        Ok(())
    }

    pub fn templates(&self) -> Result<Vec<Template>> {
        let c = self.lock();
        let mut st = c.prepare_cached("SELECT id, name, sections, guidance, builtin FROM templates ORDER BY position, name")?;
        let v = st
            .query_map([], |r| {
                let s: String = r.get(2)?;
                Ok(Template {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    sections: serde_json::from_str(&s).unwrap_or_default(),
                    guidance: r.get(3)?,
                    builtin: r.get(4)?,
                })
            })?
            .collect::<Result<_, _>>()?;
        Ok(v)
    }

    pub fn save_template(&self, t: &Template) -> Result<String> {
        let bad = |m: &str| Err(AppError::invalid(m));
        if t.name.trim().is_empty() || t.name.chars().count() > 80 {
            return bad("A template needs a name of up to 80 characters.");
        }
        if t.sections.is_empty() || t.sections.len() > 12 {
            return bad("A template needs between 1 and 12 sections.");
        }
        if t.sections.iter().any(|s| s.title.trim().is_empty() || !matches!(s.kind.as_str(), "point" | "decision" | "action")) {
            return bad("Every section needs a title and a type.");
        }
        let id = if t.id.is_empty() { new_id() } else { t.id.clone() };
        super::check_id(&id)?;
        let n = self.lock().execute(
            "INSERT INTO templates(id, name, sections, guidance, builtin, position) VALUES (?1, ?2, ?3, ?4, 0, 100)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, sections = excluded.sections, guidance = excluded.guidance
             WHERE builtin = 0",
            params![id, t.name.trim(), serde_json::to_string(&t.sections)?, t.guidance],
        )?;
        if n == 0 {
            return bad("Built-in templates cannot be changed. Duplicate it first.");
        }
        Ok(id)
    }

    pub fn delete_template(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM templates WHERE id = ?1 AND builtin = 0", [id])?;
        Ok(())
    }

    pub fn terms(&self) -> Result<Vec<Term>> {
        let c = self.lock();
        let mut st = c.prepare_cached("SELECT id, term, hears FROM vocabulary ORDER BY term")?;
        let v = st
            .query_map([], |r| Ok(Term { id: r.get(0)?, term: r.get(1)?, hears: r.get(2)? }))?
            .collect::<Result<_, _>>()?;
        Ok(v)
    }

    pub fn save_term(&self, t: &Term) -> Result<String> {
        let term = t.term.trim();
        if term.is_empty() || term.chars().count() > 80 || t.hears.chars().count() > 300 {
            return Err(AppError::invalid("A word or name needs between 1 and 80 characters."));
        }
        let c = self.lock();
        let clash: Option<String> = c
            .query_row("SELECT id FROM vocabulary WHERE term = ?1", [term], |r| r.get(0))
            .optional()?;
        if clash.is_some_and(|c| c != t.id) {
            return Err(AppError::invalid("That word is already in your vocabulary."));
        }
        let id = if t.id.is_empty() { new_id() } else { t.id.clone() };
        c.execute(
            "INSERT INTO vocabulary(id, term, hears) VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET term = excluded.term, hears = excluded.hears",
            params![id, term, t.hears.trim()],
        )?;
        Ok(id)
    }

    pub fn delete_term(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM vocabulary WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn rules(&self) -> Result<Vec<Rule>> {
        let c = self.lock();
        let mut st = c.prepare_cached("SELECT id, what, days, folder_id FROM retention ORDER BY days")?;
        let v = st
            .query_map([], |r| Ok(Rule { id: r.get(0)?, what: r.get(1)?, days: r.get(2)?, folder_id: r.get(3)? }))?
            .collect::<Result<_, _>>()?;
        Ok(v)
    }

    pub fn set_rules(&self, rules: &[Rule]) -> Result<()> {
        if rules.iter().any(|r| !(1..=3650).contains(&r.days) || !matches!(r.what.as_str(), "audio" | "meeting")) {
            return Err(AppError::invalid("Choose between 1 and 3650 days."));
        }
        self.tx(|t| {
            t.execute("DELETE FROM retention", [])?;
            for r in rules {
                t.execute(
                    "INSERT INTO retention(id, what, days, folder_id) VALUES (?1, ?2, ?3, ?4)",
                    params![new_id(), r.what, r.days, r.folder_id],
                )?;
            }
            Ok(())
        })
    }

    /// What the given rules would remove at `now`. Kept, unfinished and sample
    /// meetings are never touched, nor is audio that has no transcript yet.
    pub fn due(&self, rules: &[Rule], now: i64) -> Result<Vec<Due>> {
        let c = self.lock();
        let mut out: Vec<Due> = Vec::new();
        let mut st = c.prepare_cached(
            "SELECT id, title, started_at FROM meetings
             WHERE keep = 0 AND phase = 'ready' AND source != 'sample' AND started_at < ?1
               AND (?2 IS NULL OR folder_id = ?2)
               AND (?3 = 'meeting' OR (audio = 'present' AND transcript = 'final'))
             ORDER BY started_at",
        )?;
        // Whole meetings first, so audio is not listed twice.
        let mut rules: Vec<&Rule> = rules.iter().collect();
        rules.sort_by_key(|r| r.what != "meeting");
        for r in rules {
            let before = now - r.days * 86_400_000;
            let found = st.query_map(params![before, r.folder_id, r.what], |row| {
                Ok(Due { meeting_id: row.get(0)?, title: row.get(1)?, started_at: row.get(2)?, what: r.what.clone() })
            })?;
            for d in found {
                let d = d?;
                if !out.iter().any(|o| o.meeting_id == d.meeting_id) {
                    out.push(d);
                }
            }
        }
        Ok(out)
    }

    pub fn old_trash(&self, days: i64) -> Result<Vec<String>> {
        let c = self.lock();
        let mut st = c.prepare("SELECT id FROM meetings WHERE trashed_at < ?1")?;
        let v = st
            .query_map([now_ms() - days * 86_400_000], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        Ok(v)
    }
}

#[cfg(test)]
mod tests {
    use super::super::library::{MeetingPatch, NewMeeting};
    use super::*;
    const DAY: i64 = 86_400_000;

    fn add(db: &Db, title: &str, days_ago: i64, folder: Option<&str>) -> String {
        let id = db
            .create_meeting(&NewMeeting {
                title, started_at: 1000 * DAY - days_ago * DAY, source: "recorded", phase: "ready",
                folder_id: folder, template_id: None, language: None, speakers: &[(0, "You")],
            })
            .unwrap();
        db.set_audio(&id, "present").unwrap();
        db.set_transcript(&id, "final").unwrap();
        id
    }

    #[test]
    fn retention_only_takes_what_the_rules_say() {
        let db = Db::memory();
        let f = db.save_folder(None, "HR").unwrap();
        let old = add(&db, "old", 40, None);
        let kept = add(&db, "kept", 400, None);
        add(&db, "recent", 5, None);
        let hr = add(&db, "hr", 100, Some(&f));
        let raw = add(&db, "untranscribed", 60, None);
        db.set_transcript(&raw, "none").unwrap();
        db.patch_meeting(&kept, &MeetingPatch { keep: Some(true), ..Default::default() }).unwrap();
        let rule = |what: &str, days, folder_id| Rule { id: String::new(), what: what.into(), days, folder_id };
        let due = db
            .due(&[rule("audio", 30, None), rule("meeting", 90, Some(f))], 1000 * DAY)
            .unwrap();
        let got: Vec<_> = due.iter().map(|d| (d.meeting_id.as_str(), d.what.as_str())).collect();
        assert_eq!(got, [(hr.as_str(), "meeting"), (old.as_str(), "audio")]);
        assert!(db.due(&[], 1000 * DAY).unwrap().is_empty());
        assert!(db.set_rules(&[rule("audio", 0, None)]).is_err());
    }

    #[test]
    fn builtin_templates_are_protected() {
        let db = Db::memory();
        let mut t = db.templates().unwrap()[0].clone();
        assert_eq!(db.templates().unwrap().len(), 5);
        t.name = "Mine".into();
        assert!(db.save_template(&t).is_err());
        t.id = String::new();
        let id = db.save_template(&t).unwrap();
        db.delete_template(GENERAL).unwrap();
        assert_eq!(db.templates().unwrap().len(), 6);
        db.delete_template(&id).unwrap();
        assert_eq!(db.templates().unwrap().len(), 5);
    }
}
