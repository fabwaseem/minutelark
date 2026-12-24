// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The sample: two calls with one client. Always labelled as a sample, never counted or exported
//! as if it were real.
use std::path::Path;

use crate::core::audio::resample::Resampler;
use crate::core::audio::wav::{WavWriter, to_i16};
use crate::core::audio::{RATE, samples_to_ms};
use crate::core::speech::lines::{Draft, Word};
use crate::core::promises::{self, QUESTIONS};
use crate::db::library::{NewMeeting, Note, Point};
use crate::db::store::GENERAL;
use crate::db::{Db, new_id, now_ms};
use crate::error::Result;

const SCRIPT: &[(usize, &str)] = &[
    (1, "Good morning. Thanks for making time today. I wanted to go through the Hartwell proposal before Friday."),
    (0, "Morning. Yes, I read the draft last night. The scope looks right, but the timeline worries me."),
    (1, "What part of the timeline?"),
    (0, "The data migration. We gave it two weeks, and the last one took five."),
    (1, "That is fair. Let us plan five weeks for the migration and move the launch to the ninth of March."),
    (0, "Agreed. I will update the plan and send it to Priya by Thursday."),
    (1, "Great. On budget, they asked for a fixed price. I would rather quote forty two thousand dollars with a cap on changes."),
    (0, "I am comfortable with that, as long as the change limit is written into the contract."),
    (1, "Then we have a decision. Fixed price, forty two thousand, with a written limit on changes."),
    (0, "Can you check whether their legal team needs the new privacy terms?"),
    (1, "Yes. I will ask Daniel tomorrow and copy you in."),
    (0, "Perfect. Anything else?"),
    (1, "No, that covers it. Talk to you on Thursday."),
];

/// The call before, so the account with Dana has something to compare.
const EARLIER: &[(usize, &str)] = &[
    (0, "Thanks for joining, Dana. I want to agree the price and the dates for Hartwell."),
    (1, "Sure. For the price, let us quote a fixed price of thirty eight thousand dollars."),
    (0, "Fine. And the launch? I would allow two weeks for the migration."),
    (1, "Then we launch on the second of March."),
    (0, "Good. I will send you the actual hours from the last migration."),
    (1, "Thanks. I will find out who signs the contract at Hartwell."),
    (0, "Do they need a weekend launch?"),
    (1, "I don't know yet. I will ask them."),
];

/// Speaks one line at 16 kHz, without leading or trailing silence.
fn voice(track: usize, text: &str) -> Option<Vec<f32>> {
    #[cfg(windows)]
    {
        let s = crate::platform::windows_voice::speak(text, track == 1)
            .inspect_err(|e| tracing::warn!(error = %e, "no voice for the sample"))
            .ok()?;
        let mut out = Vec::new();
        let mut r = Resampler::new(s.rate, RATE);
        r.push(&s.samples, 0.0, &mut out);
        r.flush(&mut out);
        let loud = |x: &f32| x.abs() > 0.01;
        let (a, b) = (out.iter().position(loud)?, out.iter().rposition(loud)?);
        Some(out[a..=b].to_vec())
    }
    #[cfg(not(windows))]
    {
        let _ = (track, text, Resampler::new(RATE, RATE));
        None
    }
}

fn time_words(text: &str, start: i64, end: i64) -> Vec<Word> {
    // Longer words and sentence ends take longer to say.
    let weight = |w: &str| {
        let n = w.chars().filter(|c| c.is_alphanumeric()).count() as i64 + 2;
        n + if w.ends_with(['.', '?', '!']) { 7 } else if w.ends_with(',') { 3 } else { 0 }
    };
    let words: Vec<&str> = text.split(' ').collect();
    let total: i64 = words.iter().map(|w| weight(w)).sum();
    let mut at = 0;
    words
        .iter()
        .map(|w| {
            let s = start + (end - start) * at / total;
            at += weight(w);
            Word { t: (*w).into(), s, e: start + (end - start) * at / total, p: 1.0 }
        })
        .collect()
}

const HOUR: i64 = 3_600_000;
/// Section, kind, text, owner, when it is due as it was said, and the lines it rests on.
type Told = (&'static str, &'static str, &'static str, Option<&'static str>, Option<&'static str>, &'static [usize]);

/// Returns the later call, which is the one to open.
pub fn create(db: &Db, audio_dir: impl Fn(&str) -> std::path::PathBuf) -> Result<String> {
    call(db, &audio_dir, "Hartwell first call", 9 * 24 * HOUR, EARLIER, &[], &[
        ("Decisions", "decision", "Quote a fixed price of $38,000.", None, None, &[1]),
        ("Decisions", "decision", "Allow two weeks for the migration and launch on the second of March.", None, None, &[2, 3]),
        ("Action items", "action", "Send Dana the actual hours from the last migration.", Some("You"), None, &[4]),
        ("Action items", "action", "Find out who signs the contract at Hartwell.", Some("Dana"), None, &[5]),
        (QUESTIONS, "point", "Do they need a weekend launch?", None, None, &[6, 7]),
    ])?;
    call(db, &audio_dir, "Hartwell proposal review", 26 * HOUR, SCRIPT,
        &[(3, "Migration estimate was off last time too. Pull the actuals."), (6, "$42k fixed. Need cap wording."), (9, "Privacy terms: does Hartwell legal have v3?")], &[
        ("Key points", "point", "The scope is right, but two weeks for the data migration is too short. The last one took five.", None, None, &[1, 3]),
        ("Key points", "point", "Hartwell asked for a fixed price.", None, None, &[6]),
        ("Decisions", "decision", "Plan five weeks for the migration and launch on the ninth of March.", None, None, &[4, 5]),
        ("Decisions", "decision", "Quote a fixed price of $42,000 with a written limit on changes.", None, None, &[7, 8]),
        ("Action items", "action", "Update the plan and send it to Priya by Thursday.", Some("You"), Some("by Thursday"), &[5]),
        ("Action items", "action", "Ask Daniel whether Hartwell legal needs the new privacy terms.", Some("Dana"), Some("tomorrow"), &[9, 10]),
    ])
}

fn call(db: &Db, audio_dir: &impl Fn(&str) -> std::path::PathBuf, title: &str, ago: i64, script: &[(usize, &str)], notes: &[(usize, &str)], told: &[Told]) -> Result<String> {
    let id = db.create_meeting(&NewMeeting {
        title,
        started_at: now_ms() - ago,
        source: "sample",
        phase: "ready",
        folder_id: None,
        template_id: Some(GENERAL),
        language: Some("en"),
        speakers: &[(0, "You"), (1, "Dana")],
    })?;
    let mut at = u64::from(RATE);
    let mut spoken: Vec<(usize, u64, Vec<f32>)> = Vec::new();
    let mut drafts = Vec::new();
    let mut has_audio = true;
    for (track, text) in script {
        let audio = if has_audio { voice(*track, text) } else { None };
        has_audio = audio.is_some();
        let len = audio.as_ref().map_or(text.len() as u64 * u64::from(RATE) / 15, |a| a.len() as u64);
        drafts.push(Draft { track: *track, voice: 0, words: time_words(text, samples_to_ms(at), samples_to_ms(at + len)) });
        spoken.push((*track, at, audio.unwrap_or_default()));
        at += len + u64::from(RATE) / 2;
    }
    let total = at + u64::from(RATE) / 2;
    if has_audio {
        let dir = audio_dir(&id);
        std::fs::create_dir_all(&dir)?;
        for t in 0..2 {
            write_track(&dir.join(format!("track{t}.wav")), t, &spoken, total)?;
        }
    }
    db.replace_transcript(&id, &drafts, "sample")?;
    db.finish_recording(&id, samples_to_ms(total), false)?;
    if !has_audio {
        db.set_audio(&id, "none")?;
    }
    let lines = db.full(&id)?.lines;
    let line = |i: usize| lines.get(i).map(|l| l.id.clone()).unwrap_or_default();
    let start = |i: usize| lines.get(i).map_or(0, |l| l.start_ms + 900);
    for (i, text) in notes {
        db.save_note(&id, &Note { id: new_id(), at_ms: start(*i), text: (*text).into() })?;
    }
    let said_on = (chrono::Local::now() - chrono::Duration::milliseconds(ago)).date_naive();
    let points: Vec<Point> = told
        .iter()
        .map(|(section, kind, text, owner, due, at)| Point {
            id: new_id(), section: (*section).into(), kind: (*kind).into(), text: (*text).into(), owner: owner.map(Into::into), done: false,
            due: due.and_then(|d| promises::due(d, said_on)).map(|d| d.to_string()),
            line_ids: at.iter().map(|i| line(*i)).collect(),
        })
        .collect();
    db.replace_points(&id, &points)?;
    db.set_people(&id, &["Dana".into()])?;
    db.set_tags(&id, &["sample".into()])?;
    Ok(id)
}

fn write_track(path: &Path, track: usize, spoken: &[(usize, u64, Vec<f32>)], total: u64) -> Result<()> {
    let mut w = WavWriter::create(path)?;
    for (_, at, audio) in spoken.iter().filter(|s| s.0 == track) {
        w.write(&vec![0; at.saturating_sub(w.samples()) as usize])?;
        w.write(&audio.iter().map(|x| to_i16(*x)).collect::<Vec<_>>())?;
    }
    w.write(&vec![0; total.saturating_sub(w.samples()) as usize])?;
    w.finish()?;
    Ok(())
}
