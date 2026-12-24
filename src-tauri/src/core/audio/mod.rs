// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Audio capture core: alignment, resampling and crash-safe files.
pub mod align;
pub mod import;
pub mod peaks;
pub mod recorder;
pub mod resample;
pub mod source;
pub mod timeline;
pub mod vad;
pub mod wav;

/// All stored audio is 16 kHz mono, which is what the speech models use.
pub const RATE: u32 = 16_000;

pub fn samples_to_ms(samples: u64) -> i64 {
    (samples * 1000 / u64::from(RATE)) as i64
}

pub fn ms_to_samples(ms: i64) -> u64 {
    ms.max(0) as u64 * u64::from(RATE) / 1000
}
