// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Prints what the rules find in real transcripts, to be judged by a person.
//! Set MINUTELARK_TALK to a folder of `who<TAB>text` files.
use minutelark_lib::core::promises::{Said, read};

#[test]
fn lists_what_real_people_promised() {
    let Some(dir) = std::env::var_os("MINUTELARK_TALK") else {
        eprintln!("skipped: MINUTELARK_TALK is not set");
        return;
    };
    for f in std::fs::read_dir(dir).unwrap().flatten() {
        let text = std::fs::read_to_string(f.path()).unwrap();
        let ids: Vec<String> = (0..text.lines().count()).map(|i| i.to_string()).collect();
        let lines: Vec<Said> = text.lines().zip(&ids).filter_map(|(l, id)| l.split_once('\t').map(|(who, text)| Said { id, who, text })).collect();
        let found = read(&lines, chrono::NaiveDate::from_ymd_opt(2026, 3, 3).unwrap());
        println!("== {} {} lines, {} found", f.file_name().to_string_lossy(), lines.len(), found.len());
        for p in found {
            println!("{} | {} | {} | {:?} | {}", p.section, p.owner.unwrap_or_default(), p.text, p.due, p.line_ids.join(","));
        }
    }
}
