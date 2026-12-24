// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! One recording at a time, from the consent check to the saved meeting.
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use super::live::Live;
use super::{App, AppEvent, lock};
use crate::core::audio::recorder::{Event, Recorder, TrackInput, TrackState};
use crate::core::audio::source::Source;
use crate::core::audio::{samples_to_ms, wav};
use crate::db::library::NewMeeting;
use crate::db::now_ms;
use crate::error::{AppError, Result};
use crate::platform;

/// About six hours of two tracks.
const LOW_SPACE: u64 = 1_500_000_000;
const NO_SPACE: u64 = 200_000_000;

pub struct Session {
    pub meeting_id: String,
    title: String,
    started_at: i64,
    recorder: Recorder,
    live: Option<Live>,
    tracks: Arc<std::sync::Mutex<[TrackState; 2]>>,
    _awake: platform::Awake,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub meeting_id: String,
    pub title: String,
    pub started_at: i64,
    pub elapsed_ms: i64,
    pub paused: bool,
    pub live_draft: bool,
    pub tracks: [TrackState; 2],
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartOptions {
    pub title: String,
    pub folder_id: Option<String>,
    pub template_id: Option<String>,
    pub mic: bool,
    pub system: bool,
    pub mic_id: Option<String>,
    /// The person confirmed that everyone knows about the recording.
    pub consent: bool,
}

/// Debug builds never touch real devices unless told to. They play fixtures.
fn sources(o: &StartOptions) -> Result<[Option<Box<dyn Source>>; 2]> {
    let clock = platform::clock();
    #[cfg(debug_assertions)]
    if std::env::var_os("MINUTELARK_ALLOW_DEVICES").is_none() {
        let dir = std::env::var_os("MINUTELARK_FIXTURE_DIR").map(std::path::PathBuf::from).ok_or_else(|| {
            AppError::new("dev_only", "This is a development build, so it will not open your microphone.", "Set MINUTELARK_FIXTURE_DIR to a folder with you.wav and others.wav.")
        })?;
        let f = |on: bool, name: &str| {
            on.then(|| Box::new(platform::fixture::FixtureSource { path: dir.join(name), clock: clock.clone(), started: None }) as Box<dyn Source>)
        };
        return Ok([f(o.mic, "you.wav"), f(o.system, "others.wav")]);
    }
    let w = |on: bool, input| on.then(|| platform::source(input, clock.clone())).transpose();
    Ok([w(o.mic, platform::Input::Microphone(o.mic_id.clone()))?, w(o.system, platform::Input::System)?])
}

impl App {
    pub fn start_recording(self: &Arc<Self>, o: &StartOptions) -> Result<RecordingStatus> {
        if !o.consent {
            return Err(AppError::new("consent", "Confirm that everyone knows the meeting is being recorded.", "In many places recording without consent is illegal."));
        }
        if !o.mic && !o.system {
            return Err(AppError::invalid("Choose your microphone, system audio, or both."));
        }
        let mut slot = lock(&self.session);
        if slot.is_some() {
            return Err(AppError::new("already_recording", "A recording is already running.", "Stop it before you start another."));
        }
        let free = platform::free_space(&self.root).unwrap_or(u64::MAX);
        if free < NO_SPACE {
            return Err(AppError::new("disk_full", "There is not enough disk space to record.", "Free at least 1 GB on the disk that holds your Minutelark data."));
        }
        let [mic, system] = sources(o)?;
        let title = match o.title.trim() {
            "" => default_title(),
            t => t.chars().take(300).collect(),
        };
        let started_at = now_ms();
        let id = self.db.create_meeting(&NewMeeting {
            title: &title,
            started_at,
            source: "recorded",
            phase: "recording",
            folder_id: o.folder_id.as_deref(),
            template_id: o.template_id.as_deref(),
            language: None,
            speakers: &[(0, "You"), (1, "Others")],
        })?;
        let begin = || -> Result<Session> {
            std::fs::create_dir_all(self.audio_dir(&id))?;
            let live = Live::start(self, &id);
            let tap = live.as_ref().and_then(Live::sender);
            let tracks = Arc::new(std::sync::Mutex::new([TrackState::Off; 2]));
            let (app, seen) = (self.clone(), tracks.clone());
            let recorder = Recorder::start(
                [mic, system]
                    .into_iter()
                    .enumerate()
                    .map(|(t, source)| TrackInput { path: self.track_path(&id, t), source })
                    .collect(),
                platform::clock(),
                Box::new(move |t, s| {
                    if let Some(tx) = &tap {
                        let _ = tx.send((t, s.to_vec()));
                    }
                }),
                Arc::new(move |e| match e {
                    Event::Level { track, peak, .. } => app.events.send(AppEvent::Level { track, peak }),
                    Event::Track { track, state, message } => {
                        if let Some(s) = lock(&seen).get_mut(track) {
                            *s = state;
                        }
                        app.events.send(AppEvent::Track { track, state, message });
                    }
                    Event::Slept => app.events.send(AppEvent::Notice {
                        message: "The computer slept during this recording. That time was left out.".into(),
                    }),
                    Event::Failed { error } => {
                        app.events.send(AppEvent::Problem { error });
                        // Finish on another thread: this one belongs to the recorder.
                        let app = app.clone();
                        std::thread::spawn(move || {
                            let _ = app.stop_recording();
                        });
                    }
                }),
            )?;
            Ok(Session { meeting_id: id.clone(), title: title.clone(), started_at, recorder, live, tracks, _awake: platform::stay_awake() })
        };
        match begin() {
            Ok(s) => {
                let status = s.status();
                *slot = Some(s);
                drop(slot);
                self.events.send(AppEvent::Recording { status: Some(status.clone()) });
                self.events.send(AppEvent::Changed { meeting_id: None });
                if free < LOW_SPACE {
                    self.events.send(AppEvent::Notice {
                        message: format!("Only {:.1} GB is free. An hour of recording uses about 0.25 GB.", free as f64 / 1e9),
                    });
                }
                Ok(status)
            }
            Err(e) => {
                drop(slot);
                let _ = self.delete_forever(&id);
                Err(e)
            }
        }
    }

    pub fn recording(&self) -> Option<RecordingStatus> {
        lock(&self.session).as_ref().map(Session::status)
    }

    pub fn set_paused(&self, paused: bool) -> Result<RecordingStatus> {
        let slot = lock(&self.session);
        let s = slot.as_ref().ok_or_else(not_recording)?;
        if paused { s.recorder.pause() } else { s.recorder.resume() }
        let status = s.status();
        drop(slot);
        self.events.send(AppEvent::Recording { status: Some(status.clone()) });
        Ok(status)
    }

    /// Saves the meeting and queues the final transcription.
    pub fn stop_recording(&self) -> Result<String> {
        let s = lock(&self.session).take().ok_or_else(not_recording)?;
        let Session { meeting_id, recorder, live, .. } = s;
        let fallback = recorder.elapsed_ms();
        let result = recorder.stop();
        if let Some(l) = live {
            l.stop();
        }
        let ms = match &result {
            Ok(ms) => *ms,
            // The writer failed part-way: keep what reached the disk.
            Err(_) => self.repair(&meeting_id).unwrap_or(fallback),
        };
        self.db.finish_recording(&meeting_id, ms, result.is_err())?;
        self.events.send(AppEvent::Recording { status: None });
        if self.settings()?.auto_transcribe {
            self.enqueue_or_wait(&meeting_id)?;
        }
        self.worker.wake();
        self.events.send(AppEvent::Changed { meeting_id: Some(meeting_id.clone()) });
        Ok(meeting_id)
    }

    /// Fixes file headers and returns the length of the longest track.
    fn repair(&self, id: &str) -> Option<i64> {
        self.tracks(id)
            .iter()
            .filter_map(|(_, p)| wav::recover(p).inspect_err(|e| tracing::error!(error = %e, "recovery")).ok())
            .max()
            .map(samples_to_ms)
    }

    /// Run at start-up, before the window can ask for anything.
    pub fn recover(&self) -> Result<()> {
        for id in self.db.ids_in_phase("recording")? {
            let m = self.db.meeting(&id)?;
            let ms = if m.source == "imported" { None } else { self.repair(&id).filter(|ms| *ms >= 1000) };
            match ms {
                Some(ms) => {
                    tracing::info!(ms, "recovered a recording");
                    self.db.finish_recording(&id, ms, true)?;
                    let _ = self.enqueue_or_wait(&id);
                }
                None => {
                    // An unfinished import, or a crash in the first second.
                    self.delete_forever(&id)?;
                }
            }
        }
        Ok(())
    }
}

impl Session {
    fn status(&self) -> RecordingStatus {
        RecordingStatus {
            meeting_id: self.meeting_id.clone(),
            title: self.title.clone(),
            started_at: self.started_at,
            elapsed_ms: self.recorder.elapsed_ms(),
            paused: self.recorder.is_paused(),
            live_draft: self.live.is_some(),
            tracks: *lock(&self.tracks),
        }
    }
}

fn not_recording() -> AppError {
    AppError::new("not_recording", "Nothing is being recorded.", "Start a new recording first.")
}

fn default_title() -> String {
    chrono::Local::now().format("Meeting on %-d %B, %H:%M").to_string()
}
