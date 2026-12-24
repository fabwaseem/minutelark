// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

use super::State;
use crate::app::config::Role;
use crate::app::{AppEvent, DownloadState, lock};
use crate::core::models::{self, Model};
use crate::db::check_id;
use crate::db::store::Term;
use crate::error::{AppError, Result};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRow {
    #[serde(flatten)]
    model: Model,
    installed: bool,
    downloading: bool,
    /// Bytes kept from a download that was stopped.
    partial: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Models {
    models: Vec<ModelRow>,
    /// What will actually be used right now.
    draft: Option<&'static str>,
    accurate: Option<&'static str>,
    source: &'static str,
    cpu_supported: bool,
    /// Meetings that will be transcribed once a model is installed.
    waiting: Vec<String>,
}

#[tauri::command(async)]
pub fn list_models(app: State) -> Result<Models> {
    let (dir, s) = (app.models_dir(), app.settings()?);
    let busy = lock(&app.download).as_ref().map(|d| d.0.clone());
    Ok(Models {
        models: models::MODELS
            .iter()
            .map(|m| ModelRow { model: *m, installed: models::installed(&dir, m), downloading: busy.as_deref() == Some(m.id), partial: models::partial(&dir, m) })
            .collect(),
        draft: s.model(&dir, Role::Draft).map(|m| m.id),
        accurate: s.model(&dir, Role::Final).map(|m| m.id),
        source: models::SOURCE,
        cpu_supported: crate::core::speech::engine::cpu_supported(),
        waiting: app.waiting_ids()?,
    })
}

#[tauri::command]
pub async fn download_model(app: State<'_>, id: String) -> Result<()> {
    let m = models::find(&id)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut slot = lock(&app.download);
        if slot.is_some() {
            return Err(AppError::new("busy", "Another model is still downloading.", "Wait for it to finish, or stop it."));
        }
        *slot = Some((id.clone(), cancel.clone()));
    }
    let app = app.inner().clone();
    tauri::async_runtime::spawn(async move {
        let send = |state, done, error| {
            app.events.send(AppEvent::Download { model: id.clone(), done, total: m.bytes, state, error });
        };
        let mut last = models::partial(&app.models_dir(), m);
        send(DownloadState::Running, last, None);
        let result = match crate::platform::free_space(&app.root) {
            Some(f) if f < m.bytes + 100_000_000 => {
                Err(AppError::new("disk_full", "There is not enough disk space for this model.", "Free some space, then download it again."))
            }
            _ => {
                models::download(models::SOURCE, &app.models_dir(), m, &cancel, |done| {
                    // Goes back to the start if the server cannot continue.
                    if done.abs_diff(last) > 500_000 {
                        last = done;
                        send(DownloadState::Running, done, None);
                    }
                })
                .await
            }
        };
        *lock(&app.download) = None;
        match result {
            Ok(()) => {
                if let Err(error) = app.transcribe_waiting() {
                    app.events.send(AppEvent::Problem { error });
                }
                send(DownloadState::Done, m.bytes, None);
            }
            Err(e) if e.is_cancelled() => send(DownloadState::Failed, last, None),
            Err(e) => send(DownloadState::Failed, last, Some(e)),
        }
    });
    Ok(())
}

#[tauri::command(async)]
pub fn cancel_download(app: State) -> Result<()> {
    if let Some((_, c)) = lock(&app.download).as_ref() {
        c.store(true, Ordering::SeqCst);
    }
    Ok(())
}

/// Uses a model file that is already on this computer.
#[tauri::command]
pub async fn add_model_file(app: State<'_>, window: tauri::WebviewWindow) -> Result<Option<&'static str>> {
    let picked = super::files::pick_file(&window, "Choose a speech model file", "Whisper model", &["bin"]);
    let Some(path) = picked else { return Ok(None) };
    let dir = app.models_dir();
    let m = tauri::async_runtime::spawn_blocking(move || models::import_file(&path, &dir))
        .await
        .map_err(|_| AppError::cancelled())??;
    app.transcribe_waiting()?;
    Ok(Some(m.id))
}

#[tauri::command(async)]
pub fn delete_model(app: State, id: &str) -> Result<()> {
    let m = models::find(id)?;
    if app.recording().is_some() || !lock(&app.jobs).is_empty() {
        return Err(AppError::new("busy", "A speech model is in use.", "Wait for recording and transcription to finish."));
    }
    std::fs::remove_file(models::path(&app.models_dir(), m))?;
    Ok(())
}

#[tauri::command(async)]
pub fn transcribe(app: State, id: &str) -> Result<()> {
    if app.is_recording(Some(id)) {
        return Err(AppError::new("recording", "This meeting is still being recorded.", "Stop the recording first."));
    }
    app.enqueue(id)
}

/// Looks again at who said what. `count` is the number of people on the far side.
#[tauri::command(async)]
pub fn tell_voices_apart(app: State, id: &str, count: Option<i64>) -> Result<()> {
    check_id(id)?;
    if app.is_recording(Some(id)) || lock(&app.jobs).iter().any(|j| j.job.meeting_id == id) {
        return Err(AppError::new("busy", "This transcript is still being written.", "Wait for it to finish, then try again."));
    }
    app.ask_voices(id, count)
}

/// Transcribes a meeting now, or once a speech model is installed.
#[tauri::command(async)]
pub fn transcribe_later(app: State, id: &str) -> Result<()> {
    check_id(id)?;
    app.enqueue_or_wait(id)
}

#[tauri::command(async)]
pub fn cancel_job(app: State, id: &str) -> Result<()> {
    app.cancel_jobs(id);
    Ok(())
}

#[tauri::command(async)]
pub fn list_terms(app: State) -> Result<Vec<Term>> {
    app.db.terms()
}

#[tauri::command(async)]
pub fn save_term(app: State, term: Term) -> Result<String> {
    app.db.save_term(&term)
}

#[tauri::command(async)]
pub fn delete_term(app: State, id: &str) -> Result<()> {
    app.db.delete_term(id)
}

