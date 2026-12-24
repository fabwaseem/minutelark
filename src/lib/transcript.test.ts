// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { describe, expect, it } from "vitest";
import type { Line, Point } from "./ipc";
import {
  citedBy,
  findMatches,
  lineAt,
  placeNotes,
  snippetParts,
  talkShare,
  visibleLines,
  wordAt,
  wordOffsets,
} from "./transcript";

const line = (id: string, startMs: number, text: string): Line => ({
  id,
  speakerId: "s",
  startMs,
  endMs: startMs + 1000,
  text,
  edited: false,
  words: text.split(" ").map((t, i) => ({ t, s: startMs + i * 100, e: startMs + i * 100 + 90 })),
});
const lines = [
  line("a", 1000, "Good morning all"),
  line("b", 5000, "The plan, the PLAN"),
  line("c", 9000, "planning"),
];

describe("finding the moment", () => {
  it("picks the line and word being said", () => {
    expect(lineAt(lines, 500)).toBe(-1);
    expect(lineAt(lines, 5000)).toBe(1);
    expect(lineAt(lines, 99_999)).toBe(2);
    expect(wordAt(lines[0]?.words ?? [], 1110)).toBe(1);
    expect(wordAt(lines[0]?.words ?? [], 4000)).toBe(-1);
  });
  it("puts notes beside the line in progress, and early notes beside the first", () => {
    const n = (id: string, atMs: number) => ({ id, atMs, text: id });
    const m = placeNotes(lines, [n("late", 9500), n("two", 5900), n("early", 0), n("one", 5100)]);
    expect(m.get("a")?.map((x) => x.id)).toEqual(["early"]);
    expect(m.get("b")?.map((x) => x.id)).toEqual(["one", "two"]);
    expect(m.get("c")?.map((x) => x.id)).toEqual(["late"]);
  });
});

describe("find", () => {
  it("honours case and whole words", () => {
    const count = (f: string, matchCase: boolean, wholeWord: boolean) =>
      findMatches(lines, f, { matchCase, wholeWord }).length;
    expect(count("plan", false, false)).toBe(3);
    expect(count("plan", false, true)).toBe(2);
    expect(count("plan", true, true)).toBe(1);
    expect(count("  ", false, false)).toBe(0);
  });
  it("knows where words start", () => {
    expect(wordOffsets(lines[0]?.words ?? [])).toEqual([0, 5, 13]);
  });
  it("splits snippets on markers", () => {
    expect(snippetParts("a \u0001b\u0002 c")).toEqual([
      { text: "a ", hit: false },
      { text: "b", hit: true },
      { text: " c", hit: false },
    ]);
  });
});

describe("reading a long meeting", () => {
  const two = [...lines, { ...line("d", 12_000, "I agree with that"), speakerId: "t" }];
  const p = (id: string, lineIds: string[]): Point => ({
    id,
    lineIds,
    section: "Decisions",
    kind: "decision",
    text: "",
    owner: null,
    done: false,
    due: null,
  });
  it("shows only the lines asked for", () => {
    const cited = citedBy([p("x", ["b", "d"]), p("y", ["b"])]);
    expect(cited.get("b")?.map((c) => c.id)).toEqual(["x", "y"]);
    expect(visibleLines(two, null, cited, new Map())).toBeNull();
    expect(visibleLines(two, "cited", cited, new Map())).toEqual([1, 3]);
    expect(visibleLines(two, { speaker: "t" }, cited, new Map())).toEqual([3]);
    expect(visibleLines(two, "noted", cited, new Map())).toEqual([]);
  });
  it("measures talking by words, not by pauses", () => {
    const share = talkShare(two);
    expect(share.get("s")).toBe(67);
    expect(share.get("t")).toBe(33);
    expect(talkShare([]).size).toBe(0);
  });
});
