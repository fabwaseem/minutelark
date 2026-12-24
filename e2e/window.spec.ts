// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { launch, root } from "./app";

/** Talks to the native overlay directly, so the real mouse is never moved. */
const NATIVE = `
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
}
"@
$top = (Get-Process -Id PID).MainWindowHandle
$b = [W]::FindWindowEx($top, [IntPtr]::Zero, "MinutelarkMaxButton", [NullString]::Value)
$first = [W]::GetWindow($top, 5) -eq $b
$hit = [W]::SendMessage($b, 0x84, [IntPtr]::Zero, [IntPtr]::Zero)
$was = [W]::IsZoomed($top)
[void][W]::SendMessage($b, 0xA2, [IntPtr]9, [IntPtr]::Zero)
Start-Sleep -Milliseconds 500
$now = [W]::IsZoomed($top)
[void][W]::SendMessage($b, 0xA2, [IntPtr]9, [IntPtr]::Zero)
"$first $hit $was $now"
[Console]::Error.WriteLine("top $top button $b")
`;

test("Windows sees our maximise button, so snap layouts appear", async () => {
  const app = await launch("window");
  try {
    const run = spawnSync("powershell", ["-NoProfile", "-Command", NATIVE.replace("PID", String(app.pid))], {
      encoding: "utf8",
    });
    // On top of the webview, reports HTMAXBUTTON (9), and a click maximises.
    expect(run.stdout.trim(), run.stderr).toBe("True 9 False True");
  } finally {
    await app.kill();
  }
});

test("a 5,000-line transcript opens and scrolls smoothly", async () => {
  const data = resolve(root, ".fixtures/data/long");
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  copyFileSync(resolve(root, ".fixtures/five-thousand.db"), resolve(data, "library.db"));
  const app = await launch("long", { fresh: false });
  const { page } = app;
  try {
    const begun = Date.now();
    await page.locator("[data-meeting]").first().click();
    await expect(page.locator("[data-line]").first()).toBeVisible();
    const opened = Date.now() - begun;
    const frames = await page.evaluate(async () => {
      const box = document.querySelector('[aria-label="Transcript"]')?.parentElement;
      if (!box) return [];
      const out: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 240; i++) {
        box.scrollTop += 180;
        await new Promise(requestAnimationFrame);
        const t = performance.now();
        out.push(t - last);
        last = t;
      }
      return out.sort((a, b) => a - b);
    });
    const p = (q: number) => Math.round((frames[Math.floor(frames.length * q)] ?? 0) * 10) / 10;
    console.log(`opened in ${opened} ms, frame median ${p(0.5)} ms, p95 ${p(0.95)} ms, worst ${p(0.999)} ms`);
    expect(opened).toBeLessThan(1500);
    expect(p(0.5)).toBeLessThan(17.5);
    expect(p(0.95)).toBeLessThan(34);
    const t = Date.now();
    await page.keyboard.press("Control+Shift+F");
    await page.keyboard.type("zeppelin");
    await expect(page.getByText("1 match", { exact: true })).toBeVisible();
    console.log(`search found one line in ${Date.now() - t} ms`);
  } finally {
    await app.kill();
  }
});

test("a year of 600 meetings with long names stays quick and tidy", async () => {
  test.skip(!existsSync(resolve(root, ".fixtures/many.db")), "Make it with scripts/make-long.py.");
  const data = resolve(root, ".fixtures/data/many");
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  copyFileSync(resolve(root, ".fixtures/many.db"), resolve(data, "library.db"));
  const app = await launch("many", { fresh: false });
  const { page } = app;
  try {
    await page.locator("[data-meeting]").nth(1).click();
    await expect(page.locator("[data-line]").first()).toBeVisible();
    const t = Date.now();
    await page
      .getByRole("button", { name: /^Action items/ })
      .first()
      .click();
    await expect(page.getByRole("checkbox", { name: /^Done:/ }).first()).toBeVisible();
    console.log(`200 action items listed in ${Date.now() - t} ms`);
    if (process.env.SHOTS)
      await page.screenshot({ path: resolve(root, ".fixtures/screenshots/29-many-actions.png") });
    await page.getByRole("button", { name: /^All meetings/ }).click();
    await page.locator("[data-meeting]").first().waitFor();
    const list = page.getByRole("region", { name: "All meetings" });
    const worst = await list.evaluate(async (el) => {
      const box = el.querySelector<HTMLElement>(".overflow-y-auto");
      if (!box) throw new Error("no list");
      let worst = 0;
      let last = performance.now();
      for (let i = 0; i < 120; i++) {
        box.scrollTop += 300;
        await new Promise(requestAnimationFrame);
        worst = Math.max(worst, performance.now() - last);
        last = performance.now();
      }
      return worst;
    });
    console.log(`slowest frame scrolling 600 meetings: ${worst.toFixed(1)} ms`);
    expect(worst).toBeLessThan(80);
    const spill = await page.evaluate(() =>
      [...document.querySelectorAll("nav button, [data-meeting]")]
        .filter((b) => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)
        .map((b) => b.textContent),
    );
    expect(spill).toEqual([]);
    if (process.env.SHOTS)
      await page.screenshot({ path: resolve(root, ".fixtures/screenshots/29-many-meetings.png") });
  } finally {
    await app.kill();
  }
});
