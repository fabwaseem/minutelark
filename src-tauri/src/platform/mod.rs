// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Operating-system code. Everything the app needs is behind these functions.
use std::path::PathBuf;
use std::sync::OnceLock;

use serde::Serialize;

#[cfg(windows)]
mod windows_audio;
#[cfg(windows)]
pub mod windows_media;
#[cfg(windows)]
mod windows_system;
#[cfg(windows)]
pub mod windows_voice;
#[cfg(windows)]
pub mod windows_window;
#[cfg(windows)]
pub use {windows_audio::*, windows_system::*};

#[cfg(not(windows))]
mod other_audio;
#[cfg(not(windows))]
mod other_system;
#[cfg(not(windows))]
pub use {other_audio::*, other_system::*};

pub mod fixture;

/// Whether the sound this computer plays can be recorded. Windows only so far.
pub const SYSTEM_SOUND: bool = cfg!(windows);

pub const NAME: &str = if cfg!(windows) {
    "Windows"
} else if cfg!(target_os = "macos") {
    "macOS"
} else {
    "your system"
};

/// Where AI keys are kept.
pub const VAULT: &str = if cfg!(windows) {
    "Windows Credential Manager"
} else if cfg!(target_os = "macos") {
    "the macOS Keychain"
} else {
    "your system's password store"
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDevice {
    pub id: String,
    pub name: String,
    pub default: bool,
}

pub enum Input {
    /// None follows the system's default.
    Microphone(Option<String>),
    /// What this computer plays, without Minutelark's own sound.
    System,
    /// Only the sound made by this process. Used to test capture safely.
    OwnProcess,
}

impl Input {
    pub fn name(&self) -> &'static str {
        match self {
            Input::Microphone(_) => "the microphone",
            _ => "system audio",
        }
    }
}

static RESOURCES: OnceLock<PathBuf> = OnceLock::new();

/// Set once at start-up. Each kind of installer puts bundled files elsewhere.
pub fn set_resources(dir: PathBuf) {
    let _ = RESOURCES.set(dir);
}

/// The folder with `voices` and `notices`.
pub fn resources() -> PathBuf {
    if cfg!(debug_assertions) {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    }
    RESOURCES.get().cloned().unwrap_or_default()
}
