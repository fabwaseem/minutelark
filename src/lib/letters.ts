// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Text to hand over: the follow-up email after a call, and a client's account. */
import { standing } from "./changes";
import { day } from "./format";
import type { Account, Entry, FullMeeting, Point } from "./ipc";

const QUESTIONS = "Open questions";
const unnamed = (n: string) => /^(others|you|speaker \d+)$/i.test(n);
const plain = (s: string) => s.toLowerCase().replace(/[.?!\s]+$/, "");

/** "Send you the plan", said by them, is "send me the plan" when I write it down. */
export function swapSides(text: string): string {
  const verb =
    /^(are|were|have|had|need|want|said|asked|can|could|will|would|should|think|sent|gave|do|did|like|prefer|mentioned)$/i;
  const words = text.split(" ");
  return words
    .map((w, i) => {
      const [, core = "", rest = ""] = /^([A-Za-z']+)(.*)$/.exec(w) ?? [];
      const next = words[i + 1]?.replace(/[^A-Za-z]/g, "") ?? "";
      const to: Record<string, string> = {
        you: !rest && verb.test(next) ? "I" : "me",
        your: "my",
        yours: "mine",
        yourself: "myself",
        me: "you",
        my: "your",
        mine: "yours",
        myself: "yourself",
        i: "you",
        "i'll": "you will",
        "i'm": "you are",
      };
      const out = to[core.toLowerCase()];
      if (!out) return w;
      return (/^[A-Z]/.test(core) && i === 0 ? (out[0]?.toUpperCase() ?? "") + out.slice(1) : out) + rest;
    })
    .join(" ");
}

export function followUp(m: FullMeeting): string {
  const speaker = (id: string) => m.speakers.find((s) => s.id === id);
  const mine = (name: string | null) => {
    const n = name?.toLowerCase();
    return (
      n === "you" ||
      (m.meeting.source !== "imported" && m.speakers.some((s) => s.track === 0 && s.name.toLowerCase() === n))
    );
  };
  const written = (p: Point) => {
    const said = p.lineIds
      .flatMap((id) => m.lines.find((l) => l.id === id) ?? [])
      .find((l) => l.text.toLowerCase().includes(plain(p.text)));
    const by = said && speaker(said.speakerId);
    return by && !mine(by.name) ? swapSides(p.text) : p.text;
  };
  const others = [...new Set([...m.people, ...m.speakers.map((s) => s.name)])].filter(
    (n) => !unnamed(n) && !mine(n),
  );
  const list = (title: string, points: Point[]) =>
    points.length ? [`${title}\n${points.map((p) => `- ${written(p)}`).join("\n")}`] : [];
  const actions = m.points.filter((p) => p.kind === "action" && !p.done);
  const owners = [...new Set(actions.filter((p) => !mine(p.owner)).map((p) => p.owner ?? ""))];
  const first = (n: string) => n.split(" ")[0] ?? n;
  const greeting =
    others.length === 0
      ? "Hello,"
      : others.length < 4
        ? `Hi ${new Intl.ListFormat("en").format(others.map(first))},`
        : "Hi all,";
  const when = new Date(m.meeting.startedAt).toLocaleDateString("en", { day: "numeric", month: "long" });
  return [
    greeting,
    `Thank you for your time on ${when}. This is what I have down. Tell me if I got anything wrong.`,
    ...list(
      "We agreed:",
      m.points.filter((p) => p.kind === "decision"),
    ),
    ...list(
      "I will:",
      actions.filter((p) => mine(p.owner)),
    ),
    ...owners.flatMap((o) =>
      list(
        !o
          ? "Also to do:"
          : owners.length === 1 && (unnamed(o) || others.length === 1)
            ? "You will:"
            : `${o} will:`,
        actions.filter((p) => !mine(p.owner) && (p.owner ?? "") === o),
      ),
    ),
    ...list(
      "Still open:",
      m.points.filter((p) => p.section === QUESTIONS && !p.done),
    ),
    "Best wishes",
  ].join("\n\n");
}

/** Whole days from today to a due date. Negative when it has passed. */
export function daysTo(due: string, now = Date.now()): number {
  const [y = 0, m = 1, d = 1] = due.split("-").map(Number);
  return Math.round((new Date(y, m - 1, d).getTime() - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
}
export function dueText(due: string, now = Date.now()): string {
  const n = daysTo(due, now);
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  const [y = 0, m = 1, d = 1] = due.split("-").map(Number);
  const date = day(new Date(y, m - 1, d).getTime());
  return n < 0 ? `Was due ${date}, ${-n} ${n === -1 ? "day" : "days"} ago` : `Due ${date}`;
}

/** What is due first, then what has no date, newest first. */
export const byDue = (a: Entry, b: Entry) =>
  (a.point.due ?? "9999").localeCompare(b.point.due ?? "9999") || b.startedAt - a.startedAt;

export function accountText(name: string, a: Account): string {
  const row = (e: Entry) =>
    `- ${e.side === "theirs" && e.point.owner && !unnamed(e.point.owner) ? `${e.point.owner}: ` : ""}${e.point.text} (${day(e.startedAt)}${e.point.due ? `, ${dueText(e.point.due).toLowerCase()}` : ""})`;
  const part = (title: string, entries: Entry[]) =>
    entries.length ? [`${title}\n${entries.map(row).join("\n")}`] : [];
  const open = (side: Entry["side"]) => a.entries.filter((e) => e.side === side && !e.point.done).sort(byDue);
  return [
    name,
    ...part("I owe", open("mine")),
    ...part("They owe", open("theirs")),
    ...part("Still open", open("question")),
    ...part("Decided", standing(a.entries)),
  ].join("\n\n");
}
