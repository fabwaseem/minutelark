// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Streams meeting audio to the player. Both tracks are mixed on the fly into
//! one virtual WAV file, so they can never drift apart during playback.
use std::path::PathBuf;

use tauri::http::{Request, Response, StatusCode, header};

use super::App;
use crate::core::audio::RATE;
use crate::core::audio::wav::{HEADER_LEN, WavReader};
use crate::db::check_id;

const MAX_CHUNK: u64 = 1 << 20;

/// `/<meeting id>/<mask>` where bit 0 is You and bit 1 is Others.
fn parse(app: &App, path: &str) -> Option<Vec<PathBuf>> {
    let mut it = path.trim_matches('/').split('/');
    let (id, mask) = (it.next()?, it.next()?.parse::<u8>().ok()?);
    check_id(id).ok()?;
    if it.next().is_some() {
        return None;
    }
    let all = app.tracks(id);
    let chosen: Vec<PathBuf> = all.iter().filter(|(t, _)| mask & (1 << t) != 0).map(|(_, p)| p.clone()).collect();
    (!chosen.is_empty()).then_some(chosen)
}

pub fn range(h: Option<&str>, total: u64) -> Option<(u64, u64)> {
    let Some(h) = h else { return Some((0, total.saturating_sub(1))) };
    let (a, b) = h.strip_prefix("bytes=")?.split(',').next()?.split_once('-')?;
    let (start, end) = match (a.trim().parse::<u64>(), b.trim().parse::<u64>()) {
        (Ok(a), Ok(b)) => (a, b.min(total.checked_sub(1)?)),
        (Ok(a), Err(_)) => (a, total.checked_sub(1)?),
        (Err(_), Ok(n)) => (total.saturating_sub(n), total.checked_sub(1)?),
        _ => return None,
    };
    (start <= end && start < total).then_some((start, end))
}

fn wav_header(samples: u64) -> Vec<u8> {
    let data = (samples * 2) as u32;
    let mut h = Vec::with_capacity(44);
    h.extend(b"RIFF");
    h.extend((data + 36).to_le_bytes());
    h.extend(b"WAVEfmt ");
    h.extend(16u32.to_le_bytes());
    h.extend(1u16.to_le_bytes());
    h.extend(1u16.to_le_bytes());
    h.extend(RATE.to_le_bytes());
    h.extend((RATE * 2).to_le_bytes());
    h.extend(2u16.to_le_bytes());
    h.extend(16u16.to_le_bytes());
    h.extend(b"data");
    h.extend(data.to_le_bytes());
    h
}

/// The bytes, their first and last position, and the size of the whole file.
type Part = (Vec<u8>, u64, u64, u64);

fn body(paths: &[PathBuf], header: Option<&str>) -> std::io::Result<Option<Part>> {
    let mut readers = paths.iter().map(|p| WavReader::open(p)).collect::<std::io::Result<Vec<_>>>()?;
    let samples = readers.iter().map(WavReader::len).max().unwrap_or(0);
    let total = HEADER_LEN + samples * 2;
    let Some((start, end)) = range(header, total) else { return Ok(None) };
    let end = end.min(start + MAX_CHUNK - 1);
    let mut out = Vec::with_capacity((end - start + 1) as usize);
    if start < HEADER_LEN {
        let h = wav_header(samples);
        out.extend_from_slice(&h[start as usize..=(end.min(HEADER_LEN - 1)) as usize]);
    }
    if end >= HEADER_LEN {
        let from = start.max(HEADER_LEN) - HEADER_LEN;
        let to = end - HEADER_LEN;
        let first = from / 2;
        let count = (to / 2 - first + 1) as usize;
        let mut mix = vec![0i32; count];
        for r in &mut readers {
            for (m, s) in mix.iter_mut().zip(r.read_at(first, count)?) {
                *m += i32::from(s);
            }
        }
        let bytes: Vec<u8> = mix
            .into_iter()
            .flat_map(|m| (m.clamp(-32768, 32767) as i16).to_le_bytes())
            .collect();
        let skip = (from - first * 2) as usize;
        out.extend_from_slice(&bytes[skip..skip + (to - from + 1) as usize]);
    }
    Ok(Some((out, start, end, total)))
}

pub fn respond(app: &App, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let empty = |s: StatusCode| Response::builder().status(s).body(Vec::new()).unwrap_or_default();
    let Some(paths) = parse(app, req.uri().path()) else {
        return empty(StatusCode::NOT_FOUND);
    };
    // WebKitGTK cannot play from here, so there the page collects the parts itself.
    let from = req.uri().query().and_then(|q| q.strip_prefix("from=")).and_then(|n| n.parse::<u64>().ok()).map(|n| format!("bytes={n}-"));
    let wanted = from.as_deref().or_else(|| req.headers().get(header::RANGE).and_then(|h| h.to_str().ok()));
    match body(&paths, wanted) {
        Ok(Some((bytes, ..))) if from.is_some() => Response::builder()
            .header(header::CONTENT_TYPE, "audio/wav")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "tauri://localhost")
            .header(header::CACHE_CONTROL, "no-store")
            .body(bytes)
            .unwrap_or_default(),
        Ok(Some((bytes, start, end, total))) => Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, "audio/wav")
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
            .header(header::CONTENT_LENGTH, bytes.len())
            .header(header::CACHE_CONTROL, "no-store")
            .body(bytes)
            .unwrap_or_default(),
        Ok(None) => Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "tauri://localhost")
            .body(Vec::new())
            .unwrap_or_default(),
        Err(e) => {
            tracing::warn!(error = %e, "audio stream");
            empty(StatusCode::INTERNAL_SERVER_ERROR)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::audio::wav::WavWriter;

    #[test]
    fn any_byte_range_matches_the_whole_mixed_file() {
        let dir = tempfile::tempdir().unwrap();
        let mut paths = Vec::new();
        for (n, len) in [(0i16, 1000usize), (1, 700)] {
            let p = dir.path().join(format!("{n}.wav"));
            let mut w = WavWriter::create(&p).unwrap();
            w.write(&(0..len).map(|i| i as i16 * 20 * (n + 1)).collect::<Vec<_>>()).unwrap();
            w.finish().unwrap();
            paths.push(p);
        }
        let (all, _, _, total) = body(&paths, None).unwrap().unwrap();
        assert_eq!(all.len() as u64, total);
        assert_eq!(i16::from_le_bytes([all[44 + 200], all[45 + 200]]), 100 * 60);
        for (a, b) in [(0, 10), (30, 60), (44, 45), (45, 46), (101, 1500), (2000, 2043)] {
            let (part, ..) = body(&paths, Some(&format!("bytes={a}-{b}"))).unwrap().unwrap();
            assert_eq!(part, all[a..=b], "{a}-{b}");
        }
        assert!(body(&paths, Some("bytes=9999-")).unwrap().is_none());
        assert_eq!(range(Some("bytes=-10"), 100), Some((90, 99)));
    }
}
