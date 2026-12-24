// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { type App, launch, root } from "./app";

/** A two-hour, four-person meeting. Make it with scripts/make-long.py. */
test.describe.configure({ mode: "serial" });
let app: App;
test.beforeAll(async () => {
  const data = resolve(root, ".fixtures/data/reading");
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  cpSync(resolve(root, ".fixtures/long"), data, { recursive: true });
  app = await launch("reading", { fresh: false });
});
test.afterAll(() => app?.kill());
const top = () => app.page.getByRole("status", { name: "Time at the top of the page" });

test("a two-hour meeting opens with pages, and time jumps land in the right place", async () => {
  const { page } = app;
  await page.locator("[data-meeting]").first().click();
  const begun = Date.now();
  await expect(page.locator("[data-line]").first()).toBeVisible();
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>("[role=slider] canvas");
    const g = c?.getContext("2d");
    return !!c?.width && !!g?.getImageData(0, 0, c.width, c.height).data.some((v) => v);
  });
  console.log(`two-hour waveform drawn after ${Date.now() - begun} ms`);
  await page.keyboard.press("Control+g");
  await page.keyboard.type("1:20:00");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("separator", { name: "Page 9, from 1:20:00" })).toBeInViewport();
  await expect(top()).toHaveText(/^1:(19|20)/);
  await page.keyboard.press("Control+g");
  await page.keyboard.type("9:99:99");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Go to a time" })).toHaveAttribute("aria-invalid", "true");
});

test("playing late in the recording starts at once and offers a way back", async () => {
  const { page } = app;
  const word = page.locator("[data-line] [data-w='0']").nth(8);
  const begun = Date.now();
  await word.click();
  await expect(page.locator("[data-now]")).toHaveCount(1);
  console.log(`played 80 minutes in after ${Date.now() - begun} ms`);
  await page.locator('[aria-label="Transcript"]').hover();
  await page.mouse.wheel(0, 9000);
  const back = page.getByRole("button", { name: "Back to playback" });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.locator("[data-now]")).toBeInViewport();
  await expect(back).toBeHidden();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
});

test("filters by speaker, summary and notes, and jumps bring hidden lines back", async () => {
  const { page } = app;
  const lines = page.locator("[data-line]");
  // Names are chips when they fit and a menu when they do not.
  await page.getByRole("button", { name: "Everyone" }).first().click();
  await page.getByRole("menuitem", { name: /^Priya Raman, \d+%/ }).click();
  await expect(lines.first()).toHaveAttribute("aria-label", /^Priya Raman/);
  for (const l of await lines.all()) expect(await l.getAttribute("aria-label")).toMatch(/^Priya Raman/);
  await page.getByRole("button", { name: /^In summary/ }).click();
  // Every row drawn is one the summary rests on.
  const cited = page
    .locator("[data-index]")
    .filter({ has: page.getByRole("button", { name: /^Show in summary/ }) });
  await expect(page.locator("[data-index]").first()).toBeVisible();
  expect(await cited.count()).toBe(await page.locator("[data-index]").count());
  await page.getByRole("button", { name: /^With notes/ }).click();
  await expect(page.locator("[data-note]").first()).toBeVisible();
  // A summary link points at a line this filter hides.
  await page.locator("[data-point]").first().getByRole("button", { name: /Go to/ }).first().click();
  await expect(page.getByRole("button", { name: /^With notes/ })).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-line].bg-blue-wash")).toBeInViewport();
});

test("a line leads back to its summary point", async () => {
  const { page } = app;
  await page.getByRole("button", { name: /^In summary/ }).click();
  await page
    .getByRole("button", { name: /^Show in summary\. Action item: Add 90-day/ })
    .first()
    .click();
  await expect(page.locator("[data-point].bg-blue-wash")).toContainText("Add 90-day expiry");
  await page.getByRole("button", { name: /^In summary/ }).click();
});

test("number keys say who spoke, and undo restores it", async () => {
  const { page } = app;
  await page.keyboard.press("Control+g");
  await page.keyboard.type("0:00");
  await page.keyboard.press("Enter");
  const line = page.locator('[data-line="0"]');
  await expect(line).toBeInViewport();
  const before = (await line.getAttribute("aria-label")) ?? "";
  const key = before.startsWith("Dana") ? "4" : "2";
  await line.focus();
  await page.keyboard.press(key);
  await expect(line).toHaveAttribute("aria-label", key === "2" ? /^Dana/ : /^Priya/);
  await expect(page.locator('[data-line="1"]')).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(line).toHaveAttribute("aria-label", before);
});

test("action items from every meeting are listed, and can be finished and undone", async () => {
  const { page } = app;
  await page
    .getByRole("button", { name: /^Action items/ })
    .first()
    .click();
  const list = page.getByRole("region", { name: "Action items" });
  const item = list.getByRole("checkbox", { name: /Print the fallback/ });
  await item.click();
  await expect(item).toBeHidden();
  await page.getByRole("region", { name: "Notifications" }).getByRole("button", { name: "Undo" }).click();
  await expect(item).toBeVisible();
  await list.getByRole("button", { name: /Send calendar invitations/ }).click();
  await expect(page.locator("[data-line].bg-blue-wash")).toBeInViewport();
  await page.getByRole("button", { name: /^All meetings/ }).click();
});

test("nothing clips or overflows at common sizes", async () => {
  const { page } = app;
  for (const [width, height] of [
    [960, 600],
    [1024, 700],
    [1280, 800],
    [1440, 900],
    [2560, 1440],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push("page is wider than the window");
      for (const el of document.querySelectorAll("button, input, h2, h3, [data-line]")) {
        const r = el.getBoundingClientRect();
        if (r.width && r.right > innerWidth + 1)
          out.push(`${el.textContent?.slice(0, 40)} ends at ${r.right}`);
      }
      const line = document.querySelector("[data-line] .on-rule")?.getBoundingClientRect();
      if (line && line.width < 300) out.push(`speech is only ${line.width}px wide`);
      return out;
    });
    expect(bad, `${width}x${height}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.keyboard.press("Control+b");
  await expect(page.locator("[data-meeting]").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-meeting]")).toHaveCount(0);
});
