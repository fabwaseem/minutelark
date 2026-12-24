// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Background jobs: importing files and the accurate final transcription.
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use chrono::{Local, TimeZone};

use super::config::Role;
use super::{App, AppEvent, Job, JobEntry, JobKind, lock};
use crate::core::audio::vad::{Utterance, Vad};
use crate::core::audio::wav::{WavReader, to_f32};
use crate::core::audio::{RATE, import, samples_to_ms};
use crate::core::promises::{self, Said};
use crate::core::models;
use crate::core::speech::engine::{Engine, Options};
use crate::core::speech::lines::{self, Draft, Word};
use crate::core::speech::pack::pack;
use crate::core::speech::voices;
use crate::core::text;
use crate::db::Db;
use crate::db::library::Point;
use crate::error::{AppError, Result};

#[derive(Default)]
pub struct Waker(Mutex<bool>, Condvar);

impl Waker {
    pub fn wake(&self) {
        *lock(&self.0) = true;
        self.1.notify_all();
    }
    fn wait(&self) {
        let g = lock(&self.0);
        let mut g = self
            .1
            .wait_timeout_while(g, Duration::from_secs(5), |w| !*w)
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .0;
        *g = false;
    }
}

/// The user's names and terms, used to guide the model and fix its mistakes.
#[derive(Default)]
pub struct Glossary {
    pub prompt: String,
    fixes: Vec<(String, String)>,
}

impl Glossary {
    pub fn load(db: &Db) -> Self {
        let terms = db.terms().unwrap_or_default();
        let mut prompt = String::new();
        for t in &terms {
            // The model reads about 220 tokens of hints.
            if prompt.len() + t.term.len() > 600 {
                break;
            }
            prompt.push_str(if prompt.is_empty() { "Names and terms: " } else { ", " });
            prompt.push_str(&t.term);
        }
        if !prompt.is_empty() {
            prompt.push('.');
        }
        let fixes = terms
            .iter()
            .flat_map(|t| t.hears.split(',').map(|h| (h.trim().to_owned(), t.term.clone())))
            .filter(|(h, _)| !h.is_empty())
            .collect();
        Self { prompt, fixes }
    }
}

pub fn fix_terms(drafts: &mut [Draft], g: &Glossary) {
    for d in drafts {
        let before = d.text();
        let after = g
            .fixes
            .iter()
            .fold(before.clone(), |t, (wrong, right)| text::replace_all(&t, wrong, right, false, true));
        if after != before {
            d.words = text::realign(&d.words, &after, d.start(), d.end());
        }
    }
}

impl App {
    fn push_job(&self, meeting_id: &str, kind: JobKind) -> Arc<AtomicBool> {
        self.push(meeting_id, kind, false)
    }

    fn push(&self, meeting_id: &str, kind: JobKind, later: bool) -> Arc<AtomicBool> {
        let cancel = Arc::new(AtomicBool::new(false));
        let mut jobs = lock(&self.jobs);
        if let Some(j) = jobs.iter_mut().find(|j| j.job.meeting_id == meeting_id && j.job.kind == kind) {
            j.later &= later;
            return j.cancel.clone();
        }
        jobs.push(JobEntry {
            job: Job { meeting_id: meeting_id.into(), kind, progress: None },
            cancel: cancel.clone(),
            later,
        });
        drop(jobs);
        self.jobs_changed();
        cancel
    }

    fn progress(&self, meeting_id: &str, kind: JobKind, p: f32) {
        let mut jobs = lock(&self.jobs);
        let Some(j) = jobs.iter_mut().find(|j| j.job.meeting_id == meeting_id && j.job.kind == kind) else {
            return;
        };
        let moved = j.job.progress.is_none_or(|old| p - old >= 0.005 || p >= 1.0);
        if moved {
            j.job.progress = Some(p);
            drop(jobs);
            self.jobs_changed();
        }
    }

    fn end_job(&self, meeting_id: &str, kind: JobKind) {
        lock(&self.jobs).retain(|j| j.job.meeting_id != meeting_id || j.job.kind != kind);
        self.jobs_changed();
    }

    fn jobs_changed(&self) {
        let jobs: Vec<Job> = lock(&self.jobs).iter().map(|j| j.job.clone()).collect();
        // Remembered so an interrupted transcription resumes on the next start.
        let queue: Vec<&str> = jobs.iter().filter(|j| j.kind == JobKind::Transcribe).map(|j| j.meeting_id.as_str()).collect();
        if let Err(e) = self.db.set_setting("queue", &queue) {
            tracing::warn!(error = %e, "queue not saved");
        }
        self.events.send(AppEvent::Jobs { jobs });
    }

    pub fn cancel_jobs(&self, meeting_id: &str) {
        let mut jobs = lock(&self.jobs);
        for j in jobs.iter().filter(|j| j.job.meeting_id == meeting_id) {
            j.cancel.store(true, Ordering::SeqCst);
        }
        // Waiting jobs simply leave the queue. Running ones notice the flag.
        jobs.retain(|j| j.job.meeting_id != meeting_id || j.job.progress.is_some());
        drop(jobs);
        self.jobs_changed();
    }

    pub fn enqueue(&self, meeting_id: &str) -> Result<()> {
        self.enqueue_as(meeting_id, false)
    }

    fn enqueue_as(&self, meeting_id: &str, later: bool) -> Result<()> {
        let s = self.settings()?;
        if s.model(&self.models_dir(), Role::Final).is_none() {
            return Err(AppError::new(
                "no_model",
                "Transcription needs a speech model that matches your meeting language.",
                "Download one in Settings, Speech models. The audio is safe in the meantime.",
            ));
        }
        self.push(meeting_id, JobKind::Transcribe, later);
        self.worker.wake();
        Ok(())
    }

    /// Transcribes now, or as soon as a speech model that fits is installed.
    pub fn enqueue_or_wait(&self, meeting_id: &str) -> Result<()> {
        match self.enqueue(meeting_id) {
            Err(e) if e.code == "no_model" => {
                {
                    let _one = lock(&self.waiting);
                    let mut ids = self.waiting_ids()?;
                    if !ids.iter().any(|i| i == meeting_id) {
                        ids.push(meeting_id.into());
                        self.db.set_setting("waiting", &ids)?;
                    }
                }
                // A download may have finished between the two steps.
                self.transcribe_waiting()
            }
            r => r,
        }
    }

    /// Meetings recorded or imported before there was a speech model.
    pub fn waiting_ids(&self) -> Result<Vec<String>> {
        Ok(self.db.setting("waiting")?.unwrap_or_default())
    }

    /// Call after anything that can make a speech model available.
    pub fn transcribe_waiting(&self) -> Result<()> {
        if self.settings()?.model(&self.models_dir(), Role::Final).is_none() {
            return Ok(());
        }
        let _one = lock(&self.waiting);
        let ids = self.waiting_ids()?;
        if ids.is_empty() {
            return Ok(());
        }
        for id in &ids {
            // Erased, in the trash, or transcribed by hand since.
            let wanted = self.db.meeting(id).is_ok_and(|m| m.trashed_at.is_none() && m.transcript != "final");
            if wanted && !self.tracks(id).is_empty() {
                self.enqueue_as(id, true)?;
            }
        }
        // The queue is on disk by now, so nothing is lost if the app stops here.
        self.db.set_setting("waiting", &Vec::<String>::new())
    }

    fn next_job(&self) -> Option<(String, JobKind, Arc<AtomicBool>)> {
        lock(&self.jobs)
            .iter()
            .filter(|j| j.job.kind != JobKind::Import)
            .min_by_key(|j| j.later)
            .map(|j| (j.job.meeting_id.clone(), j.job.kind, j.cancel.clone()))
    }

    /// Runs queued transcriptions one at a time, and not while recording.
    pub fn run_worker(self: Arc<Self>) {
        loop {
            let next = (!self.is_recording(None))
                .then(|| self.next_job())
                .flatten();
            let Some((id, kind, cancel)) = next else {
                self.worker.wait();
                continue;
            };
            self.progress(&id, kind, 0.0);
            let result = if kind == JobKind::Voices { self.tell_apart(&id, &cancel) } else { transcribe(&self, &id, &cancel) };
            if let Err(error) = result
                && !error.is_cancelled()
            {
                if kind == JobKind::Transcribe {
                    let _ = self.db.set_transcript(&id, "failed");
                }
                self.events.send(AppEvent::Problem { error });
            } else if kind == JobKind::Transcribe && !cancel.load(Ordering::SeqCst) {
                self.after_text(&id);
            }
            self.end_job(&id, kind);
            self.events.send(AppEvent::Changed { meeting_id: Some(id) });
        }
    }

    /// The text is saved by now, so a fault here costs nothing but this step.
    fn after_text(&self, id: &str) {
        let Ok(s) = self.settings() else { return };
        if s.tell_apart {
            self.events.send(AppEvent::Changed { meeting_id: Some(id.into()) });
            self.end_job(id, JobKind::Transcribe);
            let cancel = self.push_job(id, JobKind::Voices);
            self.progress(id, JobKind::Voices, 0.0);
            // Finding no second voice, or failing, leaves the transcript as it is.
            if let Err(e) = self.tell_apart(id, &cancel) {
                tracing::warn!(code = %e.code, "voices");
            }
            self.end_job(id, JobKind::Voices);
        }
        if s.find_promises && self.db.full(id).is_ok_and(|m| m.points.is_empty()) {
            match self.promises(id) {
                Ok(found) if !found.is_empty() => {
                    if let Err(e) = self.db.replace_points(id, &found) {
                        tracing::warn!(error = %e, "promises");
                    }
                }
                Ok(_) => {}
                Err(e) => tracing::warn!(error = %e, "promises"),
            }
        }
    }

    /// Promises, decisions, open questions and figures in this transcript that
    /// its summary does not already cover.
    pub fn promises(&self, id: &str) -> Result<Vec<Point>> {
        // The rules only know English.
        if !matches!(self.settings()?.language.as_str(), "en" | "auto") {
            return Ok(vec![]);
        }
        let m = self.db.full(id)?;
        let name = |sid: &str| m.speakers.iter().find(|s| s.id == sid).map_or("Speaker", |s| s.name.as_str());
        let said: Vec<Said> = m.lines.iter().map(|l| Said { id: &l.id, who: name(&l.speaker_id), text: &l.text }).collect();
        let day = Local.timestamp_millis_opt(m.meeting.started_at).single().unwrap_or_else(Local::now).date_naive();
        let mut found = promises::read(&said, day);
        found.retain(|p| !m.points.iter().any(|o| o.kind == p.kind && o.line_ids.iter().any(|l| p.line_ids.contains(l))));
        Ok(found)
    }

    /// Queues a fresh look at who said what. `count` is how many people the
    /// user says there were, or None to work it out.
    pub fn ask_voices(&self, id: &str, count: Option<i64>) -> Result<()> {
        if self.tracks(id).is_empty() {
            return Err(AppError::new("no_audio", "This meeting has no audio to compare voices in.", "The audio may have been removed by a retention rule. You can still name lines by hand."));
        }
        self.db.set_voices(id, count)?;
        self.push_job(id, JobKind::Voices);
        self.worker.wake();
        Ok(())
    }

    fn tell_apart(&self, id: &str, cancel: &AtomicBool) -> Result<()> {
        let m = self.db.full(id)?;
        // You are alone on the microphone's track when both sides were recorded.
        let Some((track, path)) = self.tracks(id).pop() else { return Ok(()) };
        let count = m.meeting.voices.and_then(|n| usize::try_from(n).ok());
        let drafts = |of: &dyn Fn(i64) -> bool| -> Vec<Draft> {
            m.lines
                .iter()
                .filter_map(|l| {
                    let t = m.speakers.iter().find(|s| s.id == l.speaker_id).and_then(|s| s.track).unwrap_or(track as i64);
                    of(t).then(|| Draft { track: t as usize, voice: 0, words: l.words.clone() })
                })
                .collect()
        };
        let words: Vec<Word> = drafts(&|t| t == track as i64).into_iter().flat_map(|d| d.words).collect();
        if words.is_empty() {
            return Ok(());
        }
        // The library is C++. If it once took the app down, do not try again by itself.
        if self.db.setting::<String>("voices_running")?.as_deref() == Some(id) && count.is_none() {
            tracing::warn!("voices skipped after a crash");
            self.db.set_setting("voices_running", &"")?;
            return Ok(());
        }
        let turns = if count == Some(1) {
            vec![]
        } else {
            let mut r = WavReader::open(&path)?;
            let mut speech = speech_in(&mut r, cancel)?;
            let mut left = MAX_COMPARED;
            speech.retain(|u| {
                left = left.saturating_sub(u.end - u.start);
                left > 0
            });
            let (audio, map) = voices::joined(&speech, |at, n| Ok(r.read_at(at, n)?.into_iter().map(to_f32).collect()))?;
            if audio.is_empty() {
                return Ok(());
            }
            self.db.set_setting("voices_running", &id)?;
            let cores = std::thread::available_parallelism().map_or(4, usize::from);
            let tuning = voices::Tuning { threads: (cores / 2).clamp(1, 4) as i32, ..Default::default() };
            let turns = voices::turns(&voices::dir(), &audio, &map, count, tuning, |p| self.progress(id, JobKind::Voices, p));
            self.db.set_setting("voices_running", &"")?;
            turns?
        };
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::cancelled());
        }
        let which = voices::assign(&words, &turns, if count.is_some() { 0 } else { voices::NOISE_MS });
        if which.iter().all(|v| *v == 0) && count.is_none() {
            return Ok(());
        }
        let mut all = drafts(&|t| t != track as i64);
        all.extend(voices::split(track, words, &which));
        all.sort_by_key(Draft::start);
        self.db.replace_transcript(id, &all, m.meeting.model.as_deref().unwrap_or_default())
    }

    pub fn import_in_background(self: &Arc<Self>, id: String, src: PathBuf) {
        let cancel = self.push_job(&id, JobKind::Import);
        self.progress(&id, JobKind::Import, 0.0);
        let app = self.clone();
        std::thread::spawn(move || {
            let result = std::fs::create_dir_all(app.audio_dir(&id))
                .map_err(AppError::from)
                .and_then(|()| import::import(&src, &app.track_path(&id, 0), &cancel, |p| app.progress(&id, JobKind::Import, p)))
                .and_then(|n| app.db.finish_recording(&id, samples_to_ms(n), false));
            app.end_job(&id, JobKind::Import);
            match result {
                Ok(()) => {
                    if app.settings().is_ok_and(|s| s.auto_transcribe)
                        && let Err(error) = app.enqueue_or_wait(&id)
                    {
                        app.events.send(AppEvent::Problem { error });
                    }
                    app.events.send(AppEvent::Changed { meeting_id: Some(id) });
                }
                Err(error) => {
                    if let Err(e) = app.delete_forever(&id) {
                        tracing::warn!(error = %e, "import cleanup");
                    }
                    if !error.is_cancelled() {
                        app.events.send(AppEvent::Problem { error });
                    }
                    app.events.send(AppEvent::Changed { meeting_id: None });
                }
            }
        });
    }
}

/// Two hours of speech, about 460 MB while voices are compared. What comes
/// later goes to the nearest voice in time.
const MAX_COMPARED: u64 = 2 * 3600 * RATE as u64;

fn speech_in(r: &mut WavReader, cancel: &AtomicBool) -> Result<Vec<Utterance>> {
    let mut vad = Vad::default();
    let mut out = Vec::new();
    let mut at = 0;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::cancelled());
        }
        let chunk = r.read_at(at, 1 << 18)?;
        if chunk.is_empty() {
            break;
        }
        at += chunk.len() as u64;
        out.extend(vad.push(&chunk.into_iter().map(to_f32).collect::<Vec<_>>()));
    }
    out.extend(vad.finish());
    Ok(out)
}

fn transcribe(app: &App, id: &str, cancel: &AtomicBool) -> Result<()> {
    let s = app.settings()?;
    let model = s
        .model(&app.models_dir(), Role::Final)
        .ok_or_else(|| AppError::not_found("speech model"))?;
    let tracks = app.tracks(id);
    if tracks.is_empty() {
        return Err(AppError::new("no_audio", "This meeting has no audio to transcribe.", "The audio may have been removed by a retention rule."));
    }
    let mut work = Vec::new();
    for (t, path) in &tracks {
        let mut r = WavReader::open(path)?;
        let packs = pack(&speech_in(&mut r, cancel)?);
        work.push((*t, r, packs));
    }
    let total: usize = work.iter().map(|w| w.2.len()).sum::<usize>().max(1);
    let mut engine = Engine::load(&models::path(&app.models_dir(), model), model.family)?;
    let glossary = Glossary::load(&app.db);
    let cores = std::thread::available_parallelism().map_or(4, usize::from);
    let opt = Options {
        language: (s.language != "auto").then_some(s.language.as_str()),
        prompt: &glossary.prompt,
        // Leaves room for the call or whatever else is running.
        threads: (cores / 2).clamp(2, 8),
        careful: true,
    };
    let mut drafts: Vec<Draft> = Vec::new();
    let mut done = 0;
    for (t, r, packs) in &mut work {
        let mut words: Vec<Word> = Vec::new();
        for p in packs.iter() {
            let mut failed = None;
            let audio = p.audio(|u| match r.read_at(u.start, (u.end - u.start) as usize) {
                Ok(v) => v.into_iter().map(to_f32).collect(),
                Err(e) => {
                    failed = Some(e);
                    vec![]
                }
            });
            if let Some(e) = failed {
                return Err(e.into());
            }
            words.extend(p.words(engine.hear(&audio, &opt, cancel)?));
            done += 1;
            app.progress(id, JobKind::Transcribe, done as f32 / total as f32);
        }
        drafts.extend(lines::split(*t, words));
    }
    drafts.retain(|d| !lines::is_filler(&d.text()));
    if tracks.len() == 2 {
        drafts = lines::drop_echo(drafts, 0);
    }
    fix_terms(&mut drafts, &glossary);
    drafts.sort_by_key(Draft::start);
    app.db.replace_transcript(id, &drafts, model.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::store::Term;

    #[test]
    fn recordings_wait_for_a_model() {
        let dir = tempfile::tempdir().unwrap();
        let app = App::open(dir.path().into()).unwrap();
        let mut ids = Vec::new();
        for title in ["Kept", "Trashed", "Erased"] {
            let id = app.db.create_meeting(&crate::db::library::NewMeeting { title, source: "recorded", phase: "ready", ..Default::default() }).unwrap();
            std::fs::create_dir_all(app.audio_dir(&id)).unwrap();
            std::fs::write(app.track_path(&id, 0), b"").unwrap();
            app.enqueue_or_wait(&id).unwrap();
            app.enqueue_or_wait(&id).unwrap();
            ids.push(id);
        }
        assert_eq!(app.waiting_ids().unwrap(), ids, "each waits once");
        assert!(lock(&app.jobs).is_empty());
        app.db.set_trashed(&ids[1], true).unwrap();
        app.delete_forever(&ids[2]).unwrap();
        app.transcribe_waiting().unwrap();
        assert_eq!(app.waiting_ids().unwrap().len(), 3, "still no model");

        let m = models::find("base.en").unwrap();
        std::fs::File::create(models::path(&app.models_dir(), m)).unwrap().set_len(m.bytes).unwrap();
        app.transcribe_waiting().unwrap();
        let queued: Vec<String> = lock(&app.jobs).iter().map(|j| j.job.meeting_id.clone()).collect();
        assert_eq!(queued, [ids[0].clone()]);
        assert!(app.waiting_ids().unwrap().is_empty());
        assert_eq!(app.db.setting::<Vec<String>>("queue").unwrap().unwrap(), queued, "survives a restart");

        let fresh = app.db.create_meeting(&crate::db::library::NewMeeting { title: "Just now", source: "recorded", phase: "ready", ..Default::default() }).unwrap();
        app.enqueue_or_wait(&fresh).unwrap();
        assert_eq!(app.next_job().unwrap().0, fresh, "a new call does not wait behind the backlog");
        app.end_job(&fresh, JobKind::Transcribe);
        assert_eq!(app.next_job().unwrap().0, ids[0]);
    }

    #[test]
    fn vocabulary_guides_and_corrects() {
        let db = Db::memory();
        db.save_term(&Term { id: String::new(), term: "Priya".into(), hears: "pria, prayer".into() }).unwrap();
        db.save_term(&Term { id: String::new(), term: "Hartwell".into(), hears: String::new() }).unwrap();
        let g = Glossary::load(&db);
        assert_eq!(g.prompt, "Names and terms: Hartwell, Priya.");
        let w = |t: &str, s| Word { t: t.into(), s, e: s + 90, p: 1.0 };
        let mut d = [Draft { track: 0, voice: 0, words: vec![w("Send", 0), w("Prayer,", 100), w("it", 200)] }];
        fix_terms(&mut d, &g);
        assert_eq!(d[0].text(), "Send Priya, it");
        assert_eq!(d[0].words[2].s, 200);
    }
}
