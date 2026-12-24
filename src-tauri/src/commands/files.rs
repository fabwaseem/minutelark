// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Everything that goes through a file dialog. Paths never come from the page.
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

use super::State;
use crate::app::{App, lock};
use crate::core::audio::import::EXTENSIONS;
use crate::core::export::{self, Format, Parts};
use crate::db::library::NewMeeting;
use crate::db::now_ms;
use crate::error::{AppError, Result};

/// Debug builds can answer dialogs from a folder, so tests need no mouse.
fn scripted() -> Option<PathBuf> {
    if cfg!(debug_assertions) { std::env::var_os("MINUTELARK_DIALOG_DIR").map(PathBuf::from) } else { None }
}

pub fn pick_file(w: &WebviewWindow, title: &str, kind: &str, ext: &[&str]) -> Option<PathBuf> {
    if let Some(d) = scripted() {
        return std::fs::read_to_string(d.join("open.txt")).ok().map(|s| PathBuf::from(s.trim()));
    }
    w.dialog().file().set_parent(w).set_title(title).add_filter(kind, ext).blocking_pick_file()?.into_path().ok()
}

fn pick_files(w: &WebviewWindow) -> Vec<PathBuf> {
    if scripted().is_some() {
        return pick_file(w, "", "", &[]).into_iter().collect();
    }
    w.dialog()
        .file()
        .set_parent(w)
        .set_title("Import recordings")
        .add_filter("Audio and video", EXTENSIONS)
        .blocking_pick_files()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .collect()
}

fn save_as(w: &WebviewWindow, name: &str, kind: &str, ext: &str) -> Option<PathBuf> {
    if let Some(d) = scripted() {
        return Some(d.join(name));
    }
    w.dialog().file().set_parent(w).set_file_name(name).add_filter(kind, &[ext]).blocking_save_file()?.into_path().ok()
}

fn pick_folder(w: &WebviewWindow, title: &str) -> Option<PathBuf> {
    if let Some(d) = scripted() {
        return Some(d.join("moved")).filter(|p| std::fs::create_dir_all(p).is_ok());
    }
    w.dialog().file().set_parent(w).set_title(title).blocking_pick_folder()?.into_path().ok()
}

pub fn import_path(app: &Arc<App>, path: PathBuf, folder_id: Option<&str>) -> Result<String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err(AppError::new("unsupported", "That is not an audio or video file Minutelark knows.", "Use a common format such as MP3, M4A, WAV, OGG, Opus, MP4, MOV, MKV or WebM."));
    }
    let meta = std::fs::metadata(&path)?;
    let when = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or_else(now_ms, |d| d.as_millis() as i64);
    let title = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Imported recording");
    let id = app.db.create_meeting(&NewMeeting {
        title: &title.chars().take(300).collect::<String>(),
        started_at: when,
        source: "imported",
        phase: "recording",
        folder_id,
        template_id: None,
        language: None,
        speakers: &[(0, "Speaker 1")],
    })?;
    app.import_in_background(id.clone(), path);
    Ok(id)
}

#[tauri::command]
pub async fn import_media(app: State<'_>, window: WebviewWindow, folder_id: Option<String>) -> Result<Vec<String>> {
    pick_files(&window)
        .into_iter()
        .map(|p| import_path(app.inner(), p, folder_id.as_deref()))
        .collect()
}

fn write_safely(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut part = path.as_os_str().to_owned();
    part.push(".part");
    std::fs::write(&part, bytes)?;
    std::fs::rename(&part, path)?;
    Ok(())
}

/// Returns the saved path, or None if the person cancelled.
#[tauri::command]
pub async fn export_meeting(app: State<'_>, window: WebviewWindow, id: String, format: Format, parts: Parts) -> Result<Option<String>> {
    let m = app.db.full(&id)?;
    if format == Format::Srt && m.lines.is_empty() {
        return Err(AppError::invalid("Captions need a transcript, and this meeting has none yet."));
    }
    let name = format!("{}.{}", export::file_stem(&m.meeting.title), format.extension());
    let kind = match format {
        Format::Markdown => "Markdown",
        Format::Docx => "Word document",
        Format::Srt => "SubRip captions",
        Format::Pdf => "PDF",
    };
    let Some(path) = save_as(&window, &name, kind, format.extension()) else { return Ok(None) };
    match format {
        Format::Markdown => write_safely(&path, export::markdown(&m, parts).as_bytes())?,
        Format::Srt => write_safely(&path, export::srt(&m).as_bytes())?,
        Format::Docx => write_safely(&path, &export::docx(&m, parts)?)?,
        Format::Pdf => {
            *lock(&app.printing) = Some(export::html(&m, parts));
            let r = print_pdf(window.app_handle(), &path).await;
            *lock(&app.printing) = None;
            r?;
        }
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Prints the prepared page in a hidden window, so every script and font that
/// Windows can show also works in the PDF.
async fn print_pdf(app: &tauri::AppHandle, path: &Path) -> Result<()> {
    let fail = || AppError::new("pdf", "The PDF could not be created.", "Close the file if it is open in another program, then try again.");
    let url = "mlprint://localhost/".parse().map_err(|_| fail())?;
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel::<()>();
    let ready = std::sync::Mutex::new(Some(ready_tx));
    let w = WebviewWindowBuilder::new(app, "print", WebviewUrl::CustomProtocol(url))
        .visible(false)
        .skip_taskbar(true)
        .on_page_load(move |_, p| {
            if matches!(p.event(), tauri::webview::PageLoadEvent::Finished)
                && let Some(tx) = lock(&ready).take()
            {
                let _ = tx.send(());
            }
        })
        .build()
        .map_err(|e| {
            tracing::error!(error = %e, "print window");
            fail()
        })?;
    let limit = std::time::Duration::from_secs(60);
    let result = async {
        tokio::time::timeout(limit, ready_rx).await.map_err(|_| fail())?.map_err(|_| fail())?;
        // Give the bundled font a moment to be applied.
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        let (tx, rx) = tokio::sync::oneshot::channel::<bool>();
        let target = path.to_path_buf();
        w.with_webview(move |v| print_now(&v, &target, tx)).map_err(|_| fail())?;
        match tokio::time::timeout(limit, rx).await {
            Ok(Ok(true)) => Ok(()),
            _ => Err(fail()),
        }
    }
    .await;
    let _ = w.destroy();
    result
}

#[cfg(windows)]
fn print_now(v: &tauri::webview::PlatformWebview, path: &Path, tx: tokio::sync::oneshot::Sender<bool>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_7;
    use webview2_com::PrintToPdfCompletedHandler;
    use windows::core::{HSTRING, Interface};
    let tx = Arc::new(std::sync::Mutex::new(Some(tx)));
    let done = tx.clone();
    let handler = PrintToPdfCompletedHandler::create(Box::new(move |code, ok| {
        if let Some(tx) = lock(&done).take() {
            let _ = tx.send(code.is_ok() && ok);
        }
        Ok(())
    }));
    // SAFETY: called on the webview's own thread with live COM objects.
    let started = unsafe {
        v.controller()
            .CoreWebView2()
            .and_then(|c| c.cast::<ICoreWebView2_7>())
            .and_then(|c| c.PrintToPdf(&HSTRING::from(path.as_os_str()), None, &handler))
    };
    if let Err(e) = started {
        tracing::error!(error = %e, "print to pdf");
        if let Some(tx) = lock(&tx).take() {
            let _ = tx.send(false);
        }
    }
}

#[tauri::command]
pub async fn export_all(app: State<'_>, window: WebviewWindow, with_audio: bool) -> Result<Option<String>> {
    let name = format!("Minutelark export {}.zip", chrono::Local::now().format("%Y-%m-%d"));
    let Some(path) = save_as(&window, &name, "Zip archive", "zip") else { return Ok(None) };
    let app = app.inner().clone();
    let p = path.clone();
    tauri::async_runtime::spawn_blocking(move || app.export_all(&p, with_audio))
        .await
        .map_err(|_| AppError::cancelled())??;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Copies the library to a new folder and restarts from there. The old copy is
/// kept until the person deletes it.
#[tauri::command]
pub async fn move_library(app: State<'_>, window: WebviewWindow) -> Result<Option<String>> {
    let Some(parent) = pick_folder(&window, "Choose where to keep your meetings") else { return Ok(None) };
    let a = app.inner().clone();
    let new = tauri::async_runtime::spawn_blocking(move || a.copy_library(&parent))
        .await
        .map_err(|_| AppError::cancelled())??;
    let config = window.path().app_config_dir().map_err(|_| AppError::not_found("settings folder"))?;
    crate::app::config::set_data_root(&config, &new)?;
    Ok(Some(new.to_string_lossy().into_owned()))
}
