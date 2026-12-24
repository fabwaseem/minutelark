// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The live draft. Runs beside the recording and is allowed to fall behind or
//! fail: the audio on disk is what matters, and the final pass rereads it.
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::thread::JoinHandle;

use super::config::Role;
use super::transcribe::{Glossary, fix_terms};
use super::{App, AppEvent};
use crate::core::audio::vad::{Utterance, Vad};
use crate::core::audio::{RATE, samples_to_ms};
use crate::core::models;
use crate::core::speech::engine::{Engine, Options};
use crate::core::speech::lines::{self, Word};

const MAX_BEHIND: u64 = RATE as u64 * 90;

pub struct Live {
    tx: Option<Sender<(usize, Vec<f32>)>>,
    cancel: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

struct Track {
    vad: Vad,
    audio: Vec<f32>,
    base: u64,
}

impl Live {
    /// Returns None when no installed model fits the language.
    pub fn start(app: &Arc<App>, meeting_id: &str) -> Option<Self> {
        let s = app.settings().ok()?;
        let model = s.model(&app.models_dir(), Role::Draft)?;
        let (tx, rx) = channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let (app, id, stop) = (app.clone(), meeting_id.to_owned(), cancel.clone());
        let language = (s.language != "auto").then_some(s.language);
        let thread = std::thread::Builder::new()
            .name("live-draft".into())
            .spawn(move || {
                let path = models::path(&app.models_dir(), model);
                match Engine::load(&path, model.family) {
                    Ok(engine) => run(&app, &id, engine, language.as_deref(), &rx, &stop),
                    Err(error) => {
                        app.events.send(AppEvent::Notice {
                            message: format!("There is no live draft: {} Recording continues.", error.message),
                        });
                        while rx.recv().is_ok() {}
                    }
                }
            })
            .ok()?;
        Some(Self { tx: Some(tx), cancel, thread: Some(thread) })
    }

    pub fn sender(&self) -> Option<Sender<(usize, Vec<f32>)>> {
        self.tx.clone()
    }

    /// Stops soon, dropping whatever is still queued.
    pub fn stop(mut self) {
        self.cancel.store(true, Ordering::SeqCst);
        self.tx = None;
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

fn run(app: &App, id: &str, mut engine: Engine, language: Option<&str>, rx: &Receiver<(usize, Vec<f32>)>, cancel: &AtomicBool) {
    let mut tracks: Vec<Track> = (0..2).map(|_| Track { vad: Vad::default(), audio: Vec::new(), base: 0 }).collect();
    let glossary = Glossary::load(&app.db);
    let mut ready: Vec<(usize, Utterance)> = Vec::new();
    while let Ok(first) = rx.recv() {
        for (t, samples) in std::iter::once(first).chain(rx.try_iter()) {
            if let Some(track) = tracks.get_mut(t) {
                track.audio.extend_from_slice(&samples);
                ready.extend(track.vad.push(&samples).into_iter().map(|u| (t, u)));
            }
        }
        if cancel.load(Ordering::SeqCst) {
            return;
        }
        // Falling behind: skip ahead. The final pass will cover the gap.
        let newest = ready.iter().map(|r| r.1.end).max().unwrap_or(0);
        ready.retain(|r| r.1.end + MAX_BEHIND > newest);
        ready.sort_by_key(|r| r.1.start);
        if !ready.is_empty() {
            let (t, u) = ready.remove(0);
            let track = &mut tracks[t];
            let at = |s: u64| (s.saturating_sub(track.base) as usize).min(track.audio.len());
            let audio = track.audio[at(u.start)..at(u.end)].to_vec();
            let opt = Options { language, prompt: &glossary.prompt, threads: 4, careful: false };
            match engine.hear(&audio, &opt, cancel) {
                Ok(heard) => {
                    let from = samples_to_ms(u.start);
                    let words: Vec<Word> = heard
                        .into_iter()
                        .map(|h| Word { t: h.text, s: from + h.start_ms, e: from + h.end_ms, p: h.p })
                        .collect();
                    let mut drafts = lines::split(t, words);
                    drafts.retain(|d| !lines::is_filler(&d.text()));
                    fix_terms(&mut drafts, &glossary);
                    match app.db.add_drafts(id, &drafts) {
                        Ok(lines) if !lines.is_empty() => app.events.send(AppEvent::Draft { meeting_id: id.into(), lines }),
                        Ok(_) => {}
                        Err(e) => tracing::warn!(error = %e, "draft not saved"),
                    }
                }
                Err(e) if e.is_cancelled() => return,
                Err(e) => tracing::warn!(error = %e, "draft failed"),
            }
        }
        // Forget audio that no pending utterance needs.
        for (t, track) in tracks.iter_mut().enumerate() {
            let end = track.base + track.audio.len() as u64;
            let keep = ready
                .iter()
                .filter(|r| r.0 == t)
                .map(|r| r.1.start)
                .min()
                .unwrap_or(end)
                .min(end.saturating_sub(u64::from(RATE) * 32));
            if keep > track.base + u64::from(RATE) * 5 {
                track.audio.drain(..(keep - track.base) as usize);
                track.base = keep;
            }
        }
    }
}
