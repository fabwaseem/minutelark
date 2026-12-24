// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Preferences, and where the library lives.
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::core::ai::AiConfig;
use crate::core::models::{self, Model};
use crate::error::Result;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// "system", "light" or "dark".
    pub theme: String,
    /// "auto" or a language code such as "en".
    pub language: String,
    pub draft_model: Option<String>,
    pub final_model: Option<String>,
    pub mic_id: Option<String>,
    pub record_mic: bool,
    pub record_system: bool,
    pub auto_transcribe: bool,
    /// Tell the people on the far side apart after transcribing.
    pub tell_apart: bool,
    /// List promises and decisions after transcribing.
    pub find_promises: bool,
    pub consent_text: String,
    pub template_id: String,
    pub ai: Option<AiConfig>,
    pub text_size: f32,
    pub onboarded: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            language: "en".into(),
            draft_model: None,
            final_model: None,
            mic_id: None,
            record_mic: true,
            record_system: crate::platform::SYSTEM_SOUND,
            auto_transcribe: true,
            tell_apart: true,
            find_promises: true,
            consent_text: "I'd like to record this so I can take better notes. The recording stays on my computer. Is that OK with everyone?".into(),
            template_id: crate::db::store::GENERAL.into(),
            ai: None,
            text_size: 15.5,
            onboarded: false,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Draft,
    Final,
}

impl Settings {
    /// The chosen model if it is installed and speaks the language, otherwise
    /// the best installed one that does.
    pub fn model(&self, dir: &Path, role: Role) -> Option<&'static Model> {
        let fits = |m: &Model| models::installed(dir, m) && (self.language == "en" || !m.english_only);
        let chosen = match role {
            Role::Draft => &self.draft_model,
            Role::Final => &self.final_model,
        };
        if let Some(m) = chosen.as_deref().and_then(|id| models::find(id).ok()).filter(|m| fits(m)) {
            return Some(m);
        }
        let mut all: Vec<&Model> = models::MODELS.iter().filter(|m| fits(m)).collect();
        // Smallest first; English-only wins a tie in size class.
        all.sort_by_key(|m| (m.bytes / 10_000_000, !m.english_only));
        match role {
            Role::Draft => all.first().copied(),
            Role::Final => all
                .iter()
                .rev()
                .find(|m| self.language != "en" || m.english_only || m.id == "large-v3-turbo")
                .or(all.last())
                .copied(),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Location {
    path: PathBuf,
}

/// The data folder, honouring a move the user made. `config` is a fixed folder.
pub fn data_root(config: &Path, default: &Path) -> PathBuf {
    if let Some(p) = std::env::var_os("MINUTELARK_DATA_DIR") {
        return p.into();
    }
    std::fs::read(config.join("location.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Location>(&b).ok())
        .map_or_else(|| default.to_path_buf(), |l| l.path)
}

pub fn set_data_root(config: &Path, path: &Path) -> Result<()> {
    std::fs::create_dir_all(config)?;
    std::fs::write(config.join("location.json"), serde_json::to_vec(&Location { path: path.to_path_buf() })?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_models_that_fit_the_language() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Settings::default();
        assert!(s.model(dir.path(), Role::Draft).is_none());
        for id in ["base.en", "small.en", "base"] {
            let m = models::find(id).unwrap();
            std::fs::File::create(models::path(dir.path(), m)).unwrap().set_len(m.bytes).unwrap();
        }
        let ids = |s: &Settings| {
            [Role::Draft, Role::Final].map(|r| s.model(dir.path(), r).map(|m| m.id))
        };
        assert_eq!(ids(&s), [Some("base.en"), Some("small.en")]);
        s.language = "de".into();
        assert_eq!(ids(&s), [Some("base"), Some("base")]);
        s.final_model = Some("small.en".into());
        assert_eq!(ids(&s)[1], Some("base"), "an English model is not used for German");
        s.language = "en".into();
        s.draft_model = Some("small.en".into());
        assert_eq!(ids(&s)[0], Some("small.en"));
    }
}
