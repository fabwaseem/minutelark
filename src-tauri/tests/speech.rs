// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Accuracy and timing of the real model on synthetic speech. Needs a model:
//! set MINUTELARK_TEST_MODEL to a file such as ggml-small.en-q5_1.bin.
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

use minutelark_lib::core::audio::{import, vad::Vad, wav};
use minutelark_lib::core::speech::engine::{Engine, Options};
use minutelark_lib::core::speech::{lines, pack};

fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn distance(a: &[String], b: &[String]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut prev = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let keep = row[j + 1];
            row[j + 1] = (prev + usize::from(x != y)).min(keep + 1).min(row[j] + 1);
            prev = keep;
        }
    }
    row[b.len()]
}

#[test]
fn transcribes_the_synthetic_meeting() {
    let Ok(model) = std::env::var("MINUTELARK_TEST_MODEL") else {
        eprintln!("skipped: MINUTELARK_TEST_MODEL is not set");
        return;
    };
    let model = PathBuf::from(model);
    let family = model.file_stem().unwrap().to_str().unwrap().trim_start_matches("ggml-").split("-q").next().unwrap().to_owned();
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.fixtures/meeting");
    let truth: serde_json::Value =
        serde_json::from_str(std::fs::read_to_string(dir.join("truth.json")).unwrap().trim_start_matches('\u{feff}')).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let mut engine = Engine::load(&model, &family).unwrap();
    let no = AtomicBool::new(false);
    for (track, name) in ["you", "others"].iter().enumerate() {
        let path = tmp.path().join(format!("{name}.wav"));
        let n = import::decode(&dir.join(format!("{name}.wav")), &path, &no, |_| {}).unwrap();
        let audio: Vec<f32> =
            wav::WavReader::open(&path).unwrap().read_at(0, n as usize).unwrap().into_iter().map(wav::to_f32).collect();
        let mut v = Vad::default();
        let mut u = v.push(&audio);
        u.extend(v.finish());
        let packs = pack::pack(&u);
        let begun = std::time::Instant::now();
        let mut words = Vec::new();
        for p in &packs {
            let a = p.audio(|u| audio[u.start as usize..u.end as usize].to_vec());
            let heard = engine
                .hear(&a, &Options { language: Some("en"), prompt: "", threads: 4, careful: true }, &no)
                .unwrap();
            words.extend(p.words(heard));
        }
        let secs = begun.elapsed().as_secs_f64();
        for d in lines::split(track, words.clone()) {
            println!("[{:>6}] {}", d.start(), d.text());
        }
        let want: Vec<String> = truth["lines"].as_array().unwrap().iter().filter(|l| l["track"] == track)
            .flat_map(|l| l["text"].as_str().unwrap().split(' ').map(norm).collect::<Vec<_>>()).filter(|s| !s.is_empty()).collect();
        let got: Vec<String> = words.iter().map(|w| norm(&w.t)).filter(|s| !s.is_empty()).collect();
        let wer = distance(&want, &got) as f64 / want.len() as f64;
        // Timing: match each heard word to the same true word nearest in time.
        let mut errs: Vec<i64> = words.iter().filter_map(|w| {
            truth["words"].as_array().unwrap().iter()
                .filter(|t| t["track"] == track && norm(t["text"].as_str().unwrap()) == norm(&w.t))
                .map(|t| w.s - t["ms"].as_i64().unwrap()).min_by_key(|d| d.abs())
        }).collect();
        errs.sort_unstable();
        println!("{name}: signed word start error p10 {} ms, median {} ms, p90 {} ms", errs[errs.len() / 10], errs[errs.len() / 2], errs[errs.len() * 9 / 10]);
        errs.iter_mut().for_each(|e| *e = e.abs());
        errs.sort_unstable();
        println!("{name}: WER {:.1}%, {} packs in {secs:.1}s, word start error median {} ms, p90 {} ms",
            wer * 100.0, packs.len(), errs[errs.len() / 2], errs[errs.len() * 9 / 10]);
        assert!(wer < 0.15, "{wer}");
        assert!(errs[errs.len() / 2] < 80 && errs[errs.len() * 9 / 10] < 200);
    }
}
