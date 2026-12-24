// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { type App, answerOpen, launch, root } from "./app";

const formats = resolve(root, ".fixtures/formats");
test.describe.configure({ mode: "serial" });
let app: App;
test.beforeAll(async () => {
  test.skip(!existsSync(formats), "Make them with scripts/make-formats.sh.");
  app = await launch("media");
});
test.afterAll(() => app?.kill());

test("imports common audio and video formats", async () => {
  test.setTimeout(120_000);
  const { page } = app;
  for (const f of [
    "mp3.mp3",
    "m4a.m4a",
    "flac.flac",
    "ogg.ogg",
    "wma.wma",
    "aac.aac",
    "video.mp4",
    "video.mov",
    "video.mkv",
    "webm.webm",
    "opus.opus",
    "aiff.aiff",
    "caf.caf",
    "wmv.wmv",
  ]) {
    answerOpen(resolve(formats, f));
    await page.keyboard.press("Control+i");
    await expect(page.getByLabel("Meeting title"), f).toHaveValue(f.split(".")[0] ?? "");
    await expect(page.getByRole("button", { name: "Play", exact: true }), f).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("header").getByText(/, 12 sec/), f).toBeVisible();
  }
});

test("a damaged video and a video without sound are explained", async () => {
  const { page } = app;
  await expect(page.getByRole("button", { name: "All meetings 14" })).toBeVisible();
  for (const [f, why] of [
    ["cut-short.mp4", /could not read the audio/],
    ["silent.mp4", /no sound in it/],
  ] as const) {
    answerOpen(resolve(formats, f));
    await page.keyboard.press("Control+i");
    await expect(page.getByRole("region", { name: "Notifications" }).getByText(why), f).toBeVisible({
      timeout: 10_000,
    });
    await page.locator("[aria-label=Dismiss]").first().click();
  }
  await expect(page.getByRole("button", { name: "All meetings 14" })).toBeVisible();
});

test("an AI key is kept by Windows, not in the app's files, and can be removed", async () => {
  const { page } = app;
  await page.keyboard.press("Control+,");
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "AI" }).click();
  await page.getByRole("radio", { name: /Another server/ }).click();
  const address = page.getByLabel("Server address");
  await address.fill("http://example.com");
  await address.press("Enter");
  await expect(page.getByRole("main").getByText(/without encryption/)).toBeVisible();
  await address.fill("http://localhost:9");
  await address.press("Enter");
  await expect(page.getByRole("main").getByText(/without encryption/)).toBeHidden();
  await page.getByLabel(/^API key/).fill("test-value-not-a-key");
  await page.getByLabel(/^API key/).press("Enter");
  const field = page.getByPlaceholder(/A key is saved/);
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("");
  const { readFileSync, readdirSync } = await import("node:fs");
  for (const f of readdirSync(app.data).filter((n) => n.startsWith("library.db")))
    expect(readFileSync(resolve(app.data, f)).includes("test-value-not-a-key"), f).toBe(false);
  await page.getByRole("button", { name: /^(Remove|Delete)/ }).click();
  await expect(page.getByPlaceholder("Paste your key")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("German speech is transcribed with an any-language model", async () => {
  const file = "ggml-base-q5_1.bin";
  const from = resolve(root, ".fixtures/models", file);
  test.skip(!existsSync(from), "Needs ggml-base-q5_1.bin in .fixtures/models.");
  test.setTimeout(180_000);
  const { page, data } = app;
  mkdirSync(resolve(data, "models"), { recursive: true });
  copyFileSync(from, resolve(data, "models", file));
  await page.reload();
  await page.waitForSelector("nav[aria-label=Library]");
  await page.waitForTimeout(500);
  await page.keyboard.press("Control+,");
  await page.getByRole("combobox", { name: /Language/ }).click();
  await page.getByRole("option", { name: "German" }).click();
  await page.keyboard.press("Escape");
  answerOpen(resolve(root, ".fixtures/german/german.mp3"));
  await page.keyboard.press("Control+i");
  await expect(page.locator("[data-line]").first()).toBeVisible({ timeout: 150_000 });
  const text = (await page.locator("[data-line]").allInnerTexts()).join(" ");
  console.log(text.replace(/\s+/g, " ").slice(0, 400));
  expect(text).toMatch(/\b(und|der|die|das|ist)\b/);
});
