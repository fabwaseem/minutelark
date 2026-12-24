// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use tauri::ipc::Channel;

use super::State;
use crate::app::session::{RecordingStatus, StartOptions};
use crate::app::{AppEvent, Job, lock};
use crate::error::Result;
use crate::platform::{self, InputDevice};

/// The window's single event stream. Reconnecting replaces the old one.
#[tauri::command(async)]
pub fn connect(app: State, channel: Channel<AppEvent>) -> Result<()> {
    app.events.connect(channel);
    app.events.send(AppEvent::Recording { status: app.recording() });
    let jobs: Vec<Job> = lock(&app.jobs).iter().map(|j| j.job.clone()).collect();
    app.events.send(AppEvent::Jobs { jobs });
    Ok(())
}

#[tauri::command(async)]
pub fn list_microphones() -> Result<Vec<InputDevice>> {
    // Test builds never touch real devices, not even to read their names.
    if cfg!(debug_assertions) && std::env::var_os("MINUTELARK_ALLOW_DEVICES").is_none() {
        return Ok(vec![InputDevice { id: "fixture".into(), name: "Test recording".into(), default: true }]);
    }
    platform::microphones()
}

#[tauri::command(async)]
pub fn start_recording(app: State, options: StartOptions) -> Result<RecordingStatus> {
    app.start_recording(&options)
}

#[tauri::command(async)]
pub fn set_paused(app: State, paused: bool) -> Result<RecordingStatus> {
    app.set_paused(paused)
}

#[tauri::command(async)]
pub fn stop_recording(app: State) -> Result<String> {
    app.stop_recording()
}

/// Saves any recording, then closes the window.
#[tauri::command(async)]
pub fn stop_and_close(app: State, window: tauri::WebviewWindow) -> Result<()> {
    if app.recording().is_some() {
        app.stop_recording()?;
    }
    let _ = window.destroy();
    Ok(())
}
