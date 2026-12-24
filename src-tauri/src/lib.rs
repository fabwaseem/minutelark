// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
pub mod app;
mod commands;
pub mod core;
pub mod db;
pub mod error;
pub mod platform;

use std::sync::Arc;
use std::time::Duration;

use tauri::http::{Response, header};
use tauri::{DragDropEvent, Manager, WindowEvent};

use app::{App, AppEvent, lock};

const FONT: &[u8] = include_bytes!("../assets/literata.woff2");

fn start_logging(dir: &std::path::Path) -> Option<tracing_appender::non_blocking::WorkerGuard> {
    use tracing_subscriber::EnvFilter;
    let file = tracing_appender::rolling::Builder::new()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix("minutelark")
        .filename_suffix("log")
        .max_log_files(7)
        .build(dir)
        .ok()?;
    let (writer, guard) = tracing_appender::non_blocking(file);
    let filter = EnvFilter::try_from_env("MINUTELARK_LOG").unwrap_or_else(|_| EnvFilter::new("warn,minutelark_lib=info"));
    tracing_subscriber::fmt().with_env_filter(filter).with_ansi(false).with_writer(writer).try_init().ok()?;
    Some(guard)
}

/// Shows a plain message when the window cannot even open.
fn fatal(message: &str) -> ! {
    tracing::error!(message, "fatal");
    platform::show_error(message);
    std::process::exit(1)
}

/// Opens the window. After a crash or a restart the web view of the last session
/// can still be closing, and Windows then refuses a new one for a moment.
fn open_window(t: &tauri::App) -> tauri::Result<()> {
    let config = t.config().app.windows.first().ok_or(tauri::Error::WindowNotFound)?;
    let begun = std::time::Instant::now();
    loop {
        // Hidden until it works, so that a refused try does not flash.
        let e = match tauri::WebviewWindowBuilder::from_config(t.handle(), config)?.visible(false).build() {
            Ok(w) => return w.show(),
            Err(e) => e,
        };
        if begun.elapsed() > Duration::from_secs(20) {
            return Err(e);
        }
        tracing::warn!(error = %e, "window refused, trying again");
        std::thread::sleep(Duration::from_millis(300));
    }
}

fn start(t: &mut tauri::App) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let handle = t.handle().clone();
    platform::set_resources(t.path().resource_dir()?);
    let config = t.path().app_config_dir()?;
    let root = app::config::data_root(&config, &t.path().app_local_data_dir()?);
    if let Err(e) = std::fs::create_dir_all(root.join("logs")) {
        fatal(&format!("Minutelark cannot use its data folder:\n{}\n\n{e}\n\nReconnect the drive, or delete location.json in {} to start in the default folder.", root.display(), config.display()));
    }
    if let Some(guard) = start_logging(&root.join("logs")) {
        t.manage(guard);
    }
    let app = match App::open(root) {
        Ok(a) => Arc::new(a),
        Err(e) => fatal(&format!("{}\n\n{}", e.message, e.hint)),
    };
    if commands::settings::updates_enabled(&handle) {
        handle.plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    // Read first: recovering a meeting writes a new queue.
    let queue = app.db.setting::<Vec<String>>("queue")?.unwrap_or_default();
    if let Err(e) = app.recover() {
        tracing::error!(error = %e, "recovery");
    }
    for id in queue {
        if app.db.meeting(&id).is_ok() {
            let _ = app.enqueue_or_wait(&id);
        }
    }
    if let Err(e) = app.transcribe_waiting() {
        tracing::error!(error = %e, "waiting meetings");
    }
    let worker = app.clone();
    std::thread::Builder::new().name("transcribe".into()).spawn(move || worker.run_worker())?;
    let keeper = app.clone();
    std::thread::Builder::new().name("retention".into()).spawn(move || {
        loop {
            if let Err(e) = keeper.tidy() {
                tracing::error!(error = %e, "retention");
            }
            std::thread::sleep(Duration::from_secs(3600));
        }
    })?;
    t.manage(app);
    open_window(t)?;
    Ok(())
}

pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().with_denylist(&["print"]).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("mlaudio", |ctx, req, responder| {
            let app = ctx.app_handle().state::<Arc<App>>().inner().clone();
            // Only the main window may listen.
            let allowed = ctx.webview_label() == "main";
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(if allowed { app::audio_protocol::respond(&app, &req) } else { Response::default() });
            });
        })
        .register_uri_scheme_protocol("mlprint", |ctx, req| {
            let app = ctx.app_handle().state::<Arc<App>>();
            let (kind, body) = if ctx.webview_label() != "print" {
                ("text/plain", Vec::new())
            } else if req.uri().path() == "/literata.woff2" {
                ("font/woff2", FONT.to_vec())
            } else {
                ("text/html; charset=utf-8", lock(&app.printing).clone().unwrap_or_default().into_bytes())
            };
            Response::builder()
                .header(header::CONTENT_TYPE, kind)
                .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'")
                .body(body)
                .unwrap_or_default()
        })
        .setup(|t| {
            // An error returned from here would end the program without a word.
            if let Err(e) = start(t) {
                fatal(&format!("Minutelark could not open its window.\n\n{e}\n\nEnd any Minutelark that is still running, then start it again. Your recordings are safe."));
            }
            Ok(())
        })
        .on_window_event(|w, e| {
            if w.label() != "main" {
                return;
            }
            let app = w.state::<Arc<App>>();
            match e {
                WindowEvent::CloseRequested { api, .. } if app.recording().is_some() => {
                    api.prevent_close();
                    app.events.send(AppEvent::ConfirmClose);
                }
                WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                    for p in paths {
                        match commands::files::import_path(app.inner(), p.clone(), None) {
                            Ok(id) => app.events.send(AppEvent::Changed { meeting_id: Some(id) }),
                            Err(error) => app.events.send(AppEvent::Problem { error }),
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::library::list_meetings,
            commands::library::get_meeting,
            commands::library::patch_meeting,
            commands::library::set_people,
            commands::library::set_tags,
            commands::library::trash_meeting,
            commands::library::delete_meeting,
            commands::library::delete_audio,
            commands::library::get_shelf,
            commands::library::list_actions,
            commands::library::save_folder,
            commands::library::delete_folder,
            commands::library::search,
            commands::library::edit_transcript,
            commands::library::apply_patch,
            commands::library::rename_speaker,
            commands::library::add_speaker,
            commands::library::save_note,
            commands::library::delete_note,
            commands::library::save_point,
            commands::library::delete_point,
            commands::library::add_sample,
            commands::library::get_peaks,
            commands::record::connect,
            commands::record::list_microphones,
            commands::record::start_recording,
            commands::record::set_paused,
            commands::record::stop_recording,
            commands::record::stop_and_close,
            commands::speech::list_models,
            commands::speech::download_model,
            commands::speech::transcribe_later,
            commands::speech::cancel_download,
            commands::speech::add_model_file,
            commands::speech::delete_model,
            commands::speech::transcribe,
            commands::speech::tell_voices_apart,
            commands::speech::cancel_job,
            commands::speech::list_terms,
            commands::speech::save_term,
            commands::speech::delete_term,
            commands::files::import_media,
            commands::files::export_meeting,
            commands::files::export_all,
            commands::files::move_library,
            commands::ai::has_ai_key,
            commands::ai::set_ai_key,
            commands::ai::list_ai_models,
            commands::ai::summarise,
            commands::ai::find_promises,
            commands::ai::get_account,
            commands::ai::cancel_summary,
            commands::ai::restore_points,
            commands::ai::list_templates,
            commands::ai::save_template,
            commands::ai::delete_template,
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::settings::get_info,
            commands::settings::check_update,
            commands::settings::restart,
            commands::settings::open_place,
            commands::settings::list_rules,
            commands::settings::preview_rules,
            commands::settings::save_rules,
            commands::settings::place_max_button,
            commands::settings::set_recording_badge,
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        fatal(&format!("Minutelark could not start.\n\n{e}"));
    }
}
