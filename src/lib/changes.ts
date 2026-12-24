// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Finds what was said differently in a later meeting: a price, a date, a length of time. */
import type { Entry } from "./ipc";

const list = (s: string) => s.split(" ");
const ONES = list(
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen",
);
const TENS = ["", "", ...list("twenty thirty forty fifty sixty seventy eighty ninety")];
const ORDINALS = list(
  "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth",
);
const MONTHS = list("january february march april may june july august september october november december");
const UNITS = list("day week month year hour percent people seat");
const SCALE = new Map([
  ["hundred", 100],
  ["thousand", 1000],
  ["million", 1e6],
]);
const STOP = new Set(
  list(
    "about above after again agreed also because been before being could dollar dollars euro euros final first from have into just keep left make more most move moved much need only other over plan pound pounds quote rather said should some than that their them then there these they this those until want were what when will with would year your",
  ),
);

interface Values {
  /** Every number, by what it counts. */
  kinds: Map<string, Set<string>>;
  topic: Set<string>;
}

const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, "");
const isUnit = (w: string) => UNITS.find((u) => stem(u) === stem(w));

export function values(text: string): Values {
  const words = text
    .toLowerCase()
    .replace(/(\d),(?=\d{3})/g, "$1")
    .replace(/(\d)k\b/g, "$1 thousand")
    .replace(/%/g, " percent")
    .split(/[^a-z0-9.']+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
  const kinds = new Map<string, Set<string>>();
  const add = (kind: string, v: string) => kinds.set(kind, (kinds.get(kind) ?? new Set()).add(v));
  const topic = new Set<string>();
  const dayAt = (i: number): number | null => {
    const w = words[i] ?? "";
    const digits = /^(\d{1,2})(st|nd|rd|th)?$/.exec(w);
    if (digits) return Number(digits[1]);
    const simple = ORDINALS.indexOf(w) + 1;
    if (!simple) return null;
    const tens = TENS.indexOf(words[i - 1] ?? "-");
    return tens > 1 && simple < 10 ? tens * 10 + simple : simple;
  };
  const inDate = new Set<number>();
  words.forEach((w, i) => {
    const m = MONTHS.indexOf(w);
    if (m < 0) return;
    const before = words[i - 1] === "of" ? i - 2 : i - 1;
    const after = words[i + 1] === "the" ? i + 2 : i + 1;
    const at = dayAt(before) !== null ? before : after;
    const d = dayAt(at);
    if (d === null) return;
    add("date", `${m + 1}-${d}`);
    inDate.add(i).add(at);
    if (TENS.indexOf(words[at - 1] ?? "-") > 1) inDate.add(at - 1);
  });
  const small = (w: string): number | null => {
    if (/^\d+(\.\d+)?$/.test(w)) return Number(w);
    if (ONES.includes(w)) return ONES.indexOf(w);
    return TENS.indexOf(w) > 1 ? TENS.indexOf(w) * 10 : null;
  };
  let i = 0;
  while (i < words.length) {
    let total = 0;
    let part = 0;
    let j = i;
    for (; j < words.length && !inDate.has(j); j++) {
      const w = words[j] ?? "";
      const n = small(w);
      const scale = SCALE.get(w);
      if (n !== null) part += n;
      else if (scale && j > i) {
        part *= scale;
        if (scale >= 1000) {
          total += part;
          part = 0;
        }
      } else break;
    }
    const w = words[j] ?? "";
    if (j > i) {
      const unit = isUnit(w);
      if (unit) add(unit, String(total + part));
      else if (total + part >= 100) add("amount", String(total + part));
      i = j;
      continue;
    }
    if (!inDate.has(i) && w.length > 3 && !STOP.has(w) && !isUnit(w) && !SCALE.has(w)) topic.add(stem(w));
    i++;
  }
  return { kinds, topic };
}

export interface Change {
  now: Entry;
  before: Entry;
}

/** Decisions that still hold: a later call has not changed them. */
export function standing(entries: Entry[]): Entry[] {
  const replaced = new Set(changes(entries).map((c) => c.before.point.id));
  return entries.filter((e) => e.side === "decision" && !replaced.has(e.point.id));
}

/** Newest change first. Only different meetings are compared, on the same subject. */
export function changes(entries: Entry[]): Change[] {
  const all = entries
    .filter((e) => e.side !== "question")
    .map((e) => ({ e, v: values(e.point.text) }))
    .filter((x) => x.v.kinds.size)
    .sort((a, b) => b.e.startedAt - a.e.startedAt);
  const out: Change[] = [];
  const told = new Set<string>();
  all.forEach(({ e, v }, i) => {
    for (const old of all.slice(i + 1)) {
      if (old.e.meetingId === e.meetingId || told.has(old.e.point.id)) continue;
      if ([...v.topic].filter((w) => old.v.topic.has(w)).length < 2) continue;
      const both = [...v.kinds].filter(([k]) => old.v.kinds.has(k));
      if (!both.length) continue;
      // The latest word on the subject decides, whether it changed or not.
      if (both.some(([k, set]) => ![...set].some((x) => old.v.kinds.get(k)?.has(x)))) {
        out.push({ now: e, before: old.e });
        told.add(old.e.point.id);
      }
      return;
    }
  });
  return out;
}
