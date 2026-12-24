// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Tells the voices on one track apart, on this computer. Uses sherpa-onnx with
//! a pyannote model that finds turns and a WeSpeaker model that compares voices.
//! The library loads only when needed: without it, lines keep one speaker.
use std::ffi::{CString, c_char, c_void};
use std::path::{Path, PathBuf};

use libloading::Library;

use super::lines::{Draft, Word};
use crate::core::audio::RATE;
use crate::core::audio::vad::Utterance;
use crate::error::{AppError, Result};

/// One stretch of speech by one voice, in milliseconds of the track.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Turn {
    pub start: i64,
    pub end: i64,
    pub voice: usize,
}

/// The files that ship with the program.
pub fn dir() -> PathBuf {
    crate::platform::resources().join("voices")
}

// The structs below mirror sherpa-onnx 2.0.4, whose library ships with the app.
#[repr(C)]
struct Segmentation {
    model: *const c_char,
    window_shift_ratio: f32,
    num_threads: i32,
    debug: i32,
    provider: *const c_char,
}
#[repr(C)]
struct Embedding {
    model: *const c_char,
    num_threads: i32,
    debug: i32,
    provider: *const c_char,
}
#[repr(C)]
struct Clustering {
    num_clusters: i32,
    threshold: f32,
    compute_confidence: i32,
}
#[repr(C)]
struct Config {
    segmentation: Segmentation,
    embedding: Embedding,
    clustering: Clustering,
    min_duration_on: f32,
    min_duration_off: f32,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Segment {
    start: f32,
    end: f32,
    speaker: i32,
    confidence: f32,
}

type Progress = unsafe extern "C" fn(i32, i32, *mut c_void) -> i32;

unsafe extern "C" fn progress<F: FnMut(f32)>(done: i32, total: i32, arg: *mut c_void) -> i32 {
    // SAFETY: `arg` is the closure passed below, and the call is synchronous.
    unsafe { (*arg.cast::<F>())(done as f32 / total.max(1) as f32) };
    0
}

#[derive(Debug, Clone, Copy)]
pub struct Tuning {
    pub threshold: f32,
    pub shift: f32,
    pub threads: i32,
}

/// 0.9 kept one person as one voice in every test on real meetings. Lower
/// values invent people.
impl Default for Tuning {
    fn default() -> Self {
        Self { threshold: 0.9, shift: 0.1, threads: 4 }
    }
}

fn failed(what: &'static str) -> AppError {
    tracing::warn!(what, "voices");
    AppError::new("voices", "The voices could not be told apart.", "The transcript is complete. You can still name each line by hand.")
}

/// Silence kept between two joined stretches of speech.
const GAP: usize = RATE as usize / 4;

/// Where each stretch starts in the joined audio, and in the track.
pub type Starts = Vec<(usize, u64)>;

/// Joins the speech of a track, so long silences cost neither time nor memory.
/// Returns the audio and, for each stretch, where it starts in it and in the track.
pub fn joined(speech: &[Utterance], mut read: impl FnMut(u64, usize) -> Result<Vec<f32>>) -> Result<(Vec<f32>, Starts)> {
    let mut audio = Vec::new();
    let mut map = Starts::new();
    for u in speech {
        map.push((audio.len(), u.start));
        audio.extend(read(u.start, (u.end - u.start) as usize)?);
        audio.extend(std::iter::repeat_n(0.0, GAP));
    }
    Ok((audio, map))
}

/// Finds who speaks when. `count` is the number of voices if it is known.
pub fn turns(dir: &Path, audio: &[f32], map: &[(usize, u64)], count: Option<usize>, t: Tuning, mut on: impl FnMut(f32)) -> Result<Vec<Turn>> {
    let Ok(len) = i32::try_from(audio.len()) else { return Err(failed("too long")) };
    let c = |name: &str| CString::new(dir.join(name).to_string_lossy().as_bytes()).map_err(|_| failed("path"));
    let (seg, emb, cpu) = (c("segmentation.onnx")?, c("speaker.onnx")?, CString::new("cpu").map_err(|_| failed("path"))?);
    for f in ["segmentation.onnx", "speaker.onnx"] {
        if !dir.join(f).is_file() {
            return Err(failed("model missing"));
        }
    }
    let config = Config {
        segmentation: Segmentation { model: seg.as_ptr(), window_shift_ratio: t.shift, num_threads: t.threads, debug: 0, provider: cpu.as_ptr() },
        embedding: Embedding { model: emb.as_ptr(), num_threads: t.threads, debug: 0, provider: cpu.as_ptr() },
        clustering: Clustering { num_clusters: count.map_or(-1, |n| n as i32), threshold: t.threshold, compute_confidence: 0 },
        min_duration_on: 0.3,
        min_duration_off: 0.5,
    };
    // SAFETY: the signatures match the header of the shipped version, every
    // pointer outlives its call, and each object is freed exactly once.
    let found = unsafe {
        // Windows has its own older onnxruntime.dll. Loading ours first, by its
        // full path, makes the second library use it.
        let library = |name: &str| Library::new(dir.join(libloading::library_filename(name)));
        let _runtime = library("onnxruntime").map_err(|_| failed("runtime"))?;
        let lib = library("sherpa-onnx-c-api").map_err(|_| failed("library"))?;
        let create = lib.get::<unsafe extern "C" fn(*const Config) -> *const c_void>(b"SherpaOnnxCreateOfflineSpeakerDiarization").map_err(|_| failed("symbol"))?;
        let destroy = lib.get::<unsafe extern "C" fn(*const c_void)>(b"SherpaOnnxDestroyOfflineSpeakerDiarization").map_err(|_| failed("symbol"))?;
        let process = lib.get::<unsafe extern "C" fn(*const c_void, *const f32, i32, Progress, *mut c_void) -> *const c_void>(b"SherpaOnnxOfflineSpeakerDiarizationProcessWithCallback").map_err(|_| failed("symbol"))?;
        let size = lib.get::<unsafe extern "C" fn(*const c_void) -> i32>(b"SherpaOnnxOfflineSpeakerDiarizationResultGetNumSegments").map_err(|_| failed("symbol"))?;
        let sorted = lib.get::<unsafe extern "C" fn(*const c_void) -> *const Segment>(b"SherpaOnnxOfflineSpeakerDiarizationResultSortByStartTime").map_err(|_| failed("symbol"))?;
        let free_segments = lib.get::<unsafe extern "C" fn(*const Segment)>(b"SherpaOnnxOfflineSpeakerDiarizationDestroySegment").map_err(|_| failed("symbol"))?;
        let free_result = lib.get::<unsafe extern "C" fn(*const c_void)>(b"SherpaOnnxOfflineSpeakerDiarizationDestroyResult").map_err(|_| failed("symbol"))?;
        let engine = create(&config);
        if engine.is_null() {
            return Err(failed("models"));
        }
        let result = process(engine, audio.as_ptr(), len, call(&on), (&raw mut on).cast());
        let mut found = Vec::new();
        if !result.is_null() {
            let n = size(result).max(0) as usize;
            let p = sorted(result);
            if !p.is_null() {
                found.extend_from_slice(std::slice::from_raw_parts(p, n));
                free_segments(p);
            }
            free_result(result);
        }
        destroy(engine);
        found
    };
    let ms = |secs: f32| {
        let at = (f64::from(secs) * f64::from(RATE)) as usize;
        let i = map.partition_point(|m| m.0 <= at).max(1) - 1;
        map.get(i).map_or(0, |(from, track)| ((track + (at - from.min(&at)) as u64) * 1000 / u64::from(RATE)) as i64)
    };
    Ok(found
        .into_iter()
        .map(|s| Turn { start: ms(s.start), end: ms(s.end), voice: s.speaker.max(0) as usize })
        .collect())
}

fn call<F: FnMut(f32)>(_: &F) -> Progress {
    progress::<F>
}

/// Less than this in a whole meeting is a cough or a chair, not a person.
pub const NOISE_MS: i64 = 4000;

/// Which voice says each word. Words between turns go with their neighbour.
fn voice_of(w: &Word, turns: &[Turn]) -> Option<usize> {
    let overlap = |t: &Turn| (t.end.min(w.e) - t.start.max(w.s)).max(0);
    let best = turns.iter().filter(|t| overlap(t) > 0).max_by_key(|t| overlap(t));
    best.or_else(|| turns.iter().min_by_key(|t| (t.start - w.e).max(w.s - t.end))).map(|t| t.voice)
}

/// Gives each word a voice and numbers the voices by first appearance. A voice
/// heard for less than `min_ms` in all is noise and joins its neighbours.
pub fn assign(words: &[Word], turns: &[Turn], min_ms: i64) -> Vec<usize> {
    let mut total: std::collections::HashMap<usize, i64> = std::collections::HashMap::new();
    for t in turns {
        *total.entry(t.voice).or_default() += t.end - t.start;
    }
    let kept: Vec<Turn> = turns.iter().copied().filter(|t| total[&t.voice] >= min_ms).collect();
    let mut raw: Vec<usize> = words.iter().map(|w| voice_of(w, &kept).unwrap_or(0)).collect();
    // One or two words inside another person's sentence are a timing slip.
    let ends = |w: &Word| w.t.ends_with(['.', '?', '!']);
    let mut i = 0;
    while i < raw.len() {
        let mut j = i;
        while j < raw.len() && raw[j] == raw[i] {
            j += 1;
        }
        if i > 0 && j < raw.len() && j - i <= 2 && raw[i - 1] == raw[j] && !(ends(&words[i - 1]) && ends(&words[j - 1])) {
            let v = raw[j];
            raw[i..j].fill(v);
        }
        i = j;
    }
    let mut order: Vec<usize> = Vec::new();
    raw.iter()
        .map(|v| {
            order.iter().position(|o| o == v).unwrap_or_else(|| {
                order.push(*v);
                order.len() - 1
            })
        })
        .collect()
}

/// Splits one track's words where the voice changes, then as usual.
pub fn split(track: usize, words: Vec<Word>, voices: &[usize]) -> Vec<Draft> {
    let mut out = Vec::new();
    let mut run: Vec<Word> = Vec::new();
    let mut now = 0;
    for (w, v) in words.into_iter().zip(voices) {
        if *v != now && !run.is_empty() {
            out.extend(super::lines::split(track, std::mem::take(&mut run)).into_iter().map(|d| Draft { voice: now, ..d }));
        }
        now = *v;
        run.push(w);
    }
    out.extend(super::lines::split(track, run).into_iter().map(|d| Draft { voice: now, ..d }));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> Vec<Word> {
        text.split(' ').enumerate().map(|(i, t)| Word { t: t.into(), s: i as i64 * 1000, e: i as i64 * 1000 + 800, p: 1.0 }).collect()
    }
    fn turn(start: i64, end: i64, voice: usize) -> Turn {
        Turn { start: start * 1000, end: end * 1000, voice }
    }

    #[test]
    fn lines_break_where_the_voice_changes() {
        let w = words("I can send it today. Good, then I will wait for that before I call.");
        let v = assign(&w, &[turn(0, 5, 7), turn(5, 15, 2)], NOISE_MS);
        let d = split(1, w, &v);
        assert_eq!(d.iter().map(|d| (d.voice, d.text())).collect::<Vec<_>>(), [
            (0, "I can send it today.".to_owned()),
            (1, "Good, then I will wait for that before I call.".to_owned())
        ]);
    }

    #[test]
    fn slips_and_noise_are_absorbed() {
        let w = words("We could move the whole launch to March if that helps you.");
        let v = assign(&w, &[turn(0, 4, 0), turn(4, 5, 1), turn(5, 12, 0), turn(30, 32, 1), turn(40, 41, 2)], NOISE_MS);
        assert!(v.iter().all(|x| *x == 0), "{v:?}");
        assert!(assign(&w, &[], 0).iter().all(|x| *x == 0));
    }
}
