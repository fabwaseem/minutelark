// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Disk space, sleep prevention and the last-resort message on macOS and Linux.
use std::path::Path;

/// Bytes free for this user on the disk that holds `path`.
pub fn free_space(path: &Path) -> Option<u64> {
    fs4::available_space(path).ok()
}

/// Keeps the computer awake until dropped. The screen may still turn off.
pub struct Awake {
    _held: Option<keepawake::KeepAwake>,
}

pub fn stay_awake() -> Awake {
    let held = keepawake::Builder::default()
        .idle(true)
        .reason("Recording a meeting")
        .app_name("Minutelark")
        .app_reverse_domain("app.minutelark.desktop")
        .create();
    // Some Linux desktops offer no way to ask. Recording matters more.
    Awake { _held: held.inspect_err(|e| tracing::warn!(error = %e, "cannot keep the computer awake")).ok() }
}

pub fn show_error(message: &str) {
    eprintln!("{message}");
    rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title("Minutelark")
        .set_description(message)
        .show();
}
