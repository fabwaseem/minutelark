// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Thin wrappers the window can call. Validation and work live elsewhere.
pub mod ai;
pub mod files;
pub mod library;
pub mod record;
pub mod settings;
pub mod speech;

use std::sync::Arc;

pub type State<'a> = tauri::State<'a, Arc<crate::app::App>>;
