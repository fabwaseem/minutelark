// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Markdown, SRT, DOCX and printable HTML.
use std::io::Cursor;

use chrono::{Local, TimeZone};
use docx_rs::{
    AlignmentType, BreakType, Docx, Footer, LineSpacing, PageMargin, PageNum, Paragraph, Run, RunFonts, Style,
    StyleType, Tab, TabValueType, SpecialIndentType,
};
use serde::Deserialize;

use crate::core::speech::lines::Word;
use crate::db::library::{FullMeeting, Point};
use crate::error::{AppError, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Markdown,
    Docx,
    Srt,
    Pdf,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Parts {
    pub summary: bool,
    pub notes: bool,
    pub transcript: bool,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Format::Markdown => "md",
            Format::Docx => "docx",
            Format::Srt => "srt",
            Format::Pdf => "pdf",
        }
    }
}

pub fn clock(ms: i64) -> String {
    let s = ms.max(0) / 1000;
    if s >= 3600 {
        format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
    } else {
        format!("{}:{:02}", s / 60, s % 60)
    }
}

pub fn when(ms: i64) -> String {
    Local
        .timestamp_millis_opt(ms)
        .single()
        .map_or_else(String::new, |t| t.format("%A %-d %B %Y, %H:%M").to_string())
}

/// A file name Windows accepts, from any title.
pub fn file_stem(title: &str) -> String {
    let s: String = title
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c })
        .collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let s: String = s.chars().take(100).collect();
    let s = s.trim_end_matches(['.', ' ']).to_owned();
    let device = s.split('.').next().unwrap_or_default().trim().to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((device.starts_with("COM") || device.starts_with("LPT")) && device.chars().count() == 4);
    if s.is_empty() || reserved { format!("Meeting {s}").trim().to_owned() } else { s }
}

fn speaker<'a>(m: &'a FullMeeting, id: &str) -> &'a str {
    m.speakers.iter().find(|s| s.id == id).map_or("Speaker", |s| &s.name)
}

/// Points grouped by section, in order.
fn sections(m: &FullMeeting) -> Vec<(&str, Vec<&Point>)> {
    let mut out: Vec<(&str, Vec<&Point>)> = Vec::new();
    for p in &m.points {
        match out.iter_mut().find(|(s, _)| *s == p.section) {
            Some((_, v)) => v.push(p),
            None => out.push((&p.section, vec![p])),
        }
    }
    out
}

fn cited(m: &FullMeeting, p: &Point) -> Vec<String> {
    p.line_ids
        .iter()
        .filter_map(|id| m.lines.iter().find(|l| l.id == *id))
        .map(|l| clock(l.start_ms))
        .collect()
}

fn facts(m: &FullMeeting) -> String {
    let mut f = vec![when(m.meeting.started_at), format!("{} long", clock(m.meeting.duration_ms))];
    if !m.people.is_empty() {
        f.push(m.people.join(", "));
    }
    f.join(". ")
}

fn md_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for (i, c) in s.chars().enumerate() {
        if matches!(c, '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>') || (i == 0 && matches!(c, '#' | '+' | '-' | '|')) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

pub fn markdown(m: &FullMeeting, parts: Parts) -> String {
    let mut o = format!("# {}\n\n{}\n", md_escape(&m.meeting.title), md_escape(&facts(m)));
    if !m.tags.is_empty() {
        o.push_str(&format!("\nTags: {}\n", m.tags.iter().map(|t| md_escape(t)).collect::<Vec<_>>().join(", ")));
    }
    if parts.summary {
        for (title, points) in sections(m) {
            o.push_str(&format!("\n## {}\n\n", md_escape(title)));
            for p in points {
                let tick = if p.kind != "action" { "" } else if p.done { "[x] " } else { "[ ] " };
                let owner = p.owner.as_ref().map_or(String::new(), |w| format!("**{}:** ", md_escape(w)));
                let at = cited(m, p);
                let at = if at.is_empty() { String::new() } else { format!(" ({})", at.join(", ")) };
                o.push_str(&format!("- {tick}{owner}{}{at}\n", md_escape(&p.text)));
            }
        }
    }
    if parts.notes && !m.notes.is_empty() {
        o.push_str("\n## Notes\n\n");
        for n in &m.notes {
            let text = n.text.lines().map(md_escape).collect::<Vec<_>>().join("\n  ");
            o.push_str(&format!("- `{}` {text}\n", clock(n.at_ms)));
        }
    }
    if parts.transcript && !m.lines.is_empty() {
        o.push_str("\n## Transcript\n");
        for l in &m.lines {
            o.push_str(&format!("\n**{}** `{}`  \n{}\n", md_escape(speaker(m, &l.speaker_id)), clock(l.start_ms), md_escape(&l.text)));
        }
    }
    o
}

fn srt_time(ms: i64) -> String {
    let ms = ms.max(0);
    format!("{:02}:{:02}:{:02},{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}

/// Captions of at most two 42-character rows and 6 seconds.
pub fn srt(m: &FullMeeting) -> String {
    const ROW: usize = 42;
    let mut cues: Vec<(i64, i64, String)> = Vec::new();
    for l in &m.lines {
        let words = if l.words.is_empty() {
            vec![Word { t: l.text.clone(), s: l.start_ms, e: l.end_ms, p: 1.0 }]
        } else {
            l.words.clone()
        };
        let mut rows = vec![format!("{}:", speaker(m, &l.speaker_id))];
        let mut start = words[0].s;
        let mut end = start;
        for w in &words {
            let last = rows.last().map_or(0, |r| r.chars().count());
            let fits = last + 1 + w.t.chars().count() <= ROW;
            if (!fits && rows.len() == 2) || w.e - start > 6000 {
                cues.push((start, end, rows.join("\n")));
                rows = vec![String::new()];
                start = w.s;
            } else if !fits {
                rows.push(String::new());
            }
            if let Some(r) = rows.last_mut() {
                if !r.is_empty() {
                    r.push(' ');
                }
                r.push_str(&w.t);
            }
            end = w.e.max(start + 1);
        }
        cues.push((start, end, rows.join("\n")));
    }
    cues.iter()
        .enumerate()
        .map(|(i, (s, e, t))| format!("{}\n{} --> {}\n{t}\n\n", i + 1, srt_time(*s), srt_time((*e).max(s + 300))))
        .collect()
}

pub fn docx(m: &FullMeeting, parts: Parts) -> Result<Vec<u8>> {
    let serif = || RunFonts::new().ascii("Georgia").hi_ansi("Georgia").cs("Times New Roman").east_asia("Yu Mincho");
    let heading = |id: &str, name: &str, size| {
        Style::new(id, StyleType::Paragraph).name(name).based_on("Normal").next("Normal").bold().size(size).fonts(serif())
    };
    let mut d = Docx::new()
        .default_fonts(serif())
        .default_size(22)
        .page_margin(PageMargin::new().top(1300).bottom(1300).left(1300).right(1300))
        .add_style(heading("Title", "Title", 40))
        .add_style(heading("Heading1", "heading 1", 28))
        .footer(Footer::new().add_paragraph(Paragraph::new().align(AlignmentType::Center).add_page_num(PageNum::new())))
        .add_paragraph(Paragraph::new().style("Title").add_run(Run::new().add_text(&m.meeting.title)))
        .add_paragraph(Paragraph::new().line_spacing(LineSpacing::new().after(240)).add_run(Run::new().add_text(facts(m)).color("515D50")));
    let h = |t: &str| {
        Paragraph::new().style("Heading1").keep_next(true).line_spacing(LineSpacing::new().before(320).after(120)).add_run(Run::new().add_text(t))
    };
    // Times hang in the margin, as they do on screen.
    let row = || {
        Paragraph::new()
            .indent(Some(1000), Some(SpecialIndentType::Hanging(1000)), None, None)
            .add_tab(Tab::new().val(TabValueType::Left).pos(1000))
            .line_spacing(LineSpacing::new().after(120))
    };
    let time = |ms| Run::new().add_text(clock(ms)).color("515D50").size(18);
    if parts.summary {
        for (title, points) in sections(m) {
            d = d.add_paragraph(h(title));
            for p in points {
                let mark = if p.kind != "action" { "•" } else if p.done { "☑" } else { "☐" };
                let mut para = Paragraph::new()
                    .indent(Some(400), Some(SpecialIndentType::Hanging(400)), None, None)
                    .add_tab(Tab::new().val(TabValueType::Left).pos(400))
                    .line_spacing(LineSpacing::new().after(80))
                    .add_run(Run::new().add_text(mark).add_tab());
                if let Some(o) = &p.owner {
                    para = para.add_run(Run::new().add_text(format!("{o}: ")).bold());
                }
                para = para.add_run(Run::new().add_text(&p.text));
                let at = cited(m, p);
                if !at.is_empty() {
                    para = para.add_run(Run::new().add_text(format!("  {}", at.join(", "))).color("515D50").size(18));
                }
                d = d.add_paragraph(para);
            }
        }
    }
    if parts.notes && !m.notes.is_empty() {
        d = d.add_paragraph(h("Notes"));
        for n in &m.notes {
            let mut text = Run::new();
            for (i, l) in n.text.lines().enumerate() {
                if i > 0 {
                    text = text.add_break(BreakType::TextWrapping);
                }
                text = text.add_text(l);
            }
            d = d.add_paragraph(row().add_run(time(n.at_ms).add_tab()).add_run(text));
        }
    }
    if parts.transcript && !m.lines.is_empty() {
        d = d.add_paragraph(h("Transcript"));
        for l in &m.lines {
            let you = m.speakers.iter().any(|s| s.id == l.speaker_id && s.track == Some(0));
            d = d.add_paragraph(
                row()
                    .add_run(time(l.start_ms).add_tab())
                    .add_run(Run::new().add_text(format!("{}  ", speaker(m, &l.speaker_id))).bold().color(if you { "24508A" } else { "7A4B1E" }))
                    .add_run(Run::new().add_text(&l.text)),
            );
        }
    }
    let mut out = Cursor::new(Vec::new());
    d.build().pack(&mut out).map_err(|e| {
        tracing::error!(error = %e, "docx");
        AppError::new("export", "The Word document could not be created.", "Try again, or export Markdown instead.")
    })?;
    Ok(out.into_inner())
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// A complete page for printing to PDF. No scripts, no outside resources.
pub fn html(m: &FullMeeting, parts: Parts) -> String {
    let mut b = format!("<h1>{}</h1><p class=facts>{}</p>", esc(&m.meeting.title), esc(&facts(m)));
    if parts.summary {
        for (title, points) in sections(m) {
            b.push_str(&format!("<h2>{}</h2><ul>", esc(title)));
            for p in points {
                let class = if p.kind == "action" { if p.done { "done" } else { "todo" } } else { "" };
                let owner = p.owner.as_ref().map_or(String::new(), |o| format!("<b>{}:</b> ", esc(o)));
                b.push_str(&format!("<li class=\"{class}\">{owner}{} <span class=t>{}</span></li>", esc(&p.text), cited(m, p).join(", ")));
            }
            b.push_str("</ul>");
        }
    }
    let row = |ms: i64, body: String| format!("<div class=row><span class=t>{}</span><p>{body}</p></div>", clock(ms));
    if parts.notes && !m.notes.is_empty() {
        b.push_str("<h2>Notes</h2>");
        for n in &m.notes {
            b.push_str(&row(n.at_ms, esc(&n.text).replace('\n', "<br>")));
        }
    }
    if parts.transcript && !m.lines.is_empty() {
        b.push_str("<h2>Transcript</h2>");
        for l in &m.lines {
            let you = m.speakers.iter().any(|s| s.id == l.speaker_id && s.track == Some(0));
            b.push_str(&row(l.start_ms, format!("<b class={}>{}</b> {}", if you { "you" } else { "them" }, esc(speaker(m, &l.speaker_id)), esc(&l.text))));
        }
    }
    format!(
        "<!doctype html><html><head><meta charset=utf-8><title>{}</title><style>{}</style></head><body>{b}</body></html>",
        esc(&m.meeting.title),
        include_str!("print.css")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::ai::tests::sample;

    const ALL: Parts = Parts { summary: true, notes: true, transcript: true };

    fn full() -> FullMeeting {
        let mut m = sample(3);
        m.lines[2].start_ms = 3_725_000;
        m.points = vec![Point {
            id: "p".into(), section: "Action items".into(), kind: "action".into(), text: "Send <plan>".into(),
            owner: Some("You".into()), done: true, due: None, line_ids: vec!["l2".into(), "gone".into()],
        }];
        m
    }

    #[test]
    fn markdown_escapes_and_cites() {
        let s = markdown(&full(), ALL);
        assert!(s.contains("- [x] **You:** Send \\<plan\\> (1:02:05)"), "{s}");
        assert!(s.contains("- `0:05` Ask about \\*cap\\*"));
        assert!(s.contains("**Dana \\<Lee\\>** `0:04`"));
        let t = markdown(&full(), Parts { summary: false, notes: false, transcript: true });
        assert!(!t.contains("Action items") && !t.contains("## Notes"));
    }

    #[test]
    fn srt_is_valid_and_short() {
        let mut m = full();
        let words: Vec<Word> = (0..60).map(|i| Word { t: format!("word{i}"), s: i * 300, e: i * 300 + 250, p: 1.0 }).collect();
        m.lines[0].words = words;
        let s = srt(&m);
        assert!(s.starts_with("1\n00:00:00,000 --> "));
        assert!(s.contains("01:02:05,000 --> "));
        for cue in s.trim_end().split("\n\n") {
            let rows: Vec<_> = cue.lines().skip(2).collect();
            assert!((1..=2).contains(&rows.len()), "{cue}");
            assert!(rows.iter().all(|r| !r.is_empty() && r.chars().count() <= 42), "{cue}");
        }
    }

    #[test]
    fn docx_and_html_hold_everything_safely() {
        let bytes = docx(&full(), ALL).unwrap();
        let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut xml = String::new();
        std::io::Read::read_to_string(&mut z.by_name("word/document.xml").unwrap(), &mut xml).unwrap();
        assert!(xml.contains("Dana &lt;Lee&gt;") && xml.contains("Send &lt;plan&gt;") && xml.contains("1:02:05"));
        let h = html(&full(), ALL);
        assert!(h.contains("Dana &lt;Lee&gt;") && !h.contains("<Lee>") && !h.contains("<script"));
    }

    #[test]
    fn file_names_are_safe() {
        assert_eq!(file_stem("Q3: plan / review?"), "Q3 plan review");
        assert_eq!(file_stem("CON"), "Meeting CON");
        assert_eq!(file_stem("..."), "Meeting");
        assert_eq!(file_stem("Notes."), "Notes");
        assert_eq!(file_stem("计划"), "计划");
    }
}
