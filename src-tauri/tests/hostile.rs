// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Damaged and hostile media files must give an error, never a crash or a hang.
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use minutelark_lib::core::audio::import::import;

#[test]
fn damaged_media_never_crashes_or_hangs() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.fixtures/formats");
    let Ok(files) = std::fs::read_dir(dir) else {
        eprintln!("skipped: make .fixtures/formats with scripts/make-formats.sh");
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let (mut tried, mut refused) = (0, 0);
    let mut seed = 0x9E37_79B9_u64;
    let mut next = move |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n.max(1) as u64) as usize
    };
    for f in files.flatten() {
        let good = std::fs::read(f.path()).unwrap();
        let mut broken = vec![good[..good.len() / 3].to_vec(), good[..64.min(good.len())].to_vec(), Vec::new()];
        for round in 0..6 {
            let mut b = good.clone();
            // The first rounds damage the header, where lengths and counts are.
            let reach = if round < 4 { 400.min(b.len()) } else { b.len() };
            for _ in 0..24 {
                b[next(reach)] = [0, 0xFF, 0x7F, 0x80][next(4)];
            }
            broken.push(b);
        }
        for (i, b) in broken.into_iter().enumerate() {
            let src = tmp.path().join(format!("{i}-{}", f.file_name().to_string_lossy()));
            std::fs::write(&src, b).unwrap();
            let begun = Instant::now();
            let out = import(&src, &tmp.path().join("out.wav"), &AtomicBool::new(false), |_| {});
            assert!(begun.elapsed() < Duration::from_secs(60), "{} hung", src.display());
            tried += 1;
            refused += usize::from(out.is_err());
        }
    }
    println!("{tried} damaged files, {refused} refused, none crashed");
}
