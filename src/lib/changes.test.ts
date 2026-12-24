// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "vitest";
import { changes, standing, values } from "./changes";
import type { Entry } from "./ipc";

const kinds = (t: string) => Object.fromEntries([...values(t).kinds].map(([k, v]) => [k, [...v]]));

test("numbers are read as digits or as words", () => {
  expect(kinds("Fixed price, forty two thousand, launch on the ninth of March")).toEqual({
    date: ["3-9"],
    amount: ["42000"],
  });
  expect(kinds("$42,000 or 48k by March 21st in five weeks")).toEqual({
    date: ["3-21"],
    amount: ["42000", "48000"],
    week: ["5"],
  });
  expect(kinds("a 10% discount on the twenty first of June")).toEqual({ date: ["6-21"], percent: ["10"] });
  expect(kinds("one of us will call")).toEqual({});
});

let n = 0;
const said = (day: number, text: string): Entry => ({
  point: {
    id: `p${n++}`,
    section: "",
    kind: "decision",
    text,
    owner: null,
    done: false,
    due: null,
    lineIds: [],
  },
  side: "decision",
  meetingId: `m${day}`,
  title: "",
  startedAt: day,
  startMs: 0,
  endMs: 1,
  audio: true,
});
const pairs = (e: Entry[]) => changes(e).map((c) => [c.before.point.text, c.now.point.text]);

test("a new price or date on the same subject is a change", () => {
  const a = said(1, "Quote a fixed price of forty two thousand dollars.");
  const b = said(2, "Fixed price goes up to $48,000.");
  expect(standing([a, b])).toEqual([b]);
  const c = said(1, "Move the launch of the portal to the ninth of March.");
  const d = said(3, "Portal launch is the 16th of March.");
  expect(pairs([a, b, c, d])).toEqual([
    [c.point.text, d.point.text],
    [a.point.text, b.point.text],
  ]);
});

test("the same figure, another subject or the same meeting is no change", () => {
  expect(pairs([said(1, "Fixed price of 42 thousand."), said(2, "Fixed price is $42,000.")])).toEqual([]);
  expect(
    pairs([said(1, "Travel budget is $2,000."), said(2, "Fixed price for training is $9,000.")]),
  ).toEqual([]);
  expect(pairs([said(1, "Fixed price of $42,000."), said(1, "Fixed price of $48,000.")])).toEqual([]);
});

test("each step of a series is told once", () => {
  const e = [1, 2, 3].map((i) => said(i, `Fixed price of $${40 + i},000.`));
  expect(pairs(e)).toEqual([
    [e[1]?.point.text, e[2]?.point.text],
    [e[0]?.point.text, e[1]?.point.text],
  ]);
});
