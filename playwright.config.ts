// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { defineConfig } from "@playwright/test";

/** Drives the real app over CDP. Build it first: `cargo build` in src-tauri. */
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 5000 },
  use: { actionTimeout: 5000 },
  reporter: "list",
  webServer: { command: "pnpm dev", url: "http://localhost:1432", reuseExistingServer: true },
});
