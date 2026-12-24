// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { copyFileSync, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { type App, answerOpen, launch, model, root } from "./app";

test.describe.configure({ mode: "serial" });
let app: App;
test.beforeAll(async () => {
  app = await launch("account");
});
test.afterAll(() => app?.kill());

test("the account with a client shows both sides and what changed", async () => {
  const { page } = app;
  await page.getByRole("button", { name: "Open the sample meeting" }).click();
  await expect(page.locator("[data-line]").first()).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "Where things stand with Dana" }).click();
  const account = page.getByRole("main", { name: "Account with Dana" });
  await expect(account.getByRole("region", { name: "You owe" })).toContainText("2 open");
  await expect(account.getByRole("region", { name: "They owe" })).toContainText("Find out who signs");
  const changed = account.getByRole("region", { name: "Changed between calls" });
  await expect(changed.locator("[data-change]")).toHaveCount(2);
  await expect(changed).toContainText("$38,000");
  await expect(changed).toContainText("$42,000");
  await expect(account.getByRole("region", { name: "Still open" })).toContainText("weekend launch");
});

test("each promise plays from where it was said, and can be ticked off", async () => {
  const { page } = app;
  const mine = page.getByRole("region", { name: "You owe" });
  const item = mine.locator("[data-entry]", { hasText: "Update the plan" });
  await item.getByRole("button", { name: /^Hear/ }).click();
  await expect(item.getByRole("button", { name: /^Stop/ })).toBeVisible();
  // It stops by itself at the end of the sentence.
  await expect(item.getByRole("button", { name: /^Hear/ })).toBeVisible({ timeout: 15_000 });
  await item.getByRole("checkbox").click();
  await expect(mine).toContainText("1 open");
  await page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await expect(mine).toContainText("2 open");
  await item.getByRole("button", { name: "Hartwell proposal review" }).click();
  await expect(page.locator('[data-line="5"]')).toBeInViewport();
});

test("a follow-up email is ready to change and copy", async () => {
  const { page } = app;
  await page.getByRole("button", { name: "Write follow-up email" }).click();
  const text = page.getByRole("textbox", { name: "Email text" });
  await expect(text).toHaveValue(
    /^Hi Dana,[\s\S]*We agreed:[\s\S]*I will:[\s\S]*Update the plan[\s\S]*You will:/,
  );
  await page.keyboard.press("Escape");
  await expect(text).toBeHidden();
});

test("a folder's account is offered before the next recording", async () => {
  const { page } = app;
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Hartwell");
  await page.getByRole("button", { name: "Create folder" }).click();
  for (const title of ["Hartwell first call", "Hartwell proposal review"]) {
    await page.getByRole("button", { name: /^All meetings/ }).click();
    await page.locator("[data-meeting]", { hasText: title }).click();
    await page.getByRole("button", { name: "No folder" }).click();
    await page.getByRole("menuitem", { name: "Hartwell", exact: true }).click();
    await expect(page.getByRole("button", { name: "No folder" })).toBeHidden();
  }
  await page
    .getByRole("navigation", { name: "Library" })
    .getByRole("button", { name: /^Hartwell/ })
    .click();
  await page.keyboard.press("Control+Shift+R");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("you owe 2 and they owe 2, and 2 figures or dates changed");
  await sheet.getByRole("button", { name: "Read them first" }).click();
  await expect(page.getByRole("main", { name: "Account with Hartwell" })).toBeVisible();
});

test("a recording of two people becomes two speakers and a list of promises, offline", async () => {
  test.skip(!model, "Set MINUTELARK_TEST_MODEL to a downloaded speech model.");
  test.setTimeout(300_000);
  if (!model) return;
  mkdirSync(resolve(app.data, "models"), { recursive: true });
  copyFileSync(model, resolve(app.data, "models", basename(model)));
  const { page } = app;
  await page.reload();
  await page.waitForSelector("nav[aria-label=Library]");
  answerOpen(resolve(root, ".fixtures/room/room.wav"));
  await page.keyboard.press("Control+i");
  await expect(page.getByLabel("Meeting title")).toHaveValue("room", { timeout: 60_000 });
  await expect(page.locator("[data-point]").first()).toBeVisible({ timeout: 240_000 });
  const said = await page
    .locator("[data-line]")
    .evaluateAll((l) => l.map((x) => `${x.getAttribute("aria-label")} | ${x.textContent}`));
  console.log(said.join("\n"));
  console.log((await page.locator("[data-point]").allTextContents()).join("\n"));
  expect(new Set(said.map((s) => /^Speaker \d/.exec(s)?.[0])).size).toBe(2);
  await expect(page.locator("[data-point]", { hasText: /send it to Priya/i })).toContainText(/Due/);
});
