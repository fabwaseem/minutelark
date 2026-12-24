// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { launch } from "./app";

/** Fetches 60 MB from huggingface.co through the app itself. Run with DOWNLOAD=1. */
test.skip(!process.env.DOWNLOAD, "Set DOWNLOAD=1 to download a real speech model.");

test("downloads a model, stops, continues, checks it and removes it", async () => {
  test.setTimeout(300_000);
  const app = await launch("models");
  const { page, data } = app;
  try {
    await page.keyboard.press("Control+,");
    await page
      .getByRole("navigation", { name: "Settings pages" })
      .getByRole("button", { name: "Speech models" })
      .click();
    const row = page.locator("div.border-b", { hasText: "ggml-base.en-q5_1.bin" }).last();
    await row.getByRole("button", { name: "Download" }).click();
    await expect(row.getByText(/[1-9]\d* MB of 60 MB/)).toBeVisible({ timeout: 60_000 });
    await row.getByRole("button", { name: "Stop" }).click();
    await row.getByRole("button", { name: "Continue download" }).click();
    await expect(row.getByText(/Installed/)).toBeVisible({ timeout: 240_000 });
    const file = resolve(data, "models/ggml-base.en-q5_1.bin");
    expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toMatch(/^4baf70dd/);
    await row.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove model" }).click();
    await expect(row.getByRole("button", { name: "Download" })).toBeVisible();
    expect(existsSync(file)).toBe(false);
  } finally {
    await app.kill();
  }
});

test("a first-time user gets from an empty app to a transcript", async () => {
  test.setTimeout(300_000);
  const app = await launch("first-time");
  const { page } = app;
  try {
    const setup = page.getByRole("main").getByRole("region", { name: "Speech model" });
    await setup.getByRole("radio", { name: /Quick/ }).check();
    await setup.getByRole("button", { name: "Download 60 MB" }).click();
    await expect(page.getByRole("button", { name: /Speech model, \d+%/ })).toBeVisible();
    await expect(page.getByText("Speech model ready.")).toBeVisible({ timeout: 240_000 });
    await page.getByRole("button", { name: "New recording" }).first().click();
    await expect(page.getByRole("dialog").getByRole("region", { name: "Speech model" })).toBeHidden();
    await page.getByRole("checkbox", { name: /Everyone knows/ }).check();
    await page.getByRole("dialog").getByRole("button", { name: "Start recording" }).click();
    await expect(page.getByRole("log").locator("p").first()).toContainText(/morning|thanks/i, {
      timeout: 60_000,
    });
    await page.getByRole("button", { name: "Stop and transcribe" }).click();
    await expect(page.locator("[data-line]").first()).toContainText(/morning/i, { timeout: 120_000 });
    await expect(page.getByText(/Transcribing|Waiting/)).toHaveCount(0, { timeout: 120_000 });
    await page.locator('[data-line="0"] [data-w="0"]').click();
    await expect(page.locator("[data-now]")).toHaveCount(1);
  } finally {
    await app.kill();
  }
});
