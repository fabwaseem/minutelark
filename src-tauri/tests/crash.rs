// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Kills a process in the middle of recording and checks what survives.
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use minutelark_lib::core::audio::recorder::{Recorder, TrackInput};
use minutelark_lib::core::audio::source::{Capture, Packet, Source};
use minutelark_lib::core::audio::wav::{WavReader, recover};
use minutelark_lib::error::Result;
use minutelark_lib::platform::clock;

/// Each sample encodes its own time, so gaps and shifts are detectable.
struct Ramp(i64);
impl Source for Ramp {
    fn open(&mut self) -> Result<Box<dyn Capture>> {
        Ok(Box::new(RampCapture { next: clock()(), start: self.0 }))
    }
}
struct RampCapture {
    next: i64,
    start: i64,
}
impl Capture for RampCapture {
    fn read(&mut self, _: Duration) -> Result<Option<Packet>> {
        let wait = self.next + 10_000_000 - clock()();
        if wait > 0 {
            std::thread::sleep(Duration::from_nanos(wait as u64));
        }
        let at = self.next;
        self.next += 10_000_000;
        let frames = (0..160)
            .map(|i| {
                let t = (at - self.start) as f64 / 1e9 + f64::from(i) / 16_000.0;
                (t / 20.0) as f32
            })
            .collect();
        Ok(Some(Packet { at_ns: at, rate: 16_000, frames }))
    }
}

fn child(dir: &Path) {
    let c = clock();
    let start = c();
    let track = |n: &str| TrackInput {
        path: dir.join(n),
        source: Some(Box::new(Ramp(start)) as Box<dyn Source>),
    };
    let _r = Recorder::start(vec![track("you.wav"), track("others.wav")], c, Box::new(|_, _| {}), Arc::new(|_| {})).unwrap();
    println!("ready");
    std::thread::sleep(Duration::from_secs(60));
}

#[test]
fn killed_mid_recording_keeps_both_tracks() {
    if let Ok(dir) = std::env::var("MINUTELARK_CRASH_DIR") {
        child(Path::new(&dir));
        return;
    }
    std::thread::scope(|s| {
        for ms in [900u64, 3300, 5150, 7777] {
            s.spawn(move || {
                let dir = tempfile::tempdir().unwrap();
                let begun = Instant::now();
                let mut p = Command::new(std::env::current_exe().unwrap())
                    .args(["killed_mid_recording_keeps_both_tracks", "--exact", "--nocapture"])
                    .env("MINUTELARK_CRASH_DIR", dir.path())
                    .stdout(Stdio::null())
                    .spawn()
                    .unwrap();
                let file = dir.path().join("others.wav");
                while !file.exists() && begun.elapsed() < Duration::from_secs(20) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                let recording = Instant::now();
                std::thread::sleep(Duration::from_millis(ms));
                p.kill().unwrap(); // TerminateProcess: no destructors, no flush
                let ran = recording.elapsed().as_secs_f64();
                p.wait().unwrap();
                // The source's clock starts a moment before the files exist, so
                // both tracks share one small constant offset.
                let mut offset = None;
                for name in ["you.wav", "others.wav"] {
                    let path = dir.path().join(name);
                    let n = recover(&path).unwrap();
                    let secs = n as f64 / 16_000.0;
                    assert!(ran - secs < 0.4, "{name}: ran {ran:.2}s, kept {secs:.2}s");
                    let all = WavReader::open(&path).unwrap().read_at(0, n as usize).unwrap();
                    // Skip the first moments while the source settles.
                    for i in (4000..all.len()).step_by(500) {
                        let t = f64::from(all[i]) / 32767.0 * 20.0;
                        let want = i as f64 / 16_000.0;
                        let first = *offset.get_or_insert(t - want);
                        assert!((0.0..0.5).contains(&first), "starts {first:.2}s late");
                        assert!((t - want - first).abs() < 0.005, "{name} at {want:.2}s holds {t:.3}s, offset {first:.3}s");
                    }
                }
            });
        }
    });
}
