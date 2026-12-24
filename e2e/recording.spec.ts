// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { copyFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { type App, answerOpen, launch, model, root } from "./app";

test.describe.configure({ mode: "serial" });
let app: App;
test.beforeAll(async () => {
  app = await launch("recording");
});
test.afterAll(() => app?.kill());

const start = async (title: string) => {
  const { page } = app;
  await page.keyboard.press("Control+Shift+R");
  await page.getByRole("textbox", { name: "Title" }).fill(title);
  const go = page.getByRole("dialog").getByRole("button", { name: "Start recording" });
  await expect(go).toBeDisabled();
  await page.getByRole("checkbox", { name: /Everyone knows/ }).check();
  await go.click();
  await expect(page.getByRole("status", { name: "Recording" })).toBeVisible();
};

test("records two tracks, with consent, notes and pause", async () => {
  const { page, data } = app;
  await start("Quarterly review");
  await expect(page.getByRole("button", { name: /^Recording\. Go/ })).toBeVisible();
  await expect(page.getByText("If someone joins late, tell them too.")).toBeVisible();
  // The meters follow the sound.
  await expect
    .poll(
      () =>
        page
          .locator("header .scale-x-0")
          .evaluateAll((all) =>
            all.map((m) => Number(/scaleX\(([\d.]+)/.exec((m as HTMLElement).style.transform)?.[1])),
          ),
      { timeout: 8000, intervals: [50] },
    )
    .toContainEqual(expect.closeTo(0.75, 0.25));
  await page.waitForTimeout(2000);
  await page.getByRole("textbox", { name: "Note" }).fill("Budget is tight");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Budget is tight")).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText("Nothing is being recorded until you resume.")).toBeVisible();
  await page.getByRole("button", { name: "Resume" }).click();
  await page.waitForTimeout(1500);
  await page.getByRole("textbox", { name: "Note" }).fill("typed but not entered");
  await page.getByRole("button", { name: "Stop and transcribe" }).click();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect(page.getByText("typed but not entered")).toBeVisible();
  const id = readdirSync(resolve(data, "audio"))[0] ?? "";
  const size = (t: number) => statSync(resolve(data, "audio", id, `track${t}.wav`)).size;
  expect(size(0)).toBe(size(1));
  expect(size(0)).toBeGreaterThan(32_000 * 3.5);
});

test("a crash while recording loses almost nothing", async () => {
  await start("Interrupted call");
  await app.page.getByRole("textbox", { name: "Note" }).fill("half a thought");
  await app.page.waitForTimeout(6000);
  await app.kill();
  app = await launch("recording", { fresh: false });
  const { page } = app;
  await page.locator("[data-meeting]", { hasText: "Interrupted call" }).click();
  const strip = page.getByText(/Everything up to 0:0\d was recovered/);
  await expect(strip).toBeVisible();
  const kept = Number((await strip.textContent())?.match(/0:0(\d)/)?.[1]);
  expect(kept).toBeGreaterThanOrEqual(5);
  await expect(page.getByText("half a thought")).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
});

test("closing while recording asks first", async () => {
  const { page } = app;
  await start("Closing test");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "You are still recording" })).toBeVisible();
  await page.getByRole("button", { name: "Keep recording" }).click();
  await expect(page.getByRole("status", { name: "Recording" })).toBeVisible();
  await page.keyboard.press("Control+Shift+R");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("imports audio and explains a file it cannot read", async () => {
  const { page } = app;
  answerOpen(resolve(root, ".fixtures/meeting/others.wav"));
  await page.keyboard.press("Control+i");
  await expect(page.getByLabel("Meeting title")).toHaveValue("others");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible({ timeout: 30_000 });
  answerOpen(resolve(root, "package.json"));
  await page.keyboard.press("Control+i");
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText(/not an audio or video file/),
  ).toBeVisible();
});

test("several short recordings in a row are all kept", async () => {
  const { page } = app;
  for (const title of ["Fifth", "Sixth", "Seventh"]) {
    await start(title);
    await page.waitForTimeout(900);
    await page.keyboard.press("Control+Shift+R");
    await expect(page.getByLabel("Meeting title")).toHaveValue(title);
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  }
});

test("speech becomes text, live and then accurately", async () => {
  test.skip(!model, "Set MINUTELARK_TEST_MODEL to a downloaded speech model.");
  test.setTimeout(240_000);
  await app.kill();
  app = await launch("speech");
  const { page, data } = app;
  if (!model) return;
  mkdirSync(resolve(data, "models"), { recursive: true });
  copyFileSync(model, resolve(data, "models", basename(model)));
  await page.reload();
  // Shortcuts work once the page is up, as after a normal start.
  await page.waitForSelector("nav[aria-label=Library]");
  await page.waitForTimeout(500);
  await start("Live draft");
  await expect(page.getByRole("log").locator("p").first()).toContainText(/morning|thanks/i, {
    timeout: 40_000,
  });
  await page.waitForTimeout(12_000);
  await page.getByRole("button", { name: "Stop and transcribe" }).click();
  await expect(page.getByText(/Transcribing accurately|Waiting to transcribe/)).toBeVisible();
  await expect(page.getByText(/Transcribing accurately|Waiting to transcribe/)).toBeHidden({
    timeout: 120_000,
  });
  await expect(page.locator("[data-line]").first()).toContainText(/morning/i);
});
