// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Builds readable transcript lines from timed words.
use serde::{Deserialize, Serialize};

/// A word inside a line. Short names keep the stored JSON small.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Word {
    pub t: String,
    pub s: i64,
    pub e: i64,
    #[serde(default = "sure", skip_serializing_if = "is_sure")]
    pub p: f32,
}

fn sure() -> f32 {
    1.0
}
fn is_sure(p: &f32) -> bool {
    *p >= 0.999
}

#[derive(Debug, Clone, PartialEq)]
pub struct Draft {
    pub track: usize,
    /// Which voice on the track, from 0. Always 0 when voices are not told apart.
    pub voice: usize,
    pub words: Vec<Word>,
}

impl Draft {
    pub fn start(&self) -> i64 {
        self.words.first().map_or(0, |w| w.s)
    }
    pub fn end(&self) -> i64 {
        self.words.last().map_or(0, |w| w.e)
    }
    pub fn text(&self) -> String {
        join(&self.words)
    }
}

pub fn join(words: &[Word]) -> String {
    let mut out = String::new();
    for w in words {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(&w.t);
    }
    out
}

const PAUSE_MS: i64 = 900;
const SOFT_CHARS: usize = 220;
const HARD_CHARS: usize = 420;

fn ends_sentence(w: &str) -> bool {
    w.trim_end_matches(['"', '\'', ')', '”', '’'])
        .ends_with(['.', '?', '!', '。', '？', '！', '…'])
}

/// Splits one track's words where a person would start a new line.
pub fn split(track: usize, words: impl IntoIterator<Item = Word>) -> Vec<Draft> {
    let mut out: Vec<Draft> = Vec::new();
    let mut chars = 0;
    for mut w in words {
        let new = match out.last().and_then(|d| d.words.last()) {
            None => true,
            Some(prev) => {
                let sentence = ends_sentence(&prev.t);
                let gap = w.s - prev.e;
                gap > PAUSE_MS * 2
                    || (gap > PAUSE_MS && sentence)
                    || (sentence && chars > SOFT_CHARS)
                    || chars > HARD_CHARS
            }
        };
        if new {
            // A line never opens with the comma of the sentence before it.
            w.t = w.t.trim_start_matches([',', '.', ';', ':', '!', '?', ' ', '…', '。', '、', '，']).to_owned();
            if !w.t.chars().any(char::is_alphanumeric) {
                continue;
            }
            out.push(Draft { track, voice: 0, words: vec![] });
            chars = 0;
        }
        chars += w.t.chars().count() + 1;
        if let Some(d) = out.last_mut() {
            d.words.push(w);
        }
    }
    out
}

fn norm(d: &Draft) -> Vec<String> {
    d.words
        .iter()
        .map(|w| {
            w.t.chars()
                .filter(|c| c.is_alphanumeric())
                .flat_map(char::to_lowercase)
                .collect::<String>()
        })
        .filter(|s| !s.is_empty())
        .collect()
}

/// Without headphones the microphone also hears the other side. Drops lines on
/// `mic` whose words were said on the other track at the same moment.
pub fn drop_echo(lines: Vec<Draft>, mic: usize) -> Vec<Draft> {
    let others: Vec<(i64, i64, Vec<String>)> = lines
        .iter()
        .filter(|d| d.track != mic)
        .map(|d| (d.start(), d.end(), norm(d)))
        .collect();
    lines
        .into_iter()
        .filter(|d| {
            if d.track != mic {
                return true;
            }
            let mine = norm(d);
            if mine.len() < 3 {
                return true;
            }
            let near: Vec<&String> = others
                .iter()
                .filter(|(s, e, _)| *s < d.end() + 1500 && *e > d.start() - 1500)
                .flat_map(|(_, _, w)| w)
                .collect();
            // Longest run-preserving match: how much of my line appears, in order.
            let mut row = vec![0usize; near.len() + 1];
            for w in &mine {
                let mut prev = 0;
                for (j, n) in near.iter().enumerate() {
                    let keep = row[j + 1];
                    row[j + 1] = if w == *n { prev + 1 } else { keep.max(row[j]) };
                    prev = keep;
                }
            }
            (row.last().copied().unwrap_or(0) as f32) < mine.len() as f32 * 0.75
        })
        .collect()
}

/// Whisper's known filler when it is given near-silence.
pub fn is_filler(text: &str) -> bool {
    let t: String = text
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == ' ')
        .collect::<String>()
        .to_lowercase();
    let t = t.trim();
    t.is_empty()
        || matches!(
            t,
            "thanks for watching" | "thank you for watching" | "blankaudio" | "blank audio" | "music" | "silence"
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(t: &str, s: i64, e: i64) -> Word {
        Word { t: t.into(), s, e, p: 1.0 }
    }
    fn say(track: usize, at: i64, text: &str) -> Draft {
        let words = text
            .split(' ')
            .enumerate()
            .map(|(i, t)| w(t, at + i as i64 * 300, at + i as i64 * 300 + 280))
            .collect();
        Draft { track, voice: 0, words }
    }

    #[test]
    fn breaks_on_pauses_and_sentences() {
        let d = split(
            0,
            [w("Hello.", 0, 400), w("Next", 1500, 1800), w("bit", 2900, 3000), w("later", 6000, 6200)],
        );
        assert_eq!(d.iter().map(Draft::text).collect::<Vec<_>>(), ["Hello.", "Next bit", "later"]);
    }

    #[test]
    fn lines_do_not_open_with_stray_punctuation() {
        let d = split(0, [w(",", 0, 50), w("Morning.", 60, 400), w("...", 3000, 3100), w(",yes", 6000, 6200)]);
        assert_eq!(d.iter().map(Draft::text).collect::<Vec<_>>(), ["Morning.", "yes"]);
        assert!(split(0, [w("...", 0, 50)]).is_empty());
        // Openings that carry meaning stay.
        assert_eq!(split(0, [w("$40", 0, 50)])[0].text(), "$40");
        assert_eq!(split(0, [w("¿Cuándo?", 0, 50)])[0].text(), "¿Cuándo?");
    }

    #[test]
    fn echo_is_removed_but_real_replies_stay() {
        let lines = vec![
            say(1, 0, "We should move the launch to the ninth of March"),
            say(0, 200, "we should move the lunch to the ninth of March"),
            say(0, 5000, "I agree with moving it"),
            say(0, 400, "yes"),
        ];
        let kept = drop_echo(lines, 0);
        assert_eq!(kept.len(), 3);
        assert!(kept.iter().all(|d| d.track == 1 || !d.text().starts_with("we")));
    }

    #[test]
    fn filler_is_recognised() {
        assert!(is_filler("Thanks for watching!"));
        assert!(is_filler("[BLANK_AUDIO]"));
        assert!(!is_filler("Thanks for coming."));
    }
}
