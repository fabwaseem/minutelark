// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "vitest";
import { keysFor } from "./platform";

test("shortcuts read as each system writes them", () => {
  expect(keysFor("Ctrl Shift R", false)).toBe("Ctrl Shift R");
  expect(keysFor("Ctrl Shift R", true)).toBe("⌘ ⇧ R");
  expect(keysFor("Ctrl M", true)).toBe("⌘ ⇧ M");
  expect(keysFor("Ctrl Y", true)).toBe("⌘ ⇧ Z");
  expect(keysFor("Space", true)).toBe("Space");
});
