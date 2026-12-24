// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "vitest";
import type { FullMeeting, Point } from "./ipc";
import { daysTo, dueText, followUp, swapSides } from "./letters";

const at = new Date(2026, 2, 3, 10).getTime();

test("words change sides when the other person said them", () => {
  expect(swapSides("Ask Daniel tomorrow and copy you in.")).toBe("Ask Daniel tomorrow and copy me in.");
  expect(swapSides("Send you what you need for your file.")).toBe("Send me what I need for my file.");
  expect(swapSides("Send me my copy.")).toBe("Send you your copy.");
  expect(swapSides("Tell you, then call.")).toBe("Tell me, then call.");
});

test("due dates read as a person would say them", () => {
  expect(daysTo("2026-03-01", at)).toBe(-2);
  expect(dueText("2026-03-03", at)).toBe("Due today");
  expect(dueText("2026-03-04", at)).toBe("Due tomorrow");
  expect(dueText("2026-03-02", at)).toContain("1 day ago");
});

function meeting(points: Partial<Point>[], names = ["You", "Dana"]): FullMeeting {
  const line = (id: string, speakerId: string, text: string) => ({
    id,
    speakerId,
    startMs: 0,
    endMs: 1,
    text,
    words: [],
    edited: false,
  });
  return {
    meeting: { startedAt: at, source: "recorded" } as FullMeeting["meeting"],
    speakers: names.map((name, track) => ({ id: `s${track}`, track, name })),
    lines: [
      line("a", "s0", "Can you send me the signed copy?"),
      line("b", "s1", "Yes. I will ask Daniel tomorrow and copy you in."),
      line("c", "s0", "I will update the plan and send it to you."),
    ],
    notes: [],
    people: [],
    tags: [],
    points: points.map((p, i) => ({
      id: `p${i}`,
      section: "Action items",
      kind: "action",
      text: "",
      owner: null,
      done: false,
      due: null,
      lineIds: [],
      ...p,
    })),
  };
}

test("the follow-up speaks from my side", () => {
  const text = followUp(
    meeting([
      { kind: "decision", section: "Decisions", text: "Fixed price." },
      { text: "Update the plan and send it to you.", owner: "You", lineIds: ["c"] },
      { text: "Ask Daniel tomorrow and copy you in.", owner: "Dana", lineIds: ["a", "b"] },
      { text: "Send me the signed copy.", owner: "Dana", lineIds: ["a", "b"] },
      { text: "Already done.", owner: "You", done: true },
    ]),
  );
  expect(text).toContain("Hi Dana,");
  expect(text).toContain("We agreed:\n- Fixed price.");
  expect(text).toContain("I will:\n- Update the plan and send it to you.");
  expect(text).toContain("You will:\n- Ask Daniel tomorrow and copy me in.\n- Send me the signed copy.");
  expect(text).not.toContain("Already done");
});

test("nobody is greeted by a placeholder name", () => {
  const text = followUp(meeting([{ text: "Send it.", owner: "Others" }], ["You", "Others"]));
  expect(text.startsWith("Hello,")).toBe(true);
  expect(text).toContain("You will:\n- Send it.");
});
