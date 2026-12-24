// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Finds what people promised, decided and left open in an English transcript.
//! Plain rules, no AI and no network: the same words always give the same
//! result, and every item points at the line it came from. It is meant to miss
//! a vague remark rather than invent a promise nobody made.
use chrono::{Datelike, Days, Months, NaiveDate, Weekday};

use crate::db::library::Point;
use crate::db::new_id;

pub const ACTIONS: &str = "Action items";
pub const DECISIONS: &str = "Decisions";
pub const QUESTIONS: &str = "Open questions";
pub const FIGURES: &str = "Figures";

/// One transcript line, with whoever said it.
#[derive(Debug, Clone)]
pub struct Said<'a> {
    pub id: &'a str,
    pub who: &'a str,
    pub text: &'a str,
}

/// Verbs that name a piece of work. "I will think" promises nothing.
const WORK: &[&str] = &[
    "add", "arrange", "ask", "book", "bring", "build", "call", "cancel", "change", "chase", "check", "circulate", "clean", "compile", "complete",
    "confirm", "contact", "copy", "correct", "create", "deliver", "design", "distribute", "document", "double-check", "draft", "draw", "edit", "email",
    "file", "fill", "find", "finalise", "finalize", "finish", "fix", "follow", "forward", "gather", "get", "give", "hand", "introduce", "investigate",
    "invite", "invoice", "issue", "liaise", "mail", "make", "measure", "message", "modify", "move", "notify", "order", "organise", "organize", "pay",
    "phone", "ping", "post", "prepare", "present", "produce", "provide", "pull", "put", "raise", "reach", "recalculate", "redo", "refund", "remove",
    "reply", "report", "research", "reschedule", "resend", "return", "review", "revise", "rewrite", "ring", "run", "schedule", "send", "set", "share",
    "ship", "sign", "sort", "speak", "submit", "summarise", "summarize", "talk", "test", "text", "track", "translate", "update", "upload", "verify",
    "work", "write",
];
/// Work verbs that often mean something else in speech: "get back to normal".
/// These need a little more after them.
const NEEDS: &[(&str, &[&str])] = &[
    ("get", &["back", "you", "them", "him", "her", "that", "the", "a", "it", "someone", "in"]),
    ("give", &["you", "them", "him", "her", "it"]),
    ("make", &["sure", "a", "the", "that", "those"]),
    ("put", &["together", "the", "a", "you"]),
    ("draw", &["up"]),
    ("design", &["the", "a", "your"]),
    ("run", &["it", "that", "the", "a", "those"]),
    ("set", &["up", "that", "it", "the", "a"]),
    ("follow", &["up"]),
    ("talk", &["to", "with"]),
    ("speak", &["to", "with"]),
    ("work", &["on", "out"]),
    ("reach", &["out"]),
    ("find", &["out", "a", "the", "someone", "that"]),
    ("move", &["the", "that", "it", "our"]),
    ("call", &["you", "them", "him", "her", "the"]),
    ("hand", &["over", "it", "that", "the"]),
    ("bring", &["the", "a", "that", "it", "my", "our"]),
    ("add", &["the", "a", "that", "it", "those", "you", "them"]),
    ("change", &["the", "that", "it", "those"]),
    ("return", &["the", "that", "it", "your", "their"]),
    ("sort", &["out", "that", "it", "the"]),
    ("pull", &["the", "that", "together", "up", "those", "a"]),
];

fn word(w: &str) -> String {
    w.trim_matches(|c: char| !c.is_alphanumeric()).replace('’', "'").to_lowercase()
}

/// Sentences of a line. A full stop inside a number or after a title is not an end.
fn sentences(text: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let words: Vec<&str> = text.split_whitespace().collect();
    for (i, w) in words.iter().enumerate() {
        let Some(s) = out.last_mut() else { continue };
        if !s.is_empty() {
            s.push(' ');
        }
        s.push_str(w);
        let title = matches!(word(w).as_str(), "mr" | "mrs" | "ms" | "dr" | "st" | "vs" | "etc" | "approx" | "no");
        let next_opens = words.get(i + 1).is_none_or(|n| n.chars().any(char::is_alphanumeric) && !n.starts_with(char::is_lowercase));
        if w.ends_with(['?', '!']) || (w.ends_with('.') && (!title || words.len() == i + 1) && next_opens) {
            out.push(String::new());
        }
    }
    out.retain(|s| !s.is_empty());
    out
}

fn starts(words: &[String], phrase: &str) -> bool {
    let p: Vec<&str> = phrase.split(' ').collect();
    words.len() >= p.len() && words.iter().zip(&p).all(|(a, b)| a == b)
}

fn find(words: &[String], phrase: &str) -> Option<usize> {
    (0..words.len()).find(|i| starts(&words[*i..], phrase))
}

fn has(words: &[String], phrases: &[&str]) -> bool {
    phrases.iter().any(|p| find(words, p).is_some())
}

/// Says nothing about what will be done: "I'll do it then".
const EMPTY: &[&str] = &[
    "it", "that", "this", "these", "those", "them", "down", "in", "back", "up", "on", "out", "here", "there", "again", "then", "just", "the", "a", "to",
    "and", "so", "okay", "like", "something", "some", "one", "um", "uh", "quickly", "over", "together", "away", "off", "sure", "yeah", "huh", "i",
];
const CONTACT: &[&str] = &["call", "send", "email", "ring", "text", "message", "ping", "phone", "contact", "mail", "forward", "copy"];

/// The first part of a promise, up to a comma.
fn clause(raw: &[&str]) -> Vec<String> {
    let end = raw.iter().position(|w| w.ends_with(',')).map_or(raw.len(), |i| i + 1);
    raw[..end].iter().map(|w| word(w)).collect()
}

/// Whether the words after the verb say what the work is about.
fn about_something(words: &[String]) -> bool {
    let to_someone = words.iter().any(|w| CONTACT.contains(&w.as_str())) && has(words, &["you", "him", "her", "them"]);
    to_someone || words.iter().skip(1).any(|w| !w.is_empty() && !EMPTY.contains(&w.as_str()) && !["you", "him", "her", "me", "us", "we", "now"].contains(&w.as_str()))
}

/// Whether the words from here on name a piece of work.
fn work(words: &[String]) -> bool {
    let mut w = words;
    while let Some(first) = w.first() {
        if ["also", "just", "then", "definitely", "certainly", "quickly", "personally", "go", "ahead", "and", "try", "to", "probably", "always", "still"].contains(&first.as_str()) {
            w = &w[1..];
        } else {
            break;
        }
    }
    let Some(verb) = w.first() else { return false };
    // What is done on the spot needs no reminder.
    if w.len() < 2 || !WORK.contains(&verb.as_str()) || !about_something(w) || has(w, &["right now", "now"]) {
        return false;
    }
    NEEDS.iter().find(|(v, _)| v == verb).is_none_or(|(_, next)| next.contains(&w[1].as_str()))
}

/// Drops fillers and stutters, and the reasons after a long promise.
fn tidy(s: &str) -> String {
    let mut out: Vec<&str> = Vec::new();
    for w in s.split_whitespace() {
        let k = word(w);
        if matches!(k.as_str(), "um" | "uh" | "erm" | "er" | "mm" | "hmm") || out.last().is_some_and(|p| !k.is_empty() && *p == w) {
            continue;
        }
        if out.len() >= 8 && out.last().is_some_and(|p| p.ends_with(',')) && ["so", "because", "but", "cause", "then", "well"].contains(&k.as_str()) {
            break;
        }
        out.push(w);
    }
    out.join(" ")
}

fn capital(s: &str) -> String {
    let s = &tidy(s);
    let s = s.trim_start_matches(|c: char| !c.is_alphanumeric() && !"$£€".contains(c)).trim_end_matches([',', ';', ':', '-', ' ']);
    let mut c = s.chars();
    let mut out: String = c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default();
    if !out.is_empty() && !out.ends_with(['.', '?', '!']) {
        out.push('.');
    }
    out
}

fn tail(s: &str, from: usize) -> String {
    capital(&s.split_whitespace().skip(from).collect::<Vec<_>>().join(" "))
}

/// "I will send it" and its everyday forms. Returns where the work starts.
fn own_promise(words: &[String]) -> Option<usize> {
    const OPEN: &[&str] = &[
        "i will", "i'll", "i am going to", "i'm going to", "i'm gonna", "i can", "i shall", "i need to", "i have to", "i've got to", "i promise to",
    ];
    // "Let me" is mostly said about this very moment, except for these.
    const LET_ME: &[&str] = &["let me check with", "let me check whether", "let me check if", "let me ask", "let me find out", "let me get back to", "let me confirm", "let me talk to", "let me speak to", "let me follow up", "let me send you"];
    // Wishes, conditions and stories are not promises.
    if has(words, &["if i", "i wish", "i would", "every time", "would have", "whenever"]) || starts(words, "if") || starts(words, "when i") {
        return None;
    }
    let (at, len) = OPEN
        .iter()
        .filter_map(|p| find(words, p).map(|i| (i, p.split(' ').count())))
        .chain(LET_ME.iter().filter_map(|p| find(words, p).map(|i| (i, 2))))
        .min()?;
    // "Do you think I can send it", "what I will do", "I said I will check".
    if at > 0 && ["think", "what", "how", "where", "said", "thought", "than", "until", "before", "after", "can"].contains(&words[at - 1].as_str()) {
        return None;
    }
    let mut from = at + len;
    // "Let me know", "let me see": the other side is meant, or nobody.
    let after = &words[from..];
    if ["not", "never", "only"].contains(&after.first().map_or("", String::as_str)) {
        return None;
    }
    while after.get(from - at - len).is_some_and(|w| ["also", "just", "then", "definitely", "certainly", "go", "ahead", "and", "probably"].contains(&w.as_str())) {
        from += 1;
    }
    work(&words[from.min(words.len())..]).then_some(from)
}

/// "Can you send it?", "please check". Returns where the work starts.
fn request(words: &[String]) -> Option<usize> {
    const ASK: &[&str] = &["can you", "could you", "would you", "will you", "please", "i need you to", "i'd like you to", "you need to", "you'll need to", "you should"];
    if starts(words, "if") {
        return None;
    }
    let (at, len) = ASK.iter().filter_map(|p| find(words, p).map(|i| (i, p.split(' ').count()))).min()?;
    let mut from = at + len;
    while words.get(from).is_some_and(|w| ["please", "just", "also", "maybe", "possibly", "then"].contains(&w.as_str())) {
        from += 1;
    }
    work(words.get(from..)?).then_some(from)
}

/// "Priya will send it". Returns the name and where the work starts.
fn delegated(raw: &[&str], words: &[String]) -> Option<(String, usize)> {
    if starts(words, "if") || starts(words, "when") {
        return None;
    }
    const NOT_NAMES: &[&str] = &[
        "i", "we", "you", "he", "she", "they", "it", "that", "this", "there", "what", "who", "which", "everyone", "everybody", "nobody", "somebody",
        "someone", "people", "and", "so", "but", "then", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "legal", "one",
    ];
    for i in 0..raw.len().saturating_sub(2) {
        let name = raw[i].trim_matches(|c: char| !c.is_alphanumeric());
        let named = name.chars().next().is_some_and(char::is_uppercase) && name.chars().count() > 2 && name.chars().all(char::is_alphabetic) && !NOT_NAMES.contains(&words[i].as_str());
        if !named || raw[i].ends_with(['.', ',', '?', '!']) {
            continue;
        }
        let rest = &words[i + 1..];
        let len = if starts(rest, "is going to") { 3 } else if starts(rest, "will") { 1 } else { continue };
        if work(&rest[len..]) {
            return Some((name.to_owned(), i + 1 + len));
        }
    }
    None
}

/// Returns where the decided thing starts.
fn decision(words: &[String]) -> Option<usize> {
    if words.last().is_none() || has(words, &["if we", "should we", "shall we", "haven't decided", "not decided", "not agreed", "haven't agreed", "need to decide", "to be decided", "have to decide", "or", "minutes", "did we", "have we"]) {
        return None;
    }
    // The cue goes; what was decided stays.
    for p in ["we have decided to", "we've decided to", "we decided to", "we have agreed to", "we've agreed to", "we agreed to", "we have agreed that", "we've agreed that", "we agreed that", "we decided that", "the decision is to", "the decision is that", "so the decision is"] {
        if let Some(i) = find(words, p) {
            let from = i + p.split(' ').count();
            return (words.len() - from >= 2).then_some(from);
        }
    }
    // These read best with their cue.
    for p in ["let's go with", "let us go with", "we'll go with", "we will go with", "we're going with", "we are going with", "let's plan", "let us plan", "let's keep", "let us keep", "let's stick with", "let us stick with", "let us make it", "let's make it", "let's aim for", "let us aim for", "we agreed on", "we settled on", "we've settled on"] {
        if let Some(i) = find(words, p) {
            let skip = if p.starts_with("let's") { 1 } else if p.starts_with("let us") { 2 } else { 0 };
            return (words.len() - i >= p.split(' ').count() + 2).then_some(i + skip);
        }
    }
    None
}

/// "Then we have a decision." The decision itself is in the next sentence.
fn announces(words: &[String]) -> bool {
    words.len() <= 9 && has(words, &["we have a decision", "that's decided", "that is decided", "that's the decision", "that is the decision", "that's agreed then", "it's decided", "it is decided"])
}

fn agrees(words: &[String]) -> bool {
    has(&words[..words.len().min(6)], &["yes", "yeah", "yep", "sure", "of course", "okay", "ok", "will do", "no problem", "absolutely", "certainly", "happy to", "i can", "i will", "i'll", "leave it with me", "definitely", "right"])
}
fn refuses(words: &[String]) -> bool {
    let first = &words[..words.len().min(8)];
    (starts(words, "no") && !starts(words, "no problem") && !starts(words, "no worries"))
        || has(first, &["can't", "cannot", "not really", "i don't", "won't", "i am not able", "i'm not able", "afraid not"])
}
/// A real question, not "is it?" on the end of a remark.
fn asks(words: &[String]) -> bool {
    let start = words.iter().position(|w| !["um", "uh", "oh", "so", "and", "but", "well", "then", "okay", "ok", "sure", "right", "now", "yes", "yeah"].contains(&w.as_str())).unwrap_or(0);
    let w = &words[start..];
    let opens = ["who", "what", "when", "where", "which", "how", "why", "do", "does", "did", "is", "are", "has", "have", "will", "should", "whose", "who's", "what's", "when's"];
    w.len() >= 5 && opens.contains(&w[0].as_str()) && !starts(w, "do you want") && !starts(w, "do you wanna") && !starts(w, "what do you mean")
}

/// The answer that leaves a question open.
fn unsure(words: &[String]) -> bool {
    has(&words[..words.len().min(14)], &["don't know", "do not know", "not sure", "no idea", "find out", "get back to you", "come back to you", "have to check", "need to check", "have to ask", "need to ask", "let me check", "i'll check", "i will check", "can't say", "cannot say", "to be confirmed"])
}

const SMALL: &[&str] = &["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "fifteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred"];

/// A price, a fee or a rate. Bare numbers say too little to list.
fn figure(s: &str, words: &[String]) -> bool {
    if s.split_whitespace().any(|w| {
        let w = w.trim_start_matches(['(', '"', '“']);
        w.trim_start_matches(['$', '£', '€']).len() < w.len() && w.chars().any(|c| c.is_ascii_digit())
    }) {
        return true;
    }
    let number = |w: &str| w.chars().next().is_some_and(|c| c.is_ascii_digit()) || SMALL.contains(&w) || w == "thousand" || w == "million";
    if s.split_whitespace().any(|w| w.trim_end_matches(['.', ',', '?', '!']).ends_with('%') && w.starts_with(|c: char| c.is_ascii_digit())) {
        return true;
    }
    words.windows(2).any(|w| {
        (number(&w[0]) && matches!(w[1].as_str(), "dollars" | "dollar" | "pounds" | "euros" | "euro" | "percent" | "bucks" | "thousand" | "million"))
            || (matches!(w[0].as_str(), "thousand" | "million") && matches!(w[1].as_str(), "dollars" | "pounds" | "euros"))
    })
}

const MONTHS: [&str; 12] = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAYS: [(&str, Weekday); 7] = [
    ("monday", Weekday::Mon), ("tuesday", Weekday::Tue), ("wednesday", Weekday::Wed), ("thursday", Weekday::Thu), ("friday", Weekday::Fri),
    ("saturday", Weekday::Sat), ("sunday", Weekday::Sun),
];
const ORDINALS: [&str; 31] = [
    "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth",
    "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth", "twenty-first", "twenty-second", "twenty-third", "twenty-fourth",
    "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first",
];

fn day_number(w: &str) -> Option<u32> {
    let digits: String = w.chars().take_while(char::is_ascii_digit).collect();
    let rest = &w[digits.len()..];
    if !digits.is_empty() && matches!(rest, "" | "st" | "nd" | "rd" | "th") {
        return digits.parse().ok().filter(|d| (1..=31).contains(d));
    }
    ORDINALS.iter().position(|o| *o == w).map(|i| i as u32 + 1)
}

/// The date a promise falls due, worked out from the day it was made.
pub fn due(text: &str, said: NaiveDate) -> Option<NaiveDate> {
    let w: Vec<String> = text.split_whitespace().map(word).filter(|w| !w.is_empty()).collect();
    let from_monday = u64::from(said.weekday().num_days_from_monday());
    // A named day of a month, in either order.
    for (i, m) in w.iter().enumerate() {
        let Some(month) = MONTHS.iter().position(|x| x == m) else { continue };
        let before = if i > 0 && w[i - 1] == "of" { i.checked_sub(2) } else { i.checked_sub(1) };
        let day = before.and_then(|j| day_number(&w[j])).or_else(|| w.get(i + 1).filter(|x| *x == "the").map_or(w.get(i + 1), |_| w.get(i + 2)).and_then(|x| day_number(x)));
        if let Some(d) = day {
            let this = NaiveDate::from_ymd_opt(said.year(), month as u32 + 1, d)?;
            // "The ninth of January", said in December, is next year.
            return if this < said - Days::new(60) { NaiveDate::from_ymd_opt(said.year() + 1, month as u32 + 1, d) } else { Some(this) };
        }
    }
    let friday = said + Days::new((4 + 7 - from_monday) % 7);
    if has(&w, &["tomorrow"]) {
        return said.succ_opt();
    }
    if has(&w, &["today", "tonight", "this afternoon", "this evening", "end of day", "end of the day", "right after this", "after this call"]) {
        return Some(said);
    }
    for (i, x) in w.iter().enumerate() {
        let Some((_, day)) = DAYS.iter().find(|(n, _)| n == x) else { continue };
        // "Last Thursday" and "since Monday" look back.
        if i > 0 && ["last", "since", "on"].contains(&w[i - 1].as_str()) && w[i - 1] != "on" {
            continue;
        }
        let ahead = (u64::from(day.num_days_from_monday()) + 7 - from_monday) % 7;
        let next_week = i > 0 && w[i - 1] == "next" || starts(&w[i + 1..], "next week");
        let base = if ahead == 0 { 7 } else { ahead };
        return Some(said + Days::new(if next_week { 7 - from_monday + u64::from(day.num_days_from_monday()) } else { base }));
    }
    if has(&w, &["end of next week", "next week"]) {
        return Some(said + Days::new(7 - from_monday + 4));
    }
    if has(&w, &["end of the week", "end of week", "this week"]) {
        return Some(friday);
    }
    if has(&w, &["end of the month", "end of month", "this month"]) {
        return said.with_day(1)?.checked_add_months(Months::new(1))?.pred_opt();
    }
    None
}

/// Everything worth keeping, in the order it was said.
pub fn read(lines: &[Said], day: NaiveDate) -> Vec<Point> {
    let point = |section: &str, kind: &str, text: String, owner: Option<&str>, ids: &[&str], due: Option<NaiveDate>| Point {
        id: new_id(),
        section: section.into(),
        kind: kind.into(),
        text,
        owner: owner.map(str::to_owned),
        done: false,
        due: due.map(|d| d.to_string()),
        line_ids: ids.iter().map(|s| (*s).to_owned()).collect(),
    };
    let mut found: Vec<Point> = Vec::new();
    // Lines whose promise already covers the question before them.
    let mut asked: Option<(String, String, NaiveDateOption)> = None;
    for (n, l) in lines.iter().enumerate() {
        let list = sentences(l.text);
        let reply = lines[n + 1..].iter().take(3).find(|x| x.who != l.who);
        let mut used_next = false;
        for (k, s) in list.iter().enumerate() {
            if used_next {
                used_next = false;
                continue;
            }
            let raw: Vec<&str> = s.split_whitespace().collect();
            let words: Vec<String> = raw.iter().map(|w| word(w)).collect();
            if words.len() < 3 || words.len() > 70 {
                continue;
            }
            let question = s.ends_with('?');
            let last = k + 1 == list.len();
            // "Draw it, but maybe later" does not say what.
            if !question && let Some(from) = own_promise(&words).filter(|f| about_something(&clause(&raw[*f..]))) {
                // "Can you check with legal?" "Yes, I will ask Daniel tomorrow."
                let mut ids = vec![l.id];
                if let Some((line, by, _)) = &asked
                    && by == l.who
                    && let Some(q) = lines.iter().find(|x| x.id == line)
                {
                    ids.insert(0, q.id);
                    found.retain(|p| !(p.section == ACTIONS && p.line_ids.first() == Some(line) && p.line_ids.len() == 2 && p.line_ids[1] == l.id));
                }
                asked = None;
                found.push(point(ACTIONS, "action", tail(s, from), Some(l.who), &ids, due(s, day)));
                continue;
            }
            if let Some(from) = request(&words) {
                let answer = reply.map(|r| r.text.split_whitespace().map(word).collect::<Vec<_>>());
                // Asked of the other side, so the last thing said before they answer.
                if let (Some(r), Some(a)) = (reply, &answer)
                    && !refuses(a)
                    && (agrees(a) || !question)
                {
                    let ids = [l.id, r.id];
                    let when = due(s, day).or_else(|| due(r.text, day));
                    let text = tail(s, from).trim_end_matches('?').trim_end_matches('.').to_owned() + ".";
                    found.push(point(ACTIONS, "action", text, Some(r.who), &ids, when));
                    asked = Some((l.id.to_owned(), r.who.to_owned(), when));
                    continue;
                }
            }
            if !question && let Some((name, from)) = delegated(&raw, &words) {
                found.push(point(ACTIONS, "action", tail(s, from), Some(&name), &[l.id], due(s, day)));
                continue;
            }
            if !question && announces(&words) {
                if let Some(next) = list.get(k + 1).filter(|x| x.split_whitespace().count() >= 4) {
                    used_next = true;
                    found.push(point(DECISIONS, "decision", capital(next), None, &[l.id], None));
                }
                continue;
            }
            if !question && let Some(from) = decision(&words) {
                found.push(point(DECISIONS, "decision", tail(s, from), None, &[l.id], None));
                continue;
            }
            if question && last && asks(&words)
                && let Some(r) = reply
                && unsure(&r.text.split_whitespace().map(word).collect::<Vec<_>>())
            {
                found.push(point(QUESTIONS, "point", capital(s), None, &[l.id, r.id], None));
                continue;
            }
            if !question && words.len() >= 5 && figure(s, &words) {
                found.push(point(FIGURES, "point", capital(s), None, &[l.id], None));
            }
        }
        // An answer only counts as one straight after the question.
        if asked.as_ref().is_some_and(|(line, by, _)| line != l.id && by == l.who) {
            asked = None;
        }
    }
    let mut out: Vec<Point> = Vec::new();
    for section in [DECISIONS, ACTIONS, QUESTIONS, FIGURES] {
        for p in found.iter().filter(|p| p.section == section) {
            // Said twice is still one promise.
            if !out.iter().any(|o| o.section == p.section && same(&o.text, &p.text)) {
                out.push(p.clone());
            }
        }
    }
    out
}

type NaiveDateOption = Option<NaiveDate>;

fn same(a: &str, b: &str) -> bool {
    let set = |s: &str| s.split_whitespace().map(word).filter(|w| w.len() > 2).collect::<std::collections::BTreeSet<_>>();
    let (a, b) = (set(a), set(b));
    let both = a.intersection(&b).count();
    both > 0 && both * 5 >= a.len().max(b.len()) * 4
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tuesday.
    fn tuesday() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 3, 3).unwrap()
    }
    fn run(talk: &[(&str, &str)]) -> Vec<(String, String, String, String)> {
        let ids: Vec<String> = (0..talk.len()).map(|i| i.to_string()).collect();
        let said: Vec<Said> = talk.iter().zip(&ids).map(|((who, text), id)| Said { id, who, text }).collect();
        read(&said, tuesday())
            .into_iter()
            .map(|p| (p.section, p.owner.unwrap_or_default(), format!("{}{}", p.text, p.due.map(|d| format!(" [{d}]")).unwrap_or_default()), p.line_ids.join(",")))
            .collect()
    }
    fn row(s: &str, o: &str, t: &str, l: &str) -> (String, String, String, String) {
        (s.into(), o.into(), t.into(), l.into())
    }

    #[test]
    fn reads_the_hartwell_call() {
        let got = run(&[
            ("Dana", "What part of the timeline?"),
            ("You", "The data migration. We gave it two weeks, and the last one took five."),
            ("Dana", "That is fair. Let us plan five weeks for the migration and move the launch to the ninth of March."),
            ("You", "Agreed. I will update the plan and send it to Priya by Thursday."),
            ("Dana", "I would rather quote forty two thousand dollars with a cap on changes."),
            ("You", "I am comfortable with that."),
            ("Dana", "Then we have a decision. Fixed price, forty two thousand, with a written limit on changes."),
            ("You", "Can you check whether their legal team needs the new privacy terms?"),
            ("Dana", "Yes. I will ask Daniel tomorrow and copy you in."),
            ("You", "Perfect. Anything else?"),
            ("Dana", "No, that covers it. Talk to you on Thursday."),
        ]);
        assert_eq!(got, [
            row(DECISIONS, "", "Plan five weeks for the migration and move the launch to the ninth of March.", "2"),
            row(DECISIONS, "", "Fixed price, forty two thousand, with a written limit on changes.", "6"),
            row(ACTIONS, "You", "Update the plan and send it to Priya by Thursday. [2026-03-05]", "3"),
            row(ACTIONS, "Dana", "Ask Daniel tomorrow and copy you in. [2026-03-04]", "7,8"),
            row(FIGURES, "", "I would rather quote forty two thousand dollars with a cap on changes.", "4"),
        ]);
    }

    #[test]
    fn small_talk_promises_nothing() {
        for text in [
            "I will be honest with you.", "I'll tell you what I think.", "I will never send that to them.", "If I send it today, will you sign?",
            "I can see your screen.", "Let me know when you are ready.", "Let me think about that for a second.", "I would send it if I could.",
            "We will see how it goes.", "I can't share the file.", "I'll have a coffee, thanks.", "Can you hear me now?", "You know what I will say.",
            "It will get better.", "I said I'll never call them again.", "That will work for me.", "The report will show it.", "Monday will work out fine.",
            "Let me bring that up on the screen.", "I will write it down.", "I'll share my screen now.", "Let's say it takes a week.", "Should we go with the blue one or the red one?", "We have not decided on that yet.", "I will get used to it.", "Could you repeat that?",
        ] {
            let got = run(&[("You", text), ("Dana", "Yes, sure."), ("You", "Good.")]);
            assert!(got.is_empty(), "{text} -> {got:?}");
        }
    }

    #[test]
    fn everyday_promises_are_found() {
        for (text, want) in [
            ("Okay, I'll send you the contract this afternoon.", "Send you the contract this afternoon. [2026-03-03]"),
            ("So I'm going to draft the letter by the end of the week.", "Draft the letter by the end of the week. [2026-03-06]"),
            ("Let me check with accounts and get back to you.", "Check with accounts and get back to you."),
            ("I can also review it on Monday.", "Review it on Monday. [2026-03-09]"),
            ("I need to follow up with the landlord next week.", "Follow up with the landlord next week. [2026-03-13]"),
            ("I'll just book the room for March 12th.", "Book the room for March 12th. [2026-03-12]"),
        ] {
            assert_eq!(run(&[("You", text)]), [row(ACTIONS, "You", want, "0")], "{text}");
        }
        assert_eq!(run(&[("You", "Priya will send the figures by Friday.")]), [row(ACTIONS, "Priya", "Send the figures by Friday. [2026-03-06]", "0")]);
    }

    #[test]
    fn a_request_belongs_to_whoever_accepts_it() {
        let ask = "Could you please send me the signed copy by Friday?";
        assert_eq!(run(&[("You", ask), ("Dana", "Sure, no problem.")]), [row(ACTIONS, "Dana", "Send me the signed copy by Friday. [2026-03-06]", "0,1")]);
        assert!(run(&[("You", ask), ("Dana", "No, I can't, our lawyer has it.")]).is_empty());
        assert!(run(&[("You", ask)]).is_empty(), "nobody answered");
    }

    #[test]
    fn questions_stay_open_until_someone_knows() {
        let ask = "Who signs for the Leeds office?";
        assert_eq!(run(&[("You", ask), ("Dana", "I don't know, honestly.")]), [row(QUESTIONS, "", ask, "0,1")]);
        assert!(run(&[("You", ask), ("Dana", "Martin does.")]).is_empty());
    }

    #[test]
    fn dates_count_from_the_day_they_were_said() {
        let d = |t: &str| due(t, tuesday()).map(|d| d.to_string()).unwrap_or_default();
        assert_eq!(d("by Tuesday"), "2026-03-10", "the same weekday means the next one");
        assert_eq!(d("on Monday next week"), "2026-03-09");
        assert_eq!(d("next Friday"), "2026-03-13");
        assert_eq!(d("before the end of the month"), "2026-03-31");
        assert_eq!(d("by the 2nd of April"), "2026-04-02");
        assert_eq!(d("since Monday"), "");
        assert_eq!(d("we may add it"), "", "May is only a month beside a day");
        assert_eq!(due("the ninth of January", NaiveDate::from_ymd_opt(2026, 12, 20).unwrap()).unwrap().to_string(), "2027-01-09");
        assert_eq!(d("on the thirty-first of February"), "");
    }

    #[test]
    fn odd_input_is_safe() {
        for t in ["", "?", "... ... ...", "I will", "I'll send", "can you", "€ £ $ %", "31 of", "of march", "let's go with", "日本語 の テスト です。", "I will send İİİ ß 🎉 by the 99th of June."] {
            run(&[("You", t), ("Dana", t), ("You", t)]);
        }
    }
}
