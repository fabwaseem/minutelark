// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Glue between the core and the window: state, background jobs and events.
pub mod audio_protocol;
pub mod config;
pub mod housekeeping;
pub mod live;
pub mod session;
pub mod transcribe;

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;
use tauri::ipc::Channel;

use crate::core::audio::recorder::TrackState;
use crate::db::library::Line;
use crate::db::{Db, check_id};
use crate::error::{AppError, Result};
use config::Settings;

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Everything the window can be told about.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AppEvent {
    Recording { status: Option<session::RecordingStatus> },
    Level { track: usize, peak: f32 },
    Track { track: usize, state: TrackState, message: Option<String> },
    Draft { meeting_id: String, lines: Vec<Line> },
    /// Shown as a message, such as when the computer slept mid-recording.
    Notice { message: String },
    Problem { error: AppError },
    Jobs { jobs: Vec<Job> },
    Download { model: String, done: u64, total: u64, state: DownloadState, error: Option<AppError> },
    /// The list, or one meeting, changed outside the window's own requests.
    Changed { meeting_id: Option<String> },
    ConfirmClose,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadState {
    Running,
    Done,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub meeting_id: String,
    pub kind: JobKind,
    /// 0 to 1. None while waiting its turn.
    pub progress: Option<f32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JobKind {
    Import,
    Transcribe,
    /// Tells apart the voices of a meeting that already has its text.
    Voices,
}

#[derive(Default)]
pub struct Events(Mutex<Option<Channel<AppEvent>>>);

impl Events {
    pub fn connect(&self, c: Channel<AppEvent>) {
        *lock(&self.0) = Some(c);
    }

    pub fn send(&self, e: AppEvent) {
        if let Some(c) = lock(&self.0).as_ref() {
            let _ = c.send(e);
        }
    }
}

pub struct App {
    pub root: PathBuf,
    pub db: Db,
    pub events: Events,
    pub session: Mutex<Option<session::Session>>,
    pub jobs: Mutex<Vec<JobEntry>>,
    /// Held while the list of meetings that wait for a speech model changes.
    pub waiting: Mutex<()>,
    pub worker: transcribe::Waker,
    pub download: Mutex<Option<(String, Arc<AtomicBool>)>>,
    pub ai_cancel: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    pub printing: Mutex<Option<String>>,
}

pub struct JobEntry {
    pub job: Job,
    pub cancel: Arc<AtomicBool>,
    /// Part of a backlog. Gives way to what the user has just recorded or asked for.
    pub later: bool,
}

impl App {
    pub fn open(root: PathBuf) -> Result<Self> {
        for d in ["audio", "models"] {
            std::fs::create_dir_all(root.join(d))?;
        }
        let db = Db::open(&root.join("library.db"))?;
        Ok(Self {
            root,
            db,
            events: Events::default(),
            session: Mutex::new(None),
            jobs: Mutex::new(Vec::new()),
            waiting: Mutex::new(()),
            worker: transcribe::Waker::default(),
            download: Mutex::new(None),
            ai_cancel: Mutex::new(None),
            printing: Mutex::new(None),
        })
    }

    pub fn audio_dir(&self, meeting_id: &str) -> PathBuf {
        self.root.join("audio").join(meeting_id)
    }

    pub fn track_path(&self, meeting_id: &str, track: usize) -> PathBuf {
        self.audio_dir(meeting_id).join(format!("track{track}.wav"))
    }

    pub fn models_dir(&self) -> PathBuf {
        self.root.join("models")
    }

    /// The tracks that exist on disk, in order.
    pub fn tracks(&self, meeting_id: &str) -> Vec<(usize, PathBuf)> {
        (0..2)
            .map(|t| (t, self.track_path(meeting_id, t)))
            .filter(|(_, p)| p.exists())
            .collect()
    }

    pub fn settings(&self) -> Result<Settings> {
        Ok(self.db.setting("app")?.unwrap_or_default())
    }

    pub fn delete_audio(&self, meeting_id: &str) -> Result<()> {
        check_id(meeting_id)?;
        remove_dir(&self.audio_dir(meeting_id))
    }

    pub fn delete_forever(&self, meeting_id: &str) -> Result<()> {
        self.cancel_jobs(meeting_id);
        self.delete_audio(meeting_id)?;
        self.db.delete_meeting(meeting_id)
    }

    pub fn is_recording(&self, meeting_id: Option<&str>) -> bool {
        lock(&self.session)
            .as_ref()
            .is_some_and(|s| meeting_id.is_none_or(|id| id == s.meeting_id))
    }
}

fn remove_dir(p: &Path) -> Result<()> {
    match std::fs::remove_dir_all(p) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}
