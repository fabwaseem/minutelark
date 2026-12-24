// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import type { Line, Note, Point, Word } from "./ipc";

/** Index of the last item starting at or before `ms`, or -1. */
export function lastBefore<T>(items: T[], ms: number, start: (t: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (start(items[mid] as T) <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** The line being said at `ms`. Both people may talk at once; the latest wins. */
export const lineAt = (lines: Line[], ms: number) => lastBefore(lines, ms, (l) => l.startMs);
export const wordAt = (words: Word[], ms: number) => {
  const i = lastBefore(words, ms, (w) => w.s);
  const w = words[i];
  return w && ms <= w.e + 250 ? i : -1;
};

/** Puts each note beside the line that was being said when it was started. */
export function placeNotes(lines: Line[], notes: Note[]): Map<string, Note[]> {
  const out = new Map<string, Note[]>();
  for (const n of [...notes].sort((a, b) => a.atMs - b.atMs)) {
    const line = lines[Math.max(0, lineAt(lines, n.atMs))];
    if (!line) continue;
    const list = out.get(line.id);
    if (list) list.push(n);
    else out.set(line.id, [n]);
  }
  return out;
}

export interface Match {
  line: number;
  start: number;
  end: number;
}

const wordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

export function findMatches(
  lines: Line[],
  find: string,
  opt: { matchCase: boolean; wholeWord: boolean },
): Match[] {
  const needle = opt.matchCase ? find : find.toLowerCase();
  if (!needle.trim()) return [];
  const out: Match[] = [];
  lines.forEach((l, line) => {
    const hay = opt.matchCase ? l.text : l.text.toLowerCase();
    // Lower-casing can change length in rare scripts; skip rather than mis-mark.
    if (hay.length !== l.text.length) return;
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) {
      const end = i + needle.length;
      if (opt.wholeWord && (wordy(hay[i - 1]) || wordy(hay[end]))) continue;
      out.push({ line, start: i, end });
    }
  });
  return out;
}

/** Character position of each word in the line's text. */
export function wordOffsets(words: Word[]): number[] {
  let at = 0;
  return words.map((w) => {
    const here = at;
    at += w.t.length + 1;
    return here;
  });
}

/** Splits a search snippet on its \u0001 and \u0002 markers. */
export function snippetParts(s: string): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let hit = false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the markers are control characters.
  for (const part of s.split(/([\u0001\u0002])/)) {
    if (part === "\u0001") hit = true;
    else if (part === "\u0002") hit = false;
    else if (part) out.push({ text: part, hit });
  }
  return out;
}

/** A long meeting is read ten minutes to a page. */
export const PAGE_MS = 600_000;
export const pageOf = (ms: number) => Math.floor(ms / PAGE_MS);

export type Only = { speaker: string } | "cited" | "noted" | null;

/** Which lines to show, as positions in `lines`. Null shows them all. */
export function visibleLines(
  lines: Line[],
  only: Only,
  cited: Map<string, unknown>,
  noted: Map<string, unknown>,
): number[] | null {
  if (!only) return null;
  const keep =
    only === "cited"
      ? (l: Line) => cited.has(l.id)
      : only === "noted"
        ? (l: Line) => noted.has(l.id)
        : (l: Line) => l.speakerId === only.speaker;
  return lines.flatMap((l, i) => (keep(l) ? [i] : []));
}

/** The summary points that rest on each line. */
export function citedBy(points: Point[]): Map<string, Point[]> {
  const m = new Map<string, Point[]>();
  for (const p of points)
    for (const id of p.lineIds) {
      const list = m.get(id);
      if (list) list.push(p);
      else m.set(id, [p]);
    }
  return m;
}

/** Share of the talking per speaker, in whole percent. */
export function talkShare(lines: Line[]): Map<string, number> {
  const ms = new Map<string, number>();
  let all = 0;
  for (const l of lines) {
    // Sum the words, so pauses inside a line are not counted as talking.
    const t = l.words.length ? l.words.reduce((n, w) => n + (w.e - w.s), 0) : l.endMs - l.startMs;
    ms.set(l.speakerId, (ms.get(l.speakerId) ?? 0) + t);
    all += t;
  }
  return new Map([...ms].map(([id, t]) => [id, all ? Math.round((t / all) * 100) : 0]));
}
