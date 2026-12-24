// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use chrono::{Local, TimeZone};
use serde::Serialize;

use super::State;
use crate::app::lock;
use crate::core::ai::{self, AiConfig, Provider};
use crate::db::account::{Account, With};
use crate::db::library::{MeetingPatch, Point};
use crate::db::store::Template;
use crate::error::{AppError, Result};

const SERVICE: &str = if cfg!(debug_assertions) { "Minutelark (development)" } else { "Minutelark" };

fn vault(p: Provider) -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, &format!("ai-{}", p.key_name())).map_err(|e| vault_error(&e))
}

fn vault_error(e: &keyring::Error) -> AppError {
    tracing::error!(error = %e, "credential manager");
    AppError::new("vault", format!("{} could not be used.", crate::platform::VAULT), "Unlock it or restart the computer, then try again.")
}

fn key(p: Provider) -> Result<Option<String>> {
    match vault(p)?.get_password() {
        Ok(k) => Ok(Some(k)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(vault_error(&e)),
    }
}

#[tauri::command(async)]
pub fn has_ai_key(provider: Provider) -> Result<bool> {
    Ok(key(provider)?.is_some())
}

/// An empty key removes the saved one.
#[tauri::command(async)]
pub fn set_ai_key(provider: Provider, key: &str) -> Result<()> {
    let key = key.trim();
    let entry = vault(provider)?;
    let r = if key.is_empty() { entry.delete_credential() } else { entry.set_password(key) };
    match r {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(vault_error(&e)),
    }
}

/// Also serves as the connection test.
#[tauri::command]
pub async fn list_ai_models(config: AiConfig) -> Result<Vec<String>> {
    let k = key(config.provider)?;
    if config.provider.needs_key() && k.is_none() {
        return Err(AppError::new("ai_key", "Add your API key first.", format!("It is stored in {}, not in a file.", crate::platform::VAULT)));
    }
    ai::list_models(&config, k.as_deref()).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summarised {
    /// What the summary replaced, so it can be undone.
    previous: Vec<Point>,
    title: Option<String>,
}

#[tauri::command]
pub async fn summarise(app: State<'_>, id: String, template_id: String) -> Result<Summarised> {
    let config = app.settings()?.ai.filter(|c| !c.model.is_empty()).ok_or_else(|| {
        AppError::new("ai_off", "Choose an AI provider first.", "Open Settings, AI. Everything else works without one.")
    })?;
    let template = app.db.templates()?.into_iter().find(|t| t.id == template_id).ok_or_else(|| AppError::not_found("template"))?;
    let m = app.db.full(&id)?;
    if m.lines.is_empty() {
        return Err(AppError::new("no_transcript", "There is no transcript to summarise yet.", "Transcribe the meeting first."));
    }
    let k = key(config.provider)?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    // A second request replaces the first.
    *lock(&app.ai_cancel) = Some(tx);
    let mut s = tokio::select! {
        r = ai::summarise(&config, k.as_deref(), &m, &template) => r?,
        _ = rx => return Err(AppError::cancelled()),
    };
    let day = Local.timestamp_millis_opt(m.meeting.started_at).single().unwrap_or_else(Local::now).date_naive();
    for p in s.points.iter_mut().filter(|p| p.kind == "action") {
        p.due = crate::core::promises::due(&p.text, day).map(|d| d.to_string());
    }
    app.db.replace_points(&id, &s.points)?;
    app.db.patch_meeting(&id, &MeetingPatch { template_id: Some(Some(template_id)), ..Default::default() })?;
    // Only replaces a title nobody chose.
    let title = s.title.filter(|_| m.meeting.title.starts_with("Meeting on "));
    if let Some(t) = &title {
        app.db.patch_meeting(&id, &MeetingPatch { title: Some(t.clone()), ..Default::default() })?;
    }
    Ok(Summarised { previous: m.points, title })
}

/// Adds what the rules find to the summary. No AI is involved.
#[tauri::command(async)]
pub fn find_promises(app: State, id: &str) -> Result<Summarised> {
    let previous = app.db.full(id)?.points;
    let found = app.promises(id)?;
    if !found.is_empty() {
        app.db.replace_points(id, &previous.iter().cloned().chain(found).collect::<Vec<_>>())?;
    }
    Ok(Summarised { previous, title: None })
}

#[tauri::command(async)]
pub fn get_account(app: State, with: With) -> Result<Account> {
    app.db.account(&with)
}

#[tauri::command(async)]
pub fn cancel_summary(app: State) -> Result<()> {
    lock(&app.ai_cancel).take();
    Ok(())
}

#[tauri::command(async)]
pub fn restore_points(app: State, id: &str, points: Vec<Point>) -> Result<()> {
    app.db.replace_points(id, &points)
}

#[tauri::command(async)]
pub fn list_templates(app: State) -> Result<Vec<Template>> {
    app.db.templates()
}

#[tauri::command(async)]
pub fn save_template(app: State, template: Template) -> Result<String> {
    app.db.save_template(&template)
}

#[tauri::command(async)]
pub fn delete_template(app: State, id: &str) -> Result<()> {
    app.db.delete_template(id)
}
