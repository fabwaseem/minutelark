// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use super::State;
use crate::core::sample;
use crate::db::check_id;
use crate::db::edits::{Edit, Edited, Patch};
use crate::db::library::{Filter, FullMeeting, MeetingPatch, MeetingRow, Note, Point};
use crate::db::organise::{Action, HitGroup, Shelf};
use crate::error::{AppError, Result};

#[tauri::command(async)]
pub fn list_meetings(app: State, filter: Filter) -> Result<Vec<MeetingRow>> {
    app.db.meetings(&filter)
}

#[tauri::command(async)]
pub fn get_meeting(app: State, id: &str) -> Result<FullMeeting> {
    app.db.full(id)
}

#[tauri::command(async)]
pub fn patch_meeting(app: State, id: &str, patch: MeetingPatch) -> Result<()> {
    app.db.patch_meeting(id, &patch)
}

#[tauri::command(async)]
pub fn set_people(app: State, id: &str, names: Vec<String>) -> Result<()> {
    app.db.set_people(id, &names)
}

#[tauri::command(async)]
pub fn set_tags(app: State, id: &str, names: Vec<String>) -> Result<()> {
    app.db.set_tags(id, &names)
}

#[tauri::command(async)]
pub fn trash_meeting(app: State, id: &str, trashed: bool) -> Result<()> {
    if app.is_recording(Some(id)) {
        return Err(AppError::new("recording", "This meeting is still being recorded.", "Stop the recording first."));
    }
    if trashed {
        app.cancel_jobs(id);
    }
    app.db.set_trashed(id, trashed)
}

#[tauri::command(async)]
pub fn delete_meeting(app: State, id: &str) -> Result<()> {
    check_id(id)?;
    if app.db.meeting(id)?.trashed_at.is_none() {
        return Err(AppError::invalid("Move the meeting to the trash first."));
    }
    app.delete_forever(id)
}

#[tauri::command(async)]
pub fn delete_audio(app: State, id: &str) -> Result<()> {
    if app.is_recording(Some(id)) {
        return Err(AppError::new("recording", "This meeting is still being recorded.", "Stop the recording first."));
    }
    app.cancel_jobs(id);
    app.delete_audio(id)?;
    app.db.set_audio(id, "deleted")
}

#[tauri::command(async)]
pub fn get_shelf(app: State) -> Result<Shelf> {
    app.db.shelf()
}

#[tauri::command(async)]
pub fn list_actions(app: State) -> Result<Vec<Action>> {
    app.db.actions()
}

#[tauri::command(async)]
pub fn save_folder(app: State, id: Option<&str>, name: &str) -> Result<String> {
    app.db.save_folder(id, name)
}

#[tauri::command(async)]
pub fn delete_folder(app: State, id: &str) -> Result<()> {
    app.db.delete_folder(id)
}

#[tauri::command(async)]
pub fn search(app: State, query: &str) -> Result<Vec<HitGroup>> {
    app.db.search(query, 300)
}

#[tauri::command(async)]
pub fn edit_transcript(app: State, id: &str, edit: Edit) -> Result<Edited> {
    if lock_transcript(&app, id) {
        return Err(AppError::new("busy", "This transcript is still being written.", "Wait for it to finish, or stop it and keep the draft."));
    }
    app.db.edit(id, &edit)
}

#[tauri::command(async)]
pub fn apply_patch(app: State, id: &str, patch: Patch) -> Result<Patch> {
    if lock_transcript(&app, id) {
        return Err(AppError::new("busy", "This transcript is still being written.", "Wait for it to finish, or stop it and keep the draft."));
    }
    app.db.apply(id, &patch)
}

/// True while edits would be overwritten by the live draft or the final pass.
fn lock_transcript(app: &State, id: &str) -> bool {
    app.is_recording(Some(id)) || crate::app::lock(&app.jobs).iter().any(|j| j.job.meeting_id == id)
}

#[tauri::command(async)]
pub fn rename_speaker(app: State, id: &str, name: &str) -> Result<String> {
    app.db.rename_speaker(id, name)
}

#[tauri::command(async)]
pub fn add_speaker(app: State, meeting_id: &str, name: &str) -> Result<String> {
    app.db.add_speaker(meeting_id, name)
}

#[tauri::command(async)]
pub fn save_note(app: State, meeting_id: &str, note: Note) -> Result<()> {
    check_id(&note.id)?;
    app.db.save_note(meeting_id, &note)
}

#[tauri::command(async)]
pub fn delete_note(app: State, id: &str) -> Result<()> {
    app.db.delete_note(id)
}

#[tauri::command(async)]
pub fn save_point(app: State, meeting_id: &str, point: Point) -> Result<()> {
    check_id(&point.id)?;
    app.db.save_point(meeting_id, &point)
}

#[tauri::command(async)]
pub fn delete_point(app: State, id: &str) -> Result<()> {
    app.db.delete_point(id)
}

#[tauri::command(async)]
pub fn add_sample(app: State) -> Result<String> {
    sample::create(&app.db, |id| app.audio_dir(id))
}

/// Two rows of peaks, one byte each: You, then Others. Empty without audio.
#[tauri::command(async)]
pub fn get_peaks(app: State, id: &str, buckets: usize) -> Result<tauri::ipc::Response> {
    check_id(id)?;
    let buckets = buckets.clamp(1, 4000);
    let tracks = app.tracks(id);
    let mut out = Vec::new();
    if !tracks.is_empty() {
        out.resize(buckets * 2, 0);
        let read: Vec<_> = std::thread::scope(|s| {
            let jobs: Vec<_> =
                tracks.iter().map(|(t, p)| (*t, s.spawn(|| crate::core::audio::peaks::peaks(p, buckets)))).collect();
            jobs.into_iter().filter_map(|(t, j)| Some((t, j.join().ok()?))).collect()
        });
        for (t, p) in read {
            out[t * buckets..(t + 1) * buckets].copy_from_slice(&p?);
        }
    }
    Ok(tauri::ipc::Response::new(out))
}
