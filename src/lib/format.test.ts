// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, it } from "vitest";
import { bytes, clock, dayGroup, length, parseClock, plural } from "./format";

it("formats times", () => {
  expect(clock(0)).toBe("0:00");
  expect(clock(65_999)).toBe("1:05");
  expect(clock(3_723_000)).toBe("1:02:03");
  expect(length(20_000)).toBe("20 sec");
  expect(length(3_600_000)).toBe("1 h");
  expect(length(5_400_000)).toBe("1 h 30 min");
});
it("formats sizes and counts", () => {
  expect(bytes(59_721_011)).toBe("60 MB");
  expect(bytes(574_041_195)).toBe("574 MB");
  expect(bytes(1_500_000_000)).toBe("1.5 GB");
  expect(plural(1, "match", "matches")).toBe("1 match");
  expect(plural(2, "match", "matches")).toBe("2 matches");
});
it("groups by calendar day, not by 24 hours", () => {
  const now = new Date(2026, 6, 15, 9).getTime();
  expect(dayGroup(new Date(2026, 6, 15, 0, 5).getTime(), now)).toBe("Today");
  expect(dayGroup(new Date(2026, 6, 14, 23, 55).getTime(), now)).toBe("Yesterday");
  expect(dayGroup(new Date(2026, 6, 10).getTime(), now)).toBe("This week");
  expect(dayGroup(new Date(2025, 2, 1).getTime(), now)).toContain("2025");
});

it("reads typed times", () => {
  expect(parseClock("90")).toBe(5_400_000);
  expect(parseClock("12:30")).toBe(750_000);
  expect(parseClock(" 1:02:03 ")).toBe(3_723_000);
  for (const bad of ["", "abc", "1:2:3:4", "-5", "1:"]) expect(parseClock(bad)).toBeNull();
});
