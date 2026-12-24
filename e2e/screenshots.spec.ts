// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { copyFileSync, cpSync, mkdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Page, test } from "@playwright/test";
import { answerOpen, launch, root } from "./app";

/** Not a check. Run with SHOTS=1 to refresh .fixtures/screenshots. */
test.skip(!process.env.SHOTS, "Set SHOTS=1 to take screenshots.");
const out = resolve(root, ".fixtures/screenshots");

for (const theme of ["light", "dark"] as const)
  test(`screens in ${theme}`, async () => {
    test.setTimeout(120_000);
    mkdirSync(out, { recursive: true });
    const app = await launch(`shots-${theme}`);
    const { page } = app;
    const shot = async (name: string, park = true) => {
      if (park) await page.mouse.move(700, 4);
      await page.waitForTimeout(400);
      await page.screenshot({ path: resolve(out, `${name}-${theme}.png`) });
    };
    const settings = (p: Page, name: string) =>
      p.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name }).click();
    try {
      await page.keyboard.press("Control+,");
      await page.getByRole("combobox", { name: "Appearance" }).click();
      await page.getByRole("option", { name: theme === "dark" ? "Dark" : "Light" }).click();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await shot("01-welcome");
      await page.getByRole("button", { name: "Open the sample meeting" }).click();
      await page.locator('[data-line="5"] [data-w="3"]').click();
      await page.waitForTimeout(700);
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await shot("02-meeting");
      await page.keyboard.press("Control+f");
      await page.getByRole("textbox", { name: "Find in transcript" }).fill("migration");
      await shot("03-find");
      await page.keyboard.press("Escape");
      await page.locator('[data-line="8"] [data-w="2"]').click({ button: "right" });
      await page.getByRole("menuitem", { name: "Add to summary as" }).hover();
      await shot("04-line-menu", false);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Write follow-up email" }).click();
      await shot("61-follow-up");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Where things stand with Dana" }).click();
      await page.locator("[data-change]").first().waitFor();
      await shot("62-account");
      for (const [w, h] of [
        [1024, 700],
        [2560, 1440],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        await shot(`62-account-${w}`);
        if (w !== 2560) continue;
        await page.locator("[data-meeting]").first().click();
        await shot("02-meeting-2560");
        await page.getByRole("button", { name: "Where things stand with Dana" }).click();
      }
      await page.setViewportSize({ width: 1360, height: 860 });
      await page.locator("[data-meeting]").first().click();
      await page.keyboard.press("Control+k");
      await page.keyboard.type("re");
      await shot("05-palette");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+e");
      await shot("06-export");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await page.keyboard.press("Control+Shift+F");
      await page.keyboard.type("fixed price");
      await shot("07-search");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+Shift+R");
      await page.getByRole("textbox", { name: "Title" }).fill("Northgate kick-off");
      await shot("08-start");
      await page.getByRole("checkbox", { name: /Everyone knows/ }).check();
      await page.getByRole("dialog").getByRole("button", { name: "Start recording" }).click();
      const note = page.getByRole("textbox", { name: "Note" });
      await page.waitForTimeout(1500);
      await note.fill("Ask who signs off the budget");
      await note.press("Enter");
      await page.waitForTimeout(2500);
      await note.fill("Timeline feels tight, revisit in week two");
      await shot("09-recording");
      await page.getByRole("button", { name: "Stop and transcribe" }).click();
      await page.getByRole("button", { name: "Play", exact: true }).waitFor();
      await shot("10-no-transcript");
      await page.keyboard.press("Control+,");
      for (const [i, name] of [
        "Recording",
        "Speech models",
        "AI",
        "Templates",
        "Retention",
        "Data",
        "About",
      ].entries()) {
        await settings(page, name);
        if (name === "Retention") await page.getByRole("button", { name: "Add rule" }).click();
        if (name === "AI") {
          await page.getByRole("radio", { name: /Ollama/ }).click();
          await page.getByRole("alert").waitFor({ timeout: 10_000 });
        }
        await shot(`${11 + i}-settings-${name.toLowerCase().replace(" ", "-")}`);
      }
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+/");
      await shot("19-shortcuts");
    } finally {
      await app.kill();
    }
  });

/** The two-hour meeting, in the sizes people use. Needs scripts/make-long.py. */
for (const theme of ["light", "dark"] as const)
  test(`long meeting in ${theme}`, async () => {
    test.setTimeout(120_000);
    const data = resolve(root, `.fixtures/data/long-${theme}`);
    rmSync(data, { recursive: true, force: true });
    mkdirSync(data, { recursive: true });
    cpSync(resolve(root, ".fixtures/long"), data, { recursive: true });
    const app = await launch(`long-${theme}`, { fresh: false });
    const { page } = app;
    const shot = async (name: string) => {
      await page.waitForTimeout(400);
      await page.screenshot({ path: resolve(out, `${name}-${theme}.png`) });
    };
    const goTo = async (t: string) => {
      await page.keyboard.press("Control+g");
      await page.keyboard.type(t);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1700);
    };
    try {
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t;
      }, theme);
      await page.keyboard.press("Control+,");
      await page.getByRole("combobox", { name: "Appearance" }).click();
      await page.getByRole("option", { name: theme === "dark" ? "Dark" : "Light" }).click();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator("[data-meeting]").first().click();
      await page.locator("[data-line]").first().waitFor();
      await goTo("30:00");
      await page.locator("[data-line] [data-w='1']").nth(9).click();
      await page.waitForTimeout(900);
      const wave = page.getByRole("slider", { name: "Position" });
      const box = await wave.boundingBox();
      if (box) await page.mouse.move(box.x + box.width * 0.52, box.y + 10);
      await shot("20-two-hours");
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await page.getByRole("button", { name: /^In summary/ }).click();
      await shot("21-in-summary");
      await page.getByRole("button", { name: /^In summary/ }).click();
      await page
        .getByRole("button", { name: /^Action items/ })
        .first()
        .click();
      await shot("22-action-items");
      await page.getByRole("button", { name: /^All meetings/ }).click();
      await page.setViewportSize({ width: 1024, height: 700 });
      await shot("23-small-window");
      await page.keyboard.press("Control+b");
      await shot("24-small-window-list");
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 2560, height: 1440 });
      await shot("25-large-window");
    } finally {
      await app.kill();
    }
  });

/** Dialogs, errors and work in progress. Needs the base.en model in .fixtures/models. */
for (const theme of ["light", "dark"] as const)
  test(`states in ${theme}`, async () => {
    test.setTimeout(240_000);
    const name = `states-${theme}`;
    const file = "ggml-base.en-q5_1.bin";
    let app = await launch(name);
    let { page } = app;
    const shot = async (n: string) => {
      await page.mouse.move(700, 4);
      await page.waitForTimeout(400);
      await page.screenshot({ path: resolve(out, `${n}-${theme}.png`) });
    };
    const settings = (n: string) =>
      page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: n }).click();
    const more = async (n: string | RegExp) => {
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: n }).click();
    };
    const begin = async (title: string) => {
      await page.keyboard.press("Control+Shift+R");
      await page.getByRole("textbox", { name: "Title" }).fill(title);
      await page.getByRole("checkbox", { name: /Everyone knows/ }).check();
      await page.getByRole("dialog").getByRole("button", { name: "Start recording" }).click();
      await page.getByRole("status", { name: "Recording" }).waitFor();
    };
    try {
      const models = resolve(app.data, "models");
      mkdirSync(models, { recursive: true });
      copyFileSync(resolve(root, ".fixtures/models", file), resolve(models, file));
      await page.reload();
      await page.waitForSelector("nav[aria-label=Library]");
      await page.waitForTimeout(500);
      await page.keyboard.press("Control+,");
      await page.getByRole("combobox", { name: "Appearance" }).click();
      await page.getByRole("option", { name: theme === "dark" ? "Dark" : "Light" }).click();
      await shot("30-settings-general");
      await settings("Vocabulary");
      await page.getByRole("textbox", { name: "New term", exact: true }).fill("Hartwell");
      await page.getByRole("textbox", { name: "New term is misheard as" }).fill("heartwell, heart well");
      await page.keyboard.press("Enter");
      await shot("31-settings-vocabulary");
      await settings("Speech models");
      await shot("32-model-installed");
      await page.getByRole("button", { name: "Remove" }).click();
      await shot("33-remove-model");
      await page.getByRole("button", { name: "Keep it" }).click();
      await page.keyboard.press("Escape");

      await begin("Live draft with Hartwell");
      await page.getByRole("log").locator("p").nth(1).waitFor({ timeout: 60_000 });
      await page.keyboard.press("Control+d");
      await page.waitForTimeout(500);
      await shot("34-live-draft");
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await shot("35-close-warning");
      await page.getByRole("button", { name: "Keep recording" }).click();
      await page.keyboard.press("Control+Shift+R");
      await page.getByText(/Transcribing accurately/).waitFor();
      await shot("36-transcribing");
      await page.getByText(/Transcribing accurately/).waitFor({ state: "hidden", timeout: 120_000 });
      await shot("37-transcribed");
      await more(/Transcribe again/);
      await shot("38-transcribe-again");
      await page.keyboard.press("Escape");
      await more(/Delete audio only/);
      await shot("39-delete-audio");
      await page.keyboard.press("Escape");
      await more("Move to trash");
      await shot("40-trashed-toast");
      await page.getByRole("button", { name: /^Trash/ }).click();
      await page.locator("[data-meeting]").first().click({ button: "right" });
      await page.getByRole("menuitem", { name: /Delete permanently/ }).click();
      await shot("41-delete-for-good");
      await page.getByRole("dialog").getByRole("button", { name: "Delete permanently" }).click();
      await page.locator("[data-meeting]").first().waitFor({ state: "detached" });
      await shot("42-trash-empty");
      await page.getByRole("button", { name: /^All meetings/ }).click();
      await page.keyboard.press("Control+Shift+F");
      await page.keyboard.type("zeppelin");
      await shot("43-no-results");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Action items/ }).click();
      await shot("44-no-actions");
      await page.getByRole("button", { name: /^All meetings/ }).click();
      answerOpen(resolve(root, "package.json"));
      await page.keyboard.press("Control+i");
      await shot("45-import-error");

      await begin("Interrupted call");
      await page.waitForTimeout(4000);
      await app.kill();
      // A damaged model file of the right size.
      truncateSync(resolve(models, file), 0);
      writeFileSync(resolve(models, file), Buffer.alloc(59_721_011));
      app = await launch(name, { fresh: false });
      page = app.page;
      await page.locator("[data-meeting]", { hasText: "Interrupted call" }).click();
      await shot("46-recovered");
      await page.getByRole("button", { name: "Try again" }).click();
      await page.waitForTimeout(2500);
      await shot("47-transcription-failed");
    } finally {
      await app.kill();
    }
  });

/** The whole window at 150% scaling, as Windows would draw it. */
test("scaled to 150%", async () => {
  test.setTimeout(60_000);
  const data = resolve(root, ".fixtures/data/scaled");
  rmSync(data, { recursive: true, force: true });
  cpSync(resolve(root, ".fixtures/long"), data, { recursive: true });
  const app = await launch("scaled", {
    fresh: false,
    env: {
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-port=9332 --mute-audio --force-device-scale-factor=1.5",
    },
  });
  const { page } = app;
  const shot = async (n: string) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: resolve(out, `${n}.png`) });
  };
  try {
    console.log(await page.evaluate(() => `${innerWidth}x${innerHeight} at ${devicePixelRatio}`));
    await page.locator("[data-meeting]").first().click();
    await shot("26-scaled-150");
    await page.keyboard.press("Control+Shift+R");
    await shot("27-scaled-150-start");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+,");
    await page
      .getByRole("navigation", { name: "Settings pages" })
      .getByRole("button", { name: "Speech models" })
      .click();
    await shot("28-scaled-150-settings");
  } finally {
    await app.kill();
  }
});

/** Choosing a speech model. Downloads a little of the real file, then stops. */
for (const theme of ["light", "dark"] as const)
  test(`model setup in ${theme}`, async () => {
    test.setTimeout(120_000);
    const app = await launch(`setup-shots-${theme}`);
    const { page } = app;
    const shot = async (n: string) => {
      await page.mouse.move(700, 4);
      await page.waitForTimeout(400);
      await page.screenshot({ path: resolve(out, `${n}-${theme}.png`) });
    };
    try {
      await page.keyboard.press("Control+,");
      await page.getByRole("combobox", { name: "Appearance" }).click();
      await page.getByRole("option", { name: theme === "dark" ? "Dark" : "Light" }).click();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      const setup = page.getByRole("region", { name: "Speech model" });
      await setup.getByRole("button", { name: "Another language" }).click();
      await shot("48-setup-other-language");
      await setup.getByRole("button", { name: "English", exact: true }).click();
      await setup.getByRole("button", { name: "Skip for now" }).click();
      await shot("49-setup-skipped");
      await page.getByRole("button", { name: "Set up transcripts" }).click();
      await page.keyboard.press("Control+Shift+R");
      await page.getByRole("checkbox", { name: /Everyone knows/ }).check();
      await page.getByRole("dialog").getByRole("button", { name: "Start recording" }).click();
      await page.waitForTimeout(4000);
      await shot("50-recording-no-model");
      await page.getByRole("button", { name: "Stop and transcribe" }).click();
      await page.getByText(/Your recording is saved/).waitFor();
      await page.setViewportSize({ width: 1024, height: 700 });
      await shot("51-setup-small-window");
      await page.keyboard.press("Control+Shift+R");
      await shot("52-start-small-window");
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 1360, height: 860 });
      await setup.getByRole("button", { name: "Download 190 MB" }).click();
      await setup.getByText(/^[1-9][\d.]* MB of 190 MB/).waitFor({ timeout: 60_000 });
      await shot("53-downloading");
      await setup.getByRole("button", { name: "Stop" }).click();
      await setup.getByRole("button", { name: /^Continue/ }).waitFor();
      await shot("54-download-stopped");
    } finally {
      await app.kill();
    }
  });
