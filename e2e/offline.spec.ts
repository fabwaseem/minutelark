// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { expect, test } from "@playwright/test";
import { launch } from "./app";

/** Everything is on this computer, so a lost connection must change nothing. */
test("the app keeps working when the network goes away", async () => {
  const app = await launch("offline");
  const { page } = app;
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.getByRole("button", { name: "Open the sample meeting" }).click();
    await expect(page.getByLabel("Meeting title")).toHaveValue("Hartwell proposal review", {
      timeout: 30_000,
    });
    await expect(page.locator("[data-line]").first()).toContainText("Good morning");
    await expect(page.locator("[data-meeting]")).toHaveCount(2);
    await page.locator('[data-line="0"] [data-w="0"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Write a note here" }).click();
    const note = page.getByRole("textbox", { name: /New note at/ });
    await note.fill("Written offline");
    await note.press("Enter");
    await expect(page.locator('[data-index="0"]')).toContainText("Written offline");
  } finally {
    await app.kill();
  }
});
