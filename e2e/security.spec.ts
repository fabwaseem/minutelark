// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "@playwright/test";
import { launch } from "./app";

test("hostile text stays text, and the page can reach nothing but the app", async () => {
  test.skip(!process.env.EMBEDDED, "The policy is part of the shipped page. Set EMBEDDED=1.");
  test.setTimeout(90_000);
  const app = await launch("security");
  const { page } = app;
  const evil = `<img src=x onerror="window.hit=1"><script>window.hit=1</script>`;
  try {
    await page.getByRole("button", { name: "Open the sample meeting" }).click();
    await page.locator("[data-line]").first().waitFor({ timeout: 45_000 });
    await page.getByLabel("Meeting title").fill(evil);
    await page.keyboard.press("Enter");
    await page.locator('[data-line="0"] [data-w="0"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Write a note here" }).click();
    const note = page.getByRole("textbox", { name: /New note at/ });
    await note.fill(evil);
    await note.press("Enter");
    await expect(page.locator('[data-index="0"]')).toContainText("<img src=x");
    await expect(page.locator("[data-meeting]", { hasText: "<img src=x" })).toBeVisible();
    const tried = await page.evaluate(async () => {
      const w = window as unknown as {
        hit?: number;
        inline?: number;
        __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<unknown> };
      };
      const s = document.createElement("script");
      s.textContent = "window.inline = 1";
      document.head.append(s);
      const refused = (p: Promise<unknown>) =>
        p.then(
          () => false,
          () => true,
        );
      const ask = (c: string, a?: unknown) => refused(w.__TAURI_INTERNALS__.invoke(c, a));
      return {
        ran: w.hit ?? w.inline ?? 0,
        web: await refused(fetch("https://example.com")),
        path: await ask("get_meeting", { id: "../../library" }),
        peaks: await ask("get_peaks", { id: "..\\..\\models", buckets: 10 }),
        deleted: await ask("delete_audio", { id: "../models" }),
        shell: await ask("plugin:shell|open", { path: "calc.exe" }),
        file: await ask("plugin:fs|read_text_file", { path: "C:/Windows/win.ini" }),
      };
    });
    expect(tried).toEqual({
      ran: 0,
      web: true,
      path: true,
      peaks: true,
      deleted: true,
      shell: true,
      file: true,
    });
  } finally {
    await app.kill();
  }
});
