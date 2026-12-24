// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Retention rules, the trash, and moving or exporting the whole library.
use std::fs::File;
use std::io::{Write, copy};
use std::path::{Path, PathBuf};

use zip::write::SimpleFileOptions;

use super::{App, AppEvent, lock};
use crate::core::export::{self, Parts};
use crate::db::library::Filter;
use crate::db::now_ms;
use crate::error::{AppError, Result};

const TRASH_DAYS: i64 = 30;

impl App {
    /// Applies retention rules. Returns how many meetings were affected.
    pub fn tidy(&self) -> Result<usize> {
        let due = self.db.due(&self.db.rules()?, now_ms())?;
        for d in &due {
            if d.what == "audio" {
                self.delete_audio(&d.meeting_id)?;
                self.db.set_audio(&d.meeting_id, "deleted")?;
            } else {
                self.delete_forever(&d.meeting_id)?;
            }
        }
        for id in self.db.old_trash(TRASH_DAYS)? {
            self.delete_forever(&id)?;
        }
        if !due.is_empty() {
            tracing::info!(count = due.len(), "retention");
            self.events.send(AppEvent::Changed { meeting_id: None });
        }
        Ok(due.len())
    }

    /// Everything the user made, in formats other programs can read.
    pub fn export_all(&self, dst: &Path, with_audio: bool) -> Result<usize> {
        let part = dst.with_extension("zip.part");
        let result = self.write_archive(&part, with_audio);
        match result {
            Ok(n) => {
                std::fs::rename(&part, dst)?;
                Ok(n)
            }
            Err(e) => {
                let _ = std::fs::remove_file(&part);
                Err(e)
            }
        }
    }

    fn write_archive(&self, path: &Path, with_audio: bool) -> Result<usize> {
        let zip_err = |e: zip::result::ZipError| match e {
            zip::result::ZipError::Io(e) => AppError::from(e),
            e => {
                tracing::error!(error = %e, "zip");
                AppError::new("export", "The archive could not be created.", "Choose another folder and try again.")
            }
        };
        let mut z = zip::ZipWriter::new(File::create(path)?);
        let text = SimpleFileOptions::default();
        // Hours of audio can pass 4 GB, and does not compress.
        let audio = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).large_file(true);
        let mut rows = self.db.meetings(&Filter::default())?;
        rows.extend(self.db.meetings(&Filter { trashed: true, ..Default::default() })?);
        let all = Parts { summary: true, notes: true, transcript: true };
        for r in &rows {
            let m = self.db.full(&r.meeting.id)?;
            let day = chrono::DateTime::from_timestamp_millis(m.meeting.started_at).map(|d| d.with_timezone(&chrono::Local).format("%Y-%m-%d").to_string()).unwrap_or_default();
            let dir = format!("{day} {} {}", export::file_stem(&m.meeting.title), &m.meeting.id[..6]);
            z.start_file(format!("{dir}/meeting.md"), text).map_err(zip_err)?;
            z.write_all(export::markdown(&m, all).as_bytes())?;
            z.start_file(format!("{dir}/meeting.json"), text).map_err(zip_err)?;
            z.write_all(&serde_json::to_vec_pretty(&m)?)?;
            if with_audio {
                for (t, p) in self.tracks(&m.meeting.id) {
                    z.start_file(format!("{dir}/{}.wav", ["you", "others"][t]), audio).map_err(zip_err)?;
                    copy(&mut File::open(p)?, &mut z)?;
                }
            }
        }
        let shelf = self.db.shelf()?;
        let extras = serde_json::json!({
            "folders": shelf.folders, "templates": self.db.templates()?, "vocabulary": self.db.terms()?, "retention": self.db.rules()?,
        });
        z.start_file("library.json", text).map_err(zip_err)?;
        z.write_all(&serde_json::to_vec_pretty(&extras)?)?;
        z.finish().map_err(zip_err)?.sync_all()?;
        Ok(rows.len())
    }

    /// Copies the library to `parent\Minutelark`. The original is left alone.
    pub fn copy_library(&self, parent: &Path) -> Result<PathBuf> {
        if self.is_recording(None) || !lock(&self.jobs).is_empty() || lock(&self.download).is_some() {
            return Err(AppError::new("busy", "Minutelark is still working on a meeting.", "Wait for recording, importing and transcribing to finish, then move your data."));
        }
        let dst = parent.join("Minutelark");
        if dst.exists() && std::fs::read_dir(&dst)?.next().is_some() {
            return Err(AppError::new("not_empty", "That folder already has a Minutelark folder with files in it.", "Choose another folder."));
        }
        if dst.starts_with(&self.root) {
            return Err(AppError::invalid("Choose a folder outside the current data folder."));
        }
        let need = dir_size(&self.root)?;
        if crate::platform::free_space(parent).is_some_and(|f| f < need + 200_000_000) {
            return Err(AppError::new("disk_full", format!("That disk needs {:.1} GB free for your library.", need as f64 / 1e9 + 0.2), "Free some space or choose another disk."));
        }
        std::fs::create_dir_all(&dst)?;
        self.db.copy_to(&dst.join("library.db"))?;
        for d in ["audio", "models"] {
            copy_tree(&self.root.join(d), &dst.join(d))?;
        }
        Ok(dst)
    }
}

pub fn dir_size(p: &Path) -> Result<u64> {
    let mut n = 0;
    for e in std::fs::read_dir(p)? {
        let e = e?;
        let m = e.metadata()?;
        n += if m.is_dir() { dir_size(&e.path())? } else { m.len() };
    }
    Ok(n)
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let dst = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_tree(&e.path(), &dst)?;
        } else if std::fs::copy(e.path(), &dst)? != e.metadata()?.len() {
            return Err(AppError::new("copy", "A file did not copy completely.", "Your original data is unchanged. Try again."));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::sample;
    use crate::db::store::Rule;

    fn app() -> (tempfile::TempDir, App) {
        let d = tempfile::tempdir().unwrap();
        let a = App::open(d.path().join("data")).unwrap();
        (d, a)
    }

    #[test]
    fn archive_and_move_keep_everything() {
        let (d, a) = app();
        let id = sample::create(&a.db, |id| a.audio_dir(id)).unwrap();
        let out = d.path().join("all.zip");
        assert_eq!(a.export_all(&out, true).unwrap(), 2);
        let mut z = zip::ZipArchive::new(File::open(&out).unwrap()).unwrap();
        let names: Vec<String> = z.file_names().map(|n| n.unwrap().into_owned()).collect();
        assert!(names.iter().any(|n| n.ends_with("meeting.md")) && names.iter().any(|n| n == "library.json"));
        assert_eq!(names.iter().filter(|n| n.ends_with(".wav")).count(), 2 * a.tracks(&id).len());
        assert!(z.by_index(0).unwrap().size() > 100);

        let new = a.copy_library(d.path()).unwrap();
        let b = App::open(new).unwrap();
        assert_eq!(b.db.full(&id).unwrap().lines, a.db.full(&id).unwrap().lines);
        assert_eq!(b.tracks(&id).len(), a.tracks(&id).len());
        assert!(a.copy_library(d.path()).is_err(), "never overwrites");
    }

    #[test]
    fn retention_deletes_only_audio_and_leaves_the_sample() {
        let (_d, a) = app();
        let sample = sample::create(&a.db, |id| a.audio_dir(id)).unwrap();
        let old = a
            .db
            .create_meeting(&crate::db::library::NewMeeting {
                title: "Old", started_at: now_ms() - 40 * 86_400_000, source: "recorded", phase: "ready",
                folder_id: None, template_id: None, language: None, speakers: &[(0, "You")],
            })
            .unwrap();
        std::fs::create_dir_all(a.audio_dir(&old)).unwrap();
        std::fs::write(a.track_path(&old, 0), b"x").unwrap();
        a.db.finish_recording(&old, 5, false).unwrap();
        a.db.set_transcript(&old, "final").unwrap();
        a.db.set_rules(&[Rule { id: String::new(), what: "audio".into(), days: 30, folder_id: None }]).unwrap();
        assert_eq!(a.tidy().unwrap(), 1);
        assert!(!a.audio_dir(&old).exists());
        assert_eq!(a.db.meeting(&old).unwrap().audio, "deleted");
        assert!(a.db.meeting(&sample).is_ok());
        assert_eq!(a.tidy().unwrap(), 0);
    }

    #[test]
    fn crash_leftovers_are_recovered_or_cleared() {
        let (_d, a) = app();
        let new = |source| {
            a.db.create_meeting(&crate::db::library::NewMeeting {
                title: "x", started_at: now_ms(), source, phase: "recording", folder_id: None, template_id: None,
                language: None, speakers: &[(0, "You"), (1, "Others")],
            })
            .unwrap()
        };
        let (rec, imp, blip) = (new("recorded"), new("imported"), new("recorded"));
        for (id, secs) in [(&rec, 5), (&imp, 5), (&blip, 0)] {
            std::fs::create_dir_all(a.audio_dir(id)).unwrap();
            let mut w = crate::core::audio::wav::WavWriter::create(&a.track_path(id, 0)).unwrap();
            w.write(&vec![1; secs * 16_000 + 100]).unwrap();
        }
        a.recover().unwrap();
        let m = a.db.meeting(&rec).unwrap();
        assert!(m.recovered && m.phase == "ready" && m.audio == "present" && m.duration_ms == 5006, "{m:?}");
        assert!(a.db.meeting(&imp).is_err() && a.db.meeting(&blip).is_err());
        assert!(!a.audio_dir(&imp).exists());
    }
}
