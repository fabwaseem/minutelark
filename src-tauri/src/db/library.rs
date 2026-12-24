// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Meetings and everything that hangs off them.
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

use super::{Db, new_id, now_ms};
use crate::core::speech::lines::{Draft, Word};
use crate::error::{AppError, Result};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Meeting {
    pub id: String,
    pub title: String,
    pub started_at: i64,
    pub duration_ms: i64,
    pub folder_id: Option<String>,
    pub template_id: Option<String>,
    pub source: String,
    pub phase: String,
    pub transcript: String,
    pub audio: String,
    pub language: Option<String>,
    pub model: Option<String>,
    pub recovered: bool,
    pub keep: bool,
    pub trashed_at: Option<i64>,
    /// People on the far side, if the user said how many.
    pub voices: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingRow {
    #[serde(flatten)]
    pub meeting: Meeting,
    pub excerpt: String,
    pub people: Vec<String>,
    pub tags: Vec<String>,
    pub open_actions: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Speaker {
    pub id: String,
    pub track: Option<i64>,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub id: String,
    pub speaker_id: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
    pub words: Vec<Word>,
    pub edited: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub at_ms: i64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub id: String,
    pub section: String,
    pub kind: String,
    pub text: String,
    pub owner: Option<String>,
    pub done: bool,
    /// The day it falls due, as YYYY-MM-DD.
    #[serde(default)]
    pub due: Option<String>,
    pub line_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullMeeting {
    pub meeting: Meeting,
    pub speakers: Vec<Speaker>,
    pub lines: Vec<Line>,
    pub notes: Vec<Note>,
    pub points: Vec<Point>,
    pub people: Vec<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Filter {
    pub folder_id: Option<String>,
    pub person: Option<String>,
    pub tag: Option<String>,
    pub trashed: bool,
}

/// Only the fields that are present change. `Some(None)` clears a field.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MeetingPatch {
    pub title: Option<String>,
    #[serde(deserialize_with = "present")]
    pub folder_id: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    pub template_id: Option<Option<String>>,
    pub keep: Option<bool>,
    pub started_at: Option<i64>,
}

fn present<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::deserialize(d).map(Some)
}

const COLS: &str = "m.id, m.title, m.started_at, m.duration_ms, m.folder_id, m.template_id, m.source, \
    m.phase, m.transcript, m.audio, m.language, m.model, m.recovered, m.keep, m.trashed_at, m.voices";

fn meeting(r: &Row) -> rusqlite::Result<Meeting> {
    Ok(Meeting {
        id: r.get(0)?,
        title: r.get(1)?,
        started_at: r.get(2)?,
        duration_ms: r.get(3)?,
        folder_id: r.get(4)?,
        template_id: r.get(5)?,
        source: r.get(6)?,
        phase: r.get(7)?,
        transcript: r.get(8)?,
        audio: r.get(9)?,
        language: r.get(10)?,
        model: r.get(11)?,
        recovered: r.get(12)?,
        keep: r.get(13)?,
        trashed_at: r.get(14)?,
        voices: r.get(15)?,
    })
}

fn names(c: &Connection, sql: &str, id: &str) -> Result<Vec<String>> {
    let mut st = c.prepare_cached(sql)?;
    let v = st.query_map([id], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(v)
}
const PEOPLE: &str = "SELECT p.name FROM meeting_people x JOIN people p ON p.id = x.person_id WHERE x.meeting_id = ?1 ORDER BY p.name";
const TAGS: &str = "SELECT t.name FROM meeting_tags x JOIN tags t ON t.id = x.tag_id WHERE x.meeting_id = ?1 ORDER BY t.name";

#[derive(Default)]
pub struct NewMeeting<'a> {
    pub title: &'a str,
    pub started_at: i64,
    pub source: &'a str,
    pub phase: &'a str,
    pub folder_id: Option<&'a str>,
    pub template_id: Option<&'a str>,
    pub language: Option<&'a str>,
    /// (track, name) in display order.
    pub speakers: &'a [(i64, &'a str)],
}

impl Db {
    pub fn create_meeting(&self, m: &NewMeeting) -> Result<String> {
        let id = new_id();
        self.tx(|t| {
            t.execute(
                "INSERT INTO meetings(id, title, started_at, source, phase, folder_id, template_id, language, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![id, m.title, m.started_at, m.source, m.phase, m.folder_id, m.template_id, m.language, now_ms()],
            )?;
            for (i, (track, name)) in m.speakers.iter().enumerate() {
                t.execute(
                    "INSERT INTO speakers(id, meeting_id, track, name, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![new_id(), id, track, name, i as i64],
                )?;
            }
            Ok(())
        })?;
        Ok(id)
    }

    pub fn meeting(&self, id: &str) -> Result<Meeting> {
        self.lock()
            .query_row(&format!("SELECT {COLS} FROM meetings m WHERE m.id = ?1"), [id], meeting)
            .optional()?
            .ok_or_else(|| AppError::not_found("meeting"))
    }

    pub fn meetings(&self, f: &Filter) -> Result<Vec<MeetingRow>> {
        let c = self.lock();
        let mut st = c.prepare_cached(&format!(
            "SELECT {COLS},
               coalesce((SELECT group_concat(text, ' ') FROM (SELECT text FROM lines l WHERE l.meeting_id = m.id ORDER BY start_ms LIMIT 3)), ''),
               (SELECT count(*) FROM points p WHERE p.meeting_id = m.id AND p.kind = 'action' AND p.done = 0)
             FROM meetings m
             WHERE (m.trashed_at IS NOT NULL) = ?1
               AND (?2 IS NULL OR m.folder_id = ?2)
               AND (?3 IS NULL OR EXISTS (SELECT 1 FROM meeting_people x JOIN people p ON p.id = x.person_id WHERE x.meeting_id = m.id AND p.name = ?3))
               AND (?4 IS NULL OR EXISTS (SELECT 1 FROM meeting_tags x JOIN tags t ON t.id = x.tag_id WHERE x.meeting_id = m.id AND t.name = ?4))
             ORDER BY m.started_at DESC, m.id"
        ))?;
        let rows: Vec<(Meeting, String, i64)> = st
            .query_map(params![f.trashed, f.folder_id, f.person, f.tag], |r| {
                Ok((meeting(r)?, r.get(16)?, r.get(17)?))
            })?
            .collect::<Result<_, _>>()?;
        rows.into_iter()
            .map(|(meeting, text, open_actions)| {
                Ok(MeetingRow {
                    people: names(&c, PEOPLE, &meeting.id)?,
                    tags: names(&c, TAGS, &meeting.id)?,
                    excerpt: text.chars().take(160).collect(),
                    meeting,
                    open_actions,
                })
            })
            .collect()
    }

    pub fn full(&self, id: &str) -> Result<FullMeeting> {
        let meeting = self.meeting(id)?;
        let c = self.lock();
        Ok(FullMeeting {
            meeting,
            speakers: speakers(&c, id)?,
            lines: lines(&c, id)?,
            notes: notes(&c, id)?,
            points: points(&c, id)?,
            people: names(&c, PEOPLE, id)?,
            tags: names(&c, TAGS, id)?,
        })
    }

    pub fn patch_meeting(&self, id: &str, p: &MeetingPatch) -> Result<()> {
        self.tx(|t| {
            if let Some(title) = &p.title {
                let title = title.trim();
                if title.is_empty() || title.chars().count() > 300 {
                    return Err(AppError::invalid("A title needs between 1 and 300 characters."));
                }
                t.execute("UPDATE meetings SET title = ?2 WHERE id = ?1", params![id, title])?;
            }
            if let Some(f) = &p.folder_id {
                t.execute("UPDATE meetings SET folder_id = ?2 WHERE id = ?1", params![id, f])?;
            }
            if let Some(f) = &p.template_id {
                t.execute("UPDATE meetings SET template_id = ?2 WHERE id = ?1", params![id, f])?;
            }
            if let Some(k) = p.keep {
                t.execute("UPDATE meetings SET keep = ?2 WHERE id = ?1", params![id, k])?;
            }
            if let Some(k) = p.started_at {
                t.execute("UPDATE meetings SET started_at = ?2 WHERE id = ?1", params![id, k])?;
            }
            t.execute("UPDATE meetings SET updated_at = ?2 WHERE id = ?1", params![id, now_ms()])?;
            Ok(())
        })
    }

    pub fn set_trashed(&self, id: &str, trashed: bool) -> Result<()> {
        self.lock().execute(
            "UPDATE meetings SET trashed_at = ?2 WHERE id = ?1",
            params![id, trashed.then(now_ms)],
        )?;
        Ok(())
    }

    /// Removes the rows. The caller deletes the audio files.
    pub fn delete_meeting(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM meetings WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn finish_recording(&self, id: &str, duration_ms: i64, recovered: bool) -> Result<()> {
        self.lock().execute(
            "UPDATE meetings SET phase = 'ready', audio = 'present', duration_ms = ?2, recovered = ?3, updated_at = ?4 WHERE id = ?1",
            params![id, duration_ms, recovered, now_ms()],
        )?;
        Ok(())
    }

    pub fn set_audio(&self, id: &str, state: &str) -> Result<()> {
        self.lock()
            .execute("UPDATE meetings SET audio = ?2 WHERE id = ?1", params![id, state])?;
        Ok(())
    }

    pub fn set_voices(&self, id: &str, count: Option<i64>) -> Result<()> {
        if count.is_some_and(|n| !(1..=12).contains(&n)) {
            return Err(AppError::invalid("Choose between 1 and 12 people."));
        }
        self.lock().execute("UPDATE meetings SET voices = ?2 WHERE id = ?1", params![id, count])?;
        Ok(())
    }

    pub fn set_transcript(&self, id: &str, state: &str) -> Result<()> {
        self.lock()
            .execute("UPDATE meetings SET transcript = ?2 WHERE id = ?1", params![id, state])?;
        Ok(())
    }

    pub fn ids_in_phase(&self, phase: &str) -> Result<Vec<String>> {
        let c = self.lock();
        let mut st = c.prepare("SELECT id FROM meetings WHERE phase = ?1")?;
        let v = st.query_map([phase], |r| r.get(0))?.collect::<Result<_, _>>()?;
        Ok(v)
    }

    pub fn speakers(&self, id: &str) -> Result<Vec<Speaker>> {
        speakers(&self.lock(), id)
    }

    /// Adds draft lines as they are heard. Returns what was saved.
    pub fn add_drafts(&self, id: &str, drafts: &[Draft]) -> Result<Vec<Line>> {
        let speakers = self.speakers(id)?;
        self.tx(|t| {
            let out = insert_drafts(t, id, &speakers, drafts)?;
            t.execute(
                "UPDATE meetings SET transcript = 'draft' WHERE id = ?1 AND transcript = 'none'",
                [id],
            )?;
            Ok(out)
        })
    }

    /// Replaces the whole transcript. Summary points keep their text and are
    /// pointed at the new lines that cover the same moments.
    pub fn replace_transcript(&self, id: &str, drafts: &[Draft], model: &str) -> Result<()> {
        self.tx(|t| {
            let old: Vec<(String, i64)> = lines(t, id)?.into_iter().map(|l| (l.id, l.start_ms)).collect();
            t.execute("DELETE FROM lines WHERE meeting_id = ?1", [id])?;
            fit_voices(t, id, drafts)?;
            let speakers = speakers(t, id)?;
            let new = insert_drafts(t, id, &speakers, drafts)?;
            for p in points(t, id)? {
                let ids: Vec<&str> = p
                    .line_ids
                    .iter()
                    .filter_map(|lid| old.iter().find(|(o, _)| o == lid))
                    .filter_map(|(_, at)| new.iter().min_by_key(|l| (l.start_ms - at).abs()))
                    .map(|l| l.id.as_str())
                    .collect();
                t.execute(
                    "UPDATE points SET line_ids = ?2 WHERE id = ?1",
                    params![p.id, serde_json::to_string(&ids)?],
                )?;
            }
            t.execute(
                "UPDATE meetings SET transcript = 'final', model = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, model, now_ms()],
            )?;
            Ok(())
        })
    }

    pub fn replace_points(&self, id: &str, new: &[Point]) -> Result<()> {
        self.tx(|t| {
            t.execute("DELETE FROM points WHERE meeting_id = ?1", [id])?;
            for (i, p) in new.iter().enumerate() {
                put_point(t, id, p, i as i64)?;
            }
            Ok(())
        })
    }

    pub fn save_point(&self, meeting_id: &str, p: &Point) -> Result<()> {
        if !matches!(p.kind.as_str(), "point" | "decision" | "action") {
            return Err(AppError::invalid("That summary item type is not valid."));
        }
        if p.due.as_deref().is_some_and(|d| d.parse::<chrono::NaiveDate>().is_err()) {
            return Err(AppError::invalid("That date is not valid."));
        }
        self.tx(|t| {
            let pos: i64 = t
                .query_row("SELECT position FROM points WHERE id = ?1", [&p.id], |r| r.get(0))
                .optional()?
                .map_or_else(
                    || {
                        t.query_row(
                            "SELECT coalesce(max(position), -1) + 1 FROM points WHERE meeting_id = ?1",
                            [meeting_id],
                            |r| r.get(0),
                        )
                    },
                    Ok,
                )?;
            t.execute("DELETE FROM points WHERE id = ?1", [&p.id])?;
            put_point(t, meeting_id, p, pos)
        })
    }

    pub fn delete_point(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM points WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn save_note(&self, meeting_id: &str, n: &Note) -> Result<()> {
        if n.text.trim().is_empty() || n.text.len() > 20_000 {
            return Err(AppError::invalid("A note needs some text, up to 20,000 characters."));
        }
        self.lock().execute(
            "INSERT INTO notes(id, meeting_id, at_ms, text, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET at_ms = excluded.at_ms, text = excluded.text",
            params![n.id, meeting_id, n.at_ms.max(0), n.text, now_ms()],
        )?;
        Ok(())
    }

    pub fn delete_note(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM notes WHERE id = ?1", [id])?;
        Ok(())
    }
}

fn put_point(c: &Connection, meeting_id: &str, p: &Point, pos: i64) -> Result<()> {
    c.execute(
        "INSERT INTO points(id, meeting_id, section, kind, text, owner, done, line_ids, position, due)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![p.id, meeting_id, p.section, p.kind, p.text, p.owner, p.done, serde_json::to_string(&p.line_ids)?, pos, p.due],
    )?;
    Ok(())
}

/// "Speaker 1", the name a voice has until someone names it.
fn unnamed(name: &str) -> bool {
    name.strip_prefix("Speaker ").is_some_and(|n| n.parse::<u32>().is_ok())
}

/// Gives each track as many speakers as it has voices. Names people gave stay.
fn fit_voices(c: &Connection, id: &str, drafts: &[Draft]) -> Result<()> {
    let source: String = c.query_row("SELECT source FROM meetings WHERE id = ?1", [id], |r| r.get(0))?;
    for track in 0..2_i64 {
        let Some(voices) = drafts.iter().filter(|d| d.track as i64 == track).map(|d| d.voice + 1).max() else { continue };
        let have: Vec<Speaker> = speakers(c, id)?.into_iter().filter(|s| s.track == Some(track)).collect();
        if let Some(first) = have.first() {
            let name = match (voices, first.name.as_str()) {
                (1, n) if unnamed(n) && source != "imported" => Some(if track == 0 { "You" } else { "Others" }),
                (2.., "You" | "Others") => Some("Speaker 1"),
                _ => None,
            };
            if let Some(n) = name {
                c.execute("UPDATE speakers SET name = ?2 WHERE id = ?1", params![first.id, n])?;
            }
        }
        for n in have.len()..voices {
            c.execute(
                "INSERT INTO speakers(id, meeting_id, track, name, position)
                 VALUES (?1, ?2, ?3, ?4, (SELECT coalesce(max(position), -1) + 1 FROM speakers WHERE meeting_id = ?2))",
                params![new_id(), id, track, format!("Speaker {}", n + 1)],
            )?;
        }
        for s in have.iter().skip(voices.max(1)).filter(|s| unnamed(&s.name)) {
            c.execute("DELETE FROM speakers WHERE id = ?1", [&s.id])?;
        }
    }
    Ok(())
}

fn insert_drafts(c: &Connection, id: &str, speakers: &[Speaker], drafts: &[Draft]) -> Result<Vec<Line>> {
    let mut out = Vec::with_capacity(drafts.len());
    for d in drafts {
        let Some(s) = speakers
            .iter()
            .filter(|s| s.track == Some(d.track as i64))
            .nth(d.voice)
            .or(speakers.first())
        else {
            return Err(AppError::not_found("speaker"));
        };
        let line = Line {
            id: new_id(),
            speaker_id: s.id.clone(),
            start_ms: d.start(),
            end_ms: d.end(),
            text: d.text(),
            words: d.words.clone(),
            edited: false,
        };
        put_line(c, id, &line)?;
        out.push(line);
    }
    Ok(out)
}

pub(super) fn put_line(c: &Connection, meeting_id: &str, l: &Line) -> Result<()> {
    c.prepare_cached(
        "INSERT INTO lines(id, meeting_id, speaker_id, start_ms, end_ms, text, words, edited)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET speaker_id = excluded.speaker_id, start_ms = excluded.start_ms,
           end_ms = excluded.end_ms, text = excluded.text, words = excluded.words, edited = excluded.edited",
    )?
    .execute(params![
        l.id, meeting_id, l.speaker_id, l.start_ms, l.end_ms, l.text, serde_json::to_string(&l.words)?, l.edited
    ])?;
    Ok(())
}

pub(super) fn speakers(c: &Connection, id: &str) -> Result<Vec<Speaker>> {
    let mut st = c.prepare_cached("SELECT id, track, name FROM speakers WHERE meeting_id = ?1 ORDER BY position")?;
    let v = st
        .query_map([id], |r| {
            Ok(Speaker { id: r.get(0)?, track: r.get(1)?, name: r.get(2)? })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

pub(super) fn lines(c: &Connection, id: &str) -> Result<Vec<Line>> {
    let mut st = c.prepare_cached(
        "SELECT id, speaker_id, start_ms, end_ms, text, words, edited FROM lines WHERE meeting_id = ?1 ORDER BY start_ms, end_ms, id",
    )?;
    let v = st
        .query_map([id], |r| {
            let words: String = r.get(5)?;
            Ok(Line {
                id: r.get(0)?,
                speaker_id: r.get(1)?,
                start_ms: r.get(2)?,
                end_ms: r.get(3)?,
                text: r.get(4)?,
                words: serde_json::from_str(&words).unwrap_or_default(),
                edited: r.get(6)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

fn notes(c: &Connection, id: &str) -> Result<Vec<Note>> {
    let mut st = c.prepare_cached("SELECT id, at_ms, text FROM notes WHERE meeting_id = ?1 ORDER BY at_ms, created_at")?;
    let v = st
        .query_map([id], |r| Ok(Note { id: r.get(0)?, at_ms: r.get(1)?, text: r.get(2)? }))?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

/// Reads the first eight columns of a query on `points`.
pub(super) fn point(r: &rusqlite::Row) -> rusqlite::Result<Point> {
    let ids: String = r.get(6)?;
    Ok(Point {
        id: r.get(0)?,
        section: r.get(1)?,
        kind: r.get(2)?,
        text: r.get(3)?,
        owner: r.get(4)?,
        done: r.get(5)?,
        line_ids: serde_json::from_str(&ids).unwrap_or_default(),
        due: r.get(7)?,
    })
}

fn points(c: &Connection, id: &str) -> Result<Vec<Point>> {
    let mut st = c.prepare_cached(
        "SELECT id, section, kind, text, owner, done, line_ids, due FROM points WHERE meeting_id = ?1 ORDER BY position",
    )?;
    let v = st
        .query_map([id], point)?
        .collect::<Result<_, _>>()?;
    Ok(v)
}
