// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Waveform overview for the player.
use std::path::Path;

use super::wav::WavReader;
use crate::error::Result;

/// Peak level (0 to 255) in each of `buckets` equal slices of the file.
pub fn peaks(path: &Path, buckets: usize) -> Result<Vec<u8>> {
    let mut r = WavReader::open(path)?;
    let len = r.len();
    let buckets = buckets.clamp(1, 8000);
    let mut out = vec![0u8; buckets];
    let mut at = 0u64;
    while at < len {
        let chunk = r.read_at(at, 1 << 18)?;
        if chunk.is_empty() {
            break;
        }
        // Whole slices at a time: a two-hour file has 115 million samples.
        let mut i = 0;
        while i < chunk.len() {
            let b = ((at + i as u64) * buckets as u64 / len) as usize;
            let next = ((b as u64 + 1) * len).div_ceil(buckets as u64);
            let end = (next.saturating_sub(at) as usize).clamp(i + 1, chunk.len());
            let top = chunk[i..end].iter().fold(0u16, |m, s| m.max(s.unsigned_abs()));
            if let Some(o) = out.get_mut(b) {
                *o = (*o).max((top >> 7).min(255) as u8);
            }
            i = end;
        }
        at += chunk.len() as u64;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::audio::wav::WavWriter;

    #[test]
    fn matches_a_sample_by_sample_count() {
        let dir = tempfile::tempdir().unwrap();
        for (n, buckets) in [(0usize, 7usize), (5, 12), (100, 7), (300_001, 997), (262_144 * 2, 3)] {
            let p = dir.path().join(format!("{n}.wav"));
            let s: Vec<i16> = (0..n).map(|i| ((i * 7919) % 65536) as u16 as i16).collect();
            let mut w = WavWriter::create(&p).unwrap();
            w.write(&s).unwrap();
            w.finish().unwrap();
            let mut want = vec![0u8; buckets];
            for (i, v) in s.iter().enumerate() {
                let b = i * buckets / n;
                want[b] = want[b].max((v.unsigned_abs() >> 7).min(255) as u8);
            }
            assert_eq!(peaks(&p, buckets).unwrap(), want, "{n} samples, {buckets} buckets");
        }
    }
}
