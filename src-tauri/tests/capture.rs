// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Checks the real Windows capture path without hearing anything private: this
//! process plays a very quiet tone and captures only its own sound.
//! Run on purpose: cargo test --test capture -- --ignored
#![cfg(windows)]
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use minutelark_lib::core::audio::recorder::{Recorder, TrackInput};
use minutelark_lib::core::audio::wav::WavReader;
use minutelark_lib::platform::{Input, clock, source};

#[test]
#[ignore = "plays an inaudible tone on the default output"]
fn captures_only_our_own_tone() {
    let stop = Arc::new(AtomicBool::new(false));
    let s2 = stop.clone();
    let player = std::thread::spawn(move || {
        use wasapi::*;
        let _ = initialize_mta();
        let mut c = DeviceEnumerator::new().unwrap().get_default_device(Direction::Render).unwrap().get_iaudioclient().unwrap();
        let f = WaveFormat::new(32, 32, SampleType::Float, 48_000, 2, None);
        c.initialize_client(&f, Direction::Render, StreamMode::PollingShared { autoconvert: true, buffer_duration_hns: 2_000_000 }, None).unwrap();
        let r = c.get_audiorenderclient().unwrap();
        let mut n = 0u64;
        c.start_stream().unwrap();
        while !s2.load(Ordering::SeqCst) {
            let space = c.get_available_space_in_frames().unwrap() as usize;
            let mut b = Vec::with_capacity(space * 8);
            for _ in 0..space {
                // 440 Hz at -66 dB, on for one second and off for one second.
                let on = (n / 48_000).is_multiple_of(2);
                let v = if on { (n as f32 * 440.0 * std::f32::consts::TAU / 48_000.0).sin() * 0.0005 } else { 0.0 };
                b.extend(v.to_le_bytes());
                b.extend(v.to_le_bytes());
                n += 1;
            }
            r.write_to_device(&b, None).unwrap();
            std::thread::sleep(Duration::from_millis(30));
        }
    });
    let dir = tempfile::tempdir().unwrap();
    let (a, b) = (dir.path().join("a.wav"), dir.path().join("b.wav"));
    let rec = Recorder::start(
        vec![
            TrackInput { path: a.clone(), source: Some(source(Input::OwnProcess, clock()).unwrap()) },
            TrackInput { path: b.clone(), source: None },
        ],
        clock(),
        Box::new(|_, _| {}),
        Arc::new(|e| if !matches!(e, minutelark_lib::core::audio::recorder::Event::Level { .. }) { println!("{e:?}") }),
    )
    .unwrap();
    std::thread::sleep(Duration::from_secs(8));
    let ms = rec.stop().unwrap();
    stop.store(true, Ordering::SeqCst);
    player.join().unwrap();
    let mut r = WavReader::open(&a).unwrap();
    let all = r.read_at(0, r.len() as usize).unwrap();
    let loud: Vec<bool> = all.chunks(1600).map(|c| c.iter().any(|s| s.abs() > 5)).collect();
    println!("{ms} ms, {}", loud.iter().map(|l| if *l { '#' } else { '.' }).collect::<String>());
    let on = loud.iter().filter(|l| **l).count() as f32 / loud.len() as f32;
    assert!((0.3..0.75).contains(&on), "tone present {on}");
    assert!((ms - 8000).abs() < 250);
}
