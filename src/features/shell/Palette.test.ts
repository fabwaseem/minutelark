// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({}) }));

it("matches the start of any word, in any order", async () => {
  const { matches } = await import("./Palette");
  expect(matches("Find and replace in transcript", "rep fi")).toBe(true);
  expect(matches("Find and replace in transcript", "place")).toBe(false);
  expect(matches("Réunion Müller", "mü")).toBe(true);
  expect(matches("Anything", "")).toBe(true);
});
