// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "@playwright/test";
import { launch } from "./app";

/** Getting a speech model on a first run. The last test downloads 60 MB, so it needs DOWNLOAD=1. */
test("the first run offers one choice per language, and can be skipped", async () => {
  const app = await launch("setup");
  const { page } = app;
  try {
    const setup = page.getByRole("region", { name: "Speech model" });
    await expect(setup.getByText("Recommended")).toHaveCount(1);
    await expect(setup.getByRole("radio", { name: /Accurate/ })).toBeChecked();
    await expect(setup.getByRole("button", { name: "Download 190 MB" })).toBeVisible();
    await setup.getByRole("radio", { name: /Quick/ }).check();
    await expect(setup.getByRole("button", { name: "Download 60 MB" })).toBeVisible();
    await setup.getByRole("button", { name: "Another language" }).click();
    await setup.getByRole("combobox", { name: "Language" }).click();
    await page.getByRole("option", { name: "German" }).click();
    await expect(setup.getByRole("combobox", { name: "Language" })).toContainText("German");
    await setup.getByRole("button", { name: "English", exact: true }).click();
    await expect(setup.getByRole("combobox")).toBeHidden();

    await setup.getByRole("button", { name: "Skip for now" }).click();
    await expect(setup).toBeHidden();
    await expect(page.getByText(/audio and notes, but no text/)).toBeVisible();
    await page.keyboard.press("Control+Shift+R");
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("textbox", { name: "Title" })).toBeFocused();
    await expect(sheet.getByText(/audio and notes, but no text/)).toBeVisible();
    await sheet.getByRole("button", { name: "Set up transcripts" }).click();
    await expect(sheet.getByRole("button", { name: "Download 190 MB" })).toBeVisible();
    await expect(sheet.getByRole("textbox", { name: "Title" })).toBeVisible();
  } finally {
    await app.kill();
  }
});

test("a recording made without a model is transcribed after the download", async () => {
  test.skip(!process.env.DOWNLOAD, "Set DOWNLOAD=1 to download a real speech model.");
  test.setTimeout(300_000);
  let app = await launch("setup-later");
  try {
    let { page } = app;
    await page.keyboard.press("Control+Shift+R");
    await page.getByRole("dialog").getByRole("textbox", { name: "Title" }).fill("Before the model");
    await page.getByRole("checkbox", { name: /Everyone knows/ }).check();
    await page.getByRole("dialog").getByRole("button", { name: "Start recording" }).click();
    await expect(page.getByText(/no live text without a speech model/)).toBeVisible();
    await page.waitForTimeout(12_000);
    await page.getByRole("button", { name: "Stop and transcribe" }).click();
    await expect(page.getByText(/Your recording is saved/)).toBeVisible();

    let setup = page.getByRole("region", { name: "Speech model" });
    await setup.getByRole("radio", { name: /Quick/ }).check();
    await setup.getByRole("button", { name: "Download 60 MB" }).click();
    await expect(setup.getByText("This meeting is transcribed as soon as this finishes.")).toBeVisible();
    await expect(setup.getByText(/^[1-9][\d.]* MB of 60 MB/)).toBeVisible({ timeout: 60_000 });
    await setup.getByRole("button", { name: "Stop" }).click();
    await expect(setup.getByRole("button", { name: /^Continue, \d+(\.\d)? MB left/ })).toBeVisible();

    // The part that arrived, and the meeting's place in line, outlive the app.
    await app.kill();
    app = await launch("setup-later", { fresh: false });
    page = app.page;
    await page.locator("[data-meeting]", { hasText: "Before the model" }).click();
    setup = page.getByRole("region", { name: "Speech model" });
    await setup.getByRole("button", { name: /^Continue, \d+(\.\d)? MB left/ }).click();
    await expect(page.locator("[data-line]").first()).toContainText(/morning/i, { timeout: 240_000 });
  } finally {
    await app.kill();
  }
});
