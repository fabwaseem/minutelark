// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

use super::State;
use crate::app::config::Settings;
use crate::app::housekeeping::dir_size;
use crate::core::ai;
use crate::db::now_ms;
use crate::db::store::{Due, Rule};
use crate::error::{AppError, Result};

#[tauri::command(async)]
pub fn get_settings(app: State) -> Result<Settings> {
    app.settings()
}

#[tauri::command(async)]
pub fn save_settings(app: State, settings: Settings) -> Result<()> {
    if !matches!(settings.theme.as_str(), "system" | "light" | "dark") || !(12.0..=24.0).contains(&settings.text_size) {
        return Err(AppError::invalid("That setting is not valid."));
    }
    // Another server is chosen before its address is typed.
    if let Some(c) = &settings.ai
        && !(c.provider == ai::Provider::Compatible && c.base_url.trim().is_empty())
    {
        ai::check_url(c)?;
    }
    app.db.set_setting("app", &settings)?;
    // Another language can make an installed model fit.
    app.transcribe_waiting()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    version: String,
    data_dir: String,
    data_bytes: u64,
    free_bytes: Option<u64>,
    updates_enabled: bool,
    /// Development builds play fixtures instead of opening devices.
    fixtures: bool,
}

pub fn updates_enabled(app: &tauri::AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

#[tauri::command(async)]
pub fn get_info(app: State, handle: tauri::AppHandle) -> Result<Info> {
    Ok(Info {
        version: handle.package_info().version.to_string(),
        data_dir: app.root.to_string_lossy().into_owned(),
        data_bytes: dir_size(&app.root).unwrap_or(0),
        free_bytes: crate::platform::free_space(&app.root),
        updates_enabled: updates_enabled(&handle),
        fixtures: cfg!(debug_assertions) && std::env::var_os("MINUTELARK_ALLOW_DEVICES").is_none(),
    })
}

/// Returns the new version if one was installed. Restart to use it.
#[tauri::command]
pub async fn check_update(handle: tauri::AppHandle) -> Result<Option<String>> {
    use tauri_plugin_updater::UpdaterExt;
    if !updates_enabled(&handle) {
        return Ok(None);
    }
    let fail = |e: tauri_plugin_updater::Error| {
        tracing::warn!(error = %e, "update");
        AppError::new("update", "Minutelark could not check for updates.", "Check your connection and try again later.")
    };
    let Some(u) = handle.updater().map_err(fail)?.check().await.map_err(fail)? else { return Ok(None) };
    let version = u.version.clone();
    u.download_and_install(|_, _| {}, || {}).await.map_err(fail)?;
    Ok(Some(version))
}

#[tauri::command(async)]
pub fn restart(handle: tauri::AppHandle) {
    handle.restart();
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Source,
    Author,
    Notices,
    Ollama,
    MicPrivacy,
    DataFolder,
}

/// Only opens places from this fixed list.
#[tauri::command(async)]
pub fn open_place(app: State, handle: tauri::AppHandle, place: Place) -> Result<()> {
    let o = handle.opener();
    match place {
        Place::Source => o.open_url(env!("CARGO_PKG_REPOSITORY"), None::<&str>),
        Place::Author => o.open_url("https://fabwaseem.com/", None::<&str>),
        Place::Notices => o.open_path(crate::platform::resources().join("notices").to_string_lossy(), None::<&str>),
        Place::Ollama => o.open_url("https://ollama.com/download", None::<&str>),
        Place::MicPrivacy if cfg!(target_os = "macos") => o.open_url("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone", None::<&str>),
        Place::MicPrivacy => o.open_url("ms-settings:privacy-microphone", None::<&str>),
        Place::DataFolder => o.open_path(app.root.to_string_lossy(), None::<&str>),
    }
    .map_err(|e| {
        tracing::warn!(error = %e, "open");
        AppError::new("open", format!("{} could not open that.", crate::platform::NAME), "Try again, or open it yourself.")
    })
}

#[tauri::command(async)]
pub fn list_rules(app: State) -> Result<Vec<Rule>> {
    app.db.rules()
}

/// What these rules would delete right now. Nothing is changed.
#[tauri::command(async)]
pub fn preview_rules(app: State, rules: Vec<Rule>) -> Result<Vec<Due>> {
    app.db.due(&rules, now_ms())
}

/// Saves the rules and applies them. Returns how many meetings were affected.
#[tauri::command(async)]
pub fn save_rules(app: State, rules: Vec<Rule>) -> Result<usize> {
    app.db.set_rules(&rules)?;
    app.tidy()
}

#[derive(Deserialize)]
pub struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Tells Windows where our maximise button is, so snap layouts work on it.
#[tauri::command]
pub fn place_max_button(window: tauri::WebviewWindow, rect: Rect) {
    #[cfg(windows)]
    {
        let Ok(hwnd) = window.hwnd() else { return };
        let s = window.scale_factor().unwrap_or(1.0);
        let px = |v: f64| (v * s).round() as i32;
        let w = window.clone();
        crate::platform::windows_window::place_max_button(hwnd.0 as isize, px(rect.x), px(rect.y), px(rect.width), px(rect.height), move |on| {
            use tauri::Emitter;
            let _ = w.emit("max-hover", on);
        });
    }
    #[cfg(not(windows))]
    let _ = (window, rect.x, rect.y, rect.width, rect.height);
}

/// A red dot on the taskbar button while recording.
#[tauri::command]
pub fn set_recording_badge(window: tauri::WebviewWindow, on: bool) {
    #[cfg(windows)]
    {
        const N: i32 = 32;
        let pixels: Vec<u8> = (0..N * N)
            .flat_map(|i| {
                let (x, y) = (f64::from(i % N) - 15.5, f64::from(i / N) - 15.5);
                let a = ((14.5 - (x * x + y * y).sqrt()).clamp(0.0, 1.0) * 255.0) as u8;
                [0xC4, 0x47, 0x3C, a]
            })
            .collect();
        let icon = on.then(|| tauri::image::Image::new_owned(pixels, N as u32, N as u32));
        let _ = window.set_overlay_icon(icon);
    }
    let _ = window.set_title(if on { "Recording - Minutelark" } else { "Minutelark" });
    let _ = window.app_handle();
}
