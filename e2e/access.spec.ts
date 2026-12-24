// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { launch, root } from "./app";

const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
interface Found {
  id: string;
  impact: string;
  nodes: { html: string; failureSummary: string }[];
}

/** WCAG 2.2 A and AA rules that a program can check. */
async function check(page: Page, screen: string) {
  // Colours are read after fades have ended.
  await page.waitForTimeout(500);
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: axe }).catch(() => {});
  if (!(await page.evaluate(() => "axe" in window)))
    await page.evaluate((await import("node:fs")).readFileSync(axe, "utf8"));
  const found = await page.evaluate(async () => {
    const a = (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<unknown> } }).axe;
    const r = (await a.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
    })) as { violations: Found[]; passes: unknown[] };
    return { bad: r.violations, passes: r.passes.length };
  });
  const text = found.bad.flatMap((v) =>
    v.nodes.slice(0, 4).map((n) => `${v.id} (${v.impact}): ${n.html.slice(0, 160)}\n  ${n.failureSummary}`),
  );
  console.log(`${screen}: ${found.passes} rules passed, ${found.bad.length} failed`);
  expect.soft(text, screen).toEqual([]);
}

for (const theme of ["light", "dark"] as const)
  test(`every main screen meets the automated accessibility rules in ${theme}`, async () => {
    test.setTimeout(180_000);
    const app = await launch(`access-${theme}`);
    const { page } = app;
    try {
      await page.keyboard.press("Control+,");
      await page.getByRole("combobox", { name: "Appearance" }).click();
      await page.getByRole("option", { name: theme === "dark" ? "Dark" : "Light" }).click();
      await check(page, "Settings, General");
      for (const name of [
        "Recording",
        "Speech models",
        "Vocabulary",
        "AI",
        "Templates",
        "Retention",
        "Data",
        "About",
      ]) {
        await page
          .getByRole("navigation", { name: "Settings pages" })
          .getByRole("button", { name, exact: true })
          .click();
        await check(page, `Settings, ${name}`);
      }
      await page.keyboard.press("Escape");
      await check(page, "Welcome");
      await page.getByRole("button", { name: "Open the sample meeting" }).click();
      await page.locator("[data-point]").first().waitFor({ timeout: 45_000 });
      await check(page, "Meeting");
      await page.keyboard.press("Control+f");
      await page.getByRole("textbox", { name: "Find in transcript" }).fill("migration");
      await check(page, "Find");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Write follow-up email" }).click();
      await check(page, "Follow-up email");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+e");
      await check(page, "Export");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+k");
      await page.keyboard.type("dana");
      await check(page, "Palette");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+/");
      await check(page, "Shortcuts");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Where things stand with Dana" }).click();
      await page.locator("[data-change]").first().waitFor();
      await check(page, "Account");
      await page.getByRole("button", { name: /^Action items/ }).click();
      await check(page, "Action items");
      await page.keyboard.press("Control+Shift+F");
      await page.keyboard.type("fixed price");
      await check(page, "Search");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+Shift+R");
      await page.getByRole("textbox", { name: "Title" }).fill("Access");
      await check(page, "Start recording");
      await page.getByRole("checkbox", { name: /Everyone knows/ }).check();
      await page.getByRole("dialog").getByRole("button", { name: "Start recording" }).click();
      await page.getByRole("status", { name: "Recording" }).waitFor();
      await check(page, "Recording");
      await page.keyboard.press("Control+Shift+R");
      await page.getByRole("button", { name: "Play", exact: true }).waitFor();
      await check(page, "No transcript");
    } finally {
      await app.kill();
    }
  });

test("the main job works with the keyboard alone, and focus is always visible", async () => {
  test.setTimeout(90_000);
  const app = await launch("keyboard");
  const { page } = app;
  const focused = () =>
    page.evaluate(() => {
      const e = document.activeElement as HTMLElement;
      const s = getComputedStyle(e);
      return {
        name: e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "",
        ring: (s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none",
      };
    });
  const tabTo = async (name: RegExp) => {
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press("Tab");
      const f = await focused();
      if (name.test(f.name)) {
        expect(f.ring, `${f.name} shows focus`).toBe(true);
        return;
      }
    }
    throw new Error(`Tab never reached ${name}`);
  };
  try {
    await tabTo(/^Open the sample meeting/);
    await page.keyboard.press("Enter");
    await page.locator("[data-point]").first().waitFor({ timeout: 45_000 });
    await tabTo(/^Where things stand with Dana/);
    await page.keyboard.press("Enter");
    await page.locator("[data-change]").first().waitFor();
    await tabTo(/^Kept: /);
    await page.keyboard.press("Space");
    await expect(page.getByRole("region", { name: "You owe" })).toContainText("1 open");
    await tabTo(/^Hear /);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^Stop “/ })).toBeVisible();
  } finally {
    await app.kill();
  }
});

test("Windows contrast themes and reduced motion", async () => {
  test.setTimeout(90_000);
  const data = resolve(root, ".fixtures/data/contrast");
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  cpSync(resolve(root, ".fixtures/long"), data, { recursive: true });
  const app = await launch("contrast", { fresh: false });
  const { page } = app;
  try {
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await page.locator("[data-meeting]").first().click();
    await page.locator("[data-line]").first().waitFor();
    await page.waitForTimeout(500);
    await page.screenshot({ path: resolve(root, ".fixtures/screenshots/60-contrast.png") });
    const moving = await page.evaluate(
      () => document.getAnimations().filter((a) => a.playState === "running").length,
    );
    expect(moving).toBe(0);
  } finally {
    await app.kill();
  }
});
