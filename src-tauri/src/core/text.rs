// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Text edits that keep word timings useful.
use super::speech::lines::Word;

/// Collapses runs of whitespace so text always matches its words.
pub fn tidy(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Byte ranges of `find` in `text`.
pub fn find_all(text: &str, find: &str, match_case: bool, whole_word: bool) -> Vec<(usize, usize)> {
    let needle: Vec<char> = find.chars().collect();
    if needle.is_empty() {
        return vec![];
    }
    let hay: Vec<(usize, char)> = text.char_indices().collect();
    let same = |a: char, b: char| a == b || (!match_case && a.to_lowercase().eq(b.to_lowercase()));
    let end_of = |i: usize| hay.get(i).map_or(text.len(), |h| h.0);
    let mut out = Vec::new();
    let mut i = 0;
    while i + needle.len() <= hay.len() {
        let j = i + needle.len();
        let hit = needle.iter().zip(&hay[i..j]).all(|(n, h)| same(*n, h.1));
        let edges = !whole_word
            || ((i == 0 || !is_word_char(hay[i - 1].1)) && (j == hay.len() || !is_word_char(hay[j].1)));
        if hit && edges {
            out.push((hay[i].0, end_of(j)));
            i = j;
        } else {
            i += 1;
        }
    }
    out
}

pub fn replace_all(text: &str, find: &str, with: &str, match_case: bool, whole_word: bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for (s, e) in find_all(text, find, match_case, whole_word) {
        out.push_str(&text[at..s]);
        out.push_str(with);
        at = e;
    }
    out.push_str(&text[at..]);
    out
}

/// Gives edited text word times: unchanged words keep theirs, changed words
/// share the time between their neighbours.
pub fn realign(old: &[Word], text: &str, start: i64, end: i64) -> Vec<Word> {
    let new: Vec<&str> = text.split_whitespace().collect();
    let key = |s: &str| {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect::<String>()
    };
    let (a, b): (Vec<_>, Vec<_>) = (old.iter().map(|w| key(&w.t)).collect(), new.iter().map(|t| key(t)).collect());
    // Longest common subsequence.
    let (n, m) = (a.len(), b.len());
    let mut lcs = vec![0u32; (n + 1) * (m + 1)];
    let at = |i: usize, j: usize| i * (m + 1) + j;
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lcs[at(i, j)] = if a[i] == b[j] {
                lcs[at(i + 1, j + 1)] + 1
            } else {
                lcs[at(i + 1, j)].max(lcs[at(i, j + 1)])
            };
        }
    }
    let mut from: Vec<Option<usize>> = vec![None; m];
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if a[i] == b[j] {
            from[j] = Some(i);
            i += 1;
            j += 1;
        } else if lcs[at(i + 1, j)] >= lcs[at(i, j + 1)] {
            i += 1;
        } else {
            j += 1;
        }
    }
    let mut out: Vec<Word> = Vec::with_capacity(m);
    let mut j = 0;
    while j < m {
        if let Some(i) = from[j] {
            out.push(Word { t: new[j].into(), ..old[i].clone() });
            j += 1;
            continue;
        }
        let run_end = (j..m).find(|&k| from[k].is_some()).unwrap_or(m);
        let lo = out.last().map_or(start, |w| w.e);
        let hi = from.get(run_end).copied().flatten().map_or(end, |i| old[i].s).max(lo);
        let count = (run_end - j) as i64;
        for k in 0..count {
            out.push(Word {
                t: new[j + k as usize].into(),
                s: lo + (hi - lo) * k / count,
                e: lo + (hi - lo) * (k + 1) / count,
                p: 1.0,
            });
        }
        j = run_end;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(t: &str) -> Vec<Word> {
        t.split(' ')
            .enumerate()
            .map(|(i, t)| Word { t: t.into(), s: i as i64 * 100, e: i as i64 * 100 + 80, p: 0.9 })
            .collect()
    }

    #[test]
    fn unchanged_words_keep_their_times() {
        let w = realign(&words("we will ship it on friday"), "We will not ship on Friday.", 0, 600);
        let t: Vec<_> = w.iter().map(|w| (w.t.as_str(), w.s)).collect();
        assert_eq!(t[0], ("We", 0));
        assert_eq!(t[1], ("will", 100));
        assert_eq!(t[2], ("not", 180));
        assert_eq!(t[3], ("ship", 200));
        assert_eq!(t[5], ("Friday.", 500));
        assert!(w.windows(2).all(|p| p[0].e <= p[1].s));
    }

    #[test]
    fn full_rewrite_spreads_evenly() {
        let w = realign(&words("a b"), "x y z w", 1000, 1400);
        assert_eq!(w.iter().map(|w| w.s).collect::<Vec<_>>(), [1000, 1100, 1200, 1300]);
    }

    #[test]
    fn replace_respects_case_and_word_edges() {
        assert_eq!(replace_all("Art of the start", "art", "X", false, true), "X of the start");
        assert_eq!(replace_all("Art of the start", "art", "X", true, false), "Art of the stX");
        assert_eq!(replace_all("naïve İstanbul", "NAÏVE", "ok", false, true), "ok İstanbul");
        assert_eq!(replace_all("aaa", "a", "aa", false, false), "aaaaaa");
    }
}
