// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! How well voices are told apart, on a real meeting with a published transcript
//! (AMI corpus, CC BY 4.0). Set MINUTELARK_AMI to a folder with `<meeting>.wav`
//! and the unpacked annotations in `ann/`.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

use minutelark_lib::core::audio::{import, vad::Vad, wav};
use minutelark_lib::core::speech::lines::Word;
use minutelark_lib::core::speech::voices::{self, Tuning};

fn attr(row: &str, name: &str) -> Option<i64> {
    let v = row.split(&format!("{name}=\"")).nth(1)?.split('"').next()?;
    v.parse::<f64>().ok().map(|s| (s * 1000.0) as i64)
}

#[test]
fn tells_real_voices_apart() {
    let Some(dir) = std::env::var_os("MINUTELARK_AMI").map(PathBuf::from) else {
        eprintln!("skipped: MINUTELARK_AMI is not set");
        return;
    };
    for f in std::fs::read_dir(&dir).unwrap().flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "wav")) {
        let name = f.file_stem().unwrap().to_string_lossy().into_owned();
        let mut truth: Vec<(char, Word)> = Vec::new();
        for who in 'A'..='E' {
            let Ok(raw) = std::fs::read(dir.join(format!("ann/words/{name}.{who}.words.xml"))) else { continue };
            let xml = String::from_utf8_lossy(&raw).into_owned();
            for row in xml.lines().filter(|r| r.contains("<w ") && !r.contains("punc=")) {
                if let (Some(s), Some(e)) = (attr(row, "starttime"), attr(row, "endtime")) {
                    let t = row.split('>').nth(1).and_then(|t| t.split('<').next()).unwrap_or_default().to_owned();
                    truth.push((who, Word { t, s, e, p: 1.0 }));
                }
            }
        }
        truth.sort_by_key(|(_, w)| w.s);
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("a.wav");
        let n = import::decode(&f, &path, &AtomicBool::new(false), |_| {}).unwrap();
        let mut r = wav::WavReader::open(&path).unwrap();
        let all: Vec<f32> = r.read_at(0, n as usize).unwrap().into_iter().map(wav::to_f32).collect();
                let people: Vec<char> = {
            let mut p: Vec<char> = truth.iter().map(|t| t.0).collect();
            p.sort_unstable();
            p.dedup();
            p
        };
        // Everyone, then each person alone, then two people: a call can have any of these.
        let mut casts = vec![people.clone()];
        casts.extend(people.iter().map(|p| vec![*p]));
        casts.extend(people.windows(2).map(<[char]>::to_vec));
        for cast in casts {
            let heard: Vec<&(char, Word)> = truth.iter().filter(|t| cast.contains(&t.0)).collect();
            let mut quiet = vec![0f32; all.len()];
            for (_, w) in heard.iter().filter(|(who, w)| !truth.iter().any(|(o, x)| o != who && !cast.contains(o) && x.s < w.e && w.s < x.e)) {
                let (a, b) = ((w.s * 16) as usize, ((w.e * 16) as usize).min(all.len()));
                if a < b {
                    quiet[a..b].copy_from_slice(&all[a..b]);
                }
            }
            let mut v = Vad::default();
            let mut speech = v.push(&quiet);
            speech.extend(v.finish());
            let (audio, map) = voices::joined(&speech, |at, len| Ok(quiet[at as usize..at as usize + len].to_vec())).unwrap();
            let words: Vec<Word> = heard.iter().map(|t| t.1.clone()).collect();
            let tries: Vec<(Option<usize>, f32)> = std::env::var("MINUTELARK_THRESHOLDS")
                .map_or_else(|_| vec![(None, Tuning::default().threshold)], |t| t.split(',').map(|x| (None, x.parse().unwrap())).collect());
            for (count, threshold) in tries.into_iter().chain([(Some(cast.len()), 0.5)]) {
                let begun = std::time::Instant::now();
                let turns = voices::turns(&voices::dir(), &audio, &map, count, Tuning { threshold, ..Tuning::default() }, |_| {}).unwrap();
                let took = begun.elapsed().as_secs_f64();
                let got = voices::assign(&words, &turns, if count.is_some() { 0 } else { voices::NOISE_MS });
                let mut pairs: HashMap<(usize, char), usize> = HashMap::new();
                for (g, t) in got.iter().zip(&heard) {
                    *pairs.entry((*g, t.0)).or_default() += 1;
                }
                // Each found voice may stand for one person only.
                let mut ranked: Vec<_> = pairs.into_iter().collect();
                ranked.sort_by_key(|p| std::cmp::Reverse(p.1));
                let (mut used_v, mut used_p, mut right) = (vec![], vec![], 0);
                for ((g, who), n) in ranked {
                    if !used_v.contains(&g) && !used_p.contains(&who) {
                        used_v.push(g);
                        used_p.push(who);
                        right += n;
                    }
                }
                println!(
                    "{name} {cast:?} {:.1} min speech, {}: {} voices, {:.1}% of {} words right, {took:.0} s",
                    audio.len() as f64 / 960_000.0,
                    count.map_or(format!("auto {threshold}"), |c| format!("told {c}")),
                    got.iter().max().map_or(0, |m| m + 1), right as f64 / words.len() as f64 * 100.0, words.len()
                );
            }
        }
    }
}
