// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { type App, dialogs, launch, saved } from "./app";

test.describe.configure({ mode: "serial" });
let app: App;
test.beforeAll(async () => {
  rmSync(dialogs, { recursive: true, force: true });
  app = await launch("sample");
});
test.afterAll(() => app?.kill());

test("a first run reaches the sample meeting", async () => {
  const { page } = app;
  await expect(page.getByRole("heading", { name: "Your meetings stay on this computer" })).toBeVisible();
  await page.getByRole("button", { name: "Open the sample meeting" }).dblclick();
  // The Windows voice that speaks it can take seconds to start.
  await expect(page.getByLabel("Meeting title")).toHaveValue("Hartwell proposal review", { timeout: 30_000 });
  await expect(page.locator("[data-meeting]")).toHaveCount(2);
  await expect(page.getByText("Sample meeting.")).toBeVisible();
  await expect(page.locator("[data-line]").first()).toContainText("Good morning");
  await expect(page.locator("[data-point]").first()).toBeVisible();
});

test("clicking a word plays from it and marks it", async () => {
  const { page } = app;
  const word = page.locator('[data-line="3"] [data-w="6"]');
  await word.click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.locator("[data-now]")).toHaveCount(1);
  const at = Number(await page.getByRole("slider", { name: "Position" }).getAttribute("aria-valuenow"));
  expect(at).toBeGreaterThan(5);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("a line can be edited, split, joined and undone", async () => {
  const { page } = app;
  const line = page.locator('[data-line="2"]');
  const before = await page.locator("[data-line]").count();
  await line.locator("[data-w='0']").dblclick();
  const box = page.getByRole("textbox", { name: "Edit line" });
  await box.fill("Which part of the timeline worries you?");
  await box.press("Enter");
  await expect(line).toContainText("Which part of the timeline worries you?");
  await line.locator("[data-w='3']").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Split before this word" }).click();
  await expect(page.locator("[data-line]")).toHaveCount(before + 1);
  await expect(line).toHaveText(/Which part of\s*$/);
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-line]")).toHaveCount(before);
  await page.keyboard.press("Control+z");
  await expect(line).toContainText("What part of the timeline?");
  await page.keyboard.press("Control+y");
  await expect(line).toContainText("Which part of the timeline worries you?");
});

test("speakers are renamed everywhere", async () => {
  const { page } = app;
  await page.locator('[data-index="0"]').getByRole("button", { name: "Dana" }).click();
  await page.getByRole("menuitem", { name: "Rename “Dana”…" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Dana Whitcombe");
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(
    page.locator('[data-index="2"]').getByRole("button", { name: "Dana Whitcombe" }),
  ).toBeVisible();
});

test("find and replace", async () => {
  const { page } = app;
  await page.keyboard.press("Control+f");
  await page.getByRole("textbox", { name: "Find in transcript" }).fill("migration");
  await expect(page.getByText(/1 of 2/)).toBeVisible();
  await expect(page.locator("mark")).toHaveCount(2);
  await page.getByRole("textbox", { name: "Replace with" }).fill("data move");
  await page.getByRole("button", { name: "Replace all" }).click();
  await expect(page.getByText("Changed 2 lines.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-line="3"]')).toContainText("data move");
});

test("notes and summary points link to the moment", async () => {
  const { page } = app;
  await page.locator('[data-line="5"] [data-w="2"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Write a note here" }).click();
  const note = page.getByRole("textbox", { name: /New note at/ });
  await note.fill("Check Priya is back");
  await note.press("Enter");
  await expect(page.locator('[data-index="5"]')).toContainText("Check Priya is back");
  await page.locator('[data-line="9"] [data-w="0"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to summary as" }).hover();
  await page.getByRole("menuitem", { name: "Action item" }).click();
  const point = page.locator("[data-point]", { hasText: "Can you check whether" });
  await expect(point).toBeVisible();
  await point.getByRole("button", { name: /Go to/ }).click();
  await expect(page.locator('[data-line="9"]')).toBeInViewport();
  await point.getByRole("checkbox").click();
  await expect(point.getByRole("checkbox")).toBeChecked();
});

test("folders, people, tags and search", async () => {
  const { page } = app;
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Hartwell");
  await page.getByRole("button", { name: "Create folder" }).click();
  await expect(page.getByText("Nothing filed under “Hartwell” yet.")).toBeVisible();
  await page.getByRole("button", { name: "All meetings" }).click();
  await page.locator("[data-meeting]").first().click();
  await page.getByRole("button", { name: "No folder" }).click();
  await page.getByRole("menuitem", { name: "Hartwell" }).click();
  await page.getByRole("button", { name: "Add tag" }).click();
  await page.getByRole("combobox", { name: "Add tag" }).fill("pricing");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("navigation", { name: "Library" }).getByRole("button", { name: /pricing/ }),
  ).toBeVisible();
  await page.keyboard.press("Control+Shift+F");
  await page.keyboard.type("fixed price");
  await expect(page.getByRole("region", { name: "All meetings" }).locator("mark").first()).toBeVisible();
  await page
    .getByRole("region", { name: "All meetings" })
    .getByText(/quote forty two/)
    .first()
    .click();
  await expect(page.locator('[data-line="6"]')).toBeInViewport();
  await page.keyboard.press("Control+Shift+F");
  await page.keyboard.press("Escape");
});

test("exports open in every format", async () => {
  const { page } = app;
  const run = async (name: string, file: string) => {
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("radio", { name }).check();
    await page.getByRole("button", { name: "Export…" }).click();
    await expect(page.getByRole("dialog", { name: "Export meeting" })).toBeHidden({ timeout: 30_000 });
    return saved(file);
  };
  const md = (await run("Markdown", "Hartwell proposal review.md")).toString("utf8");
  expect(md).toContain("Dana Whitcombe");
  expect(md).toContain("Check Priya is back");
  expect((await run("Captions", "Hartwell proposal review.srt")).toString("utf8")).toMatch(
    /00:00:\d\d,\d{3} --> /,
  );
  expect((await run("Word", "Hartwell proposal review.docx")).subarray(0, 2).toString()).toBe("PK");
  const pdf = await run("PDF", "Hartwell proposal review.pdf");
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.length).toBeGreaterThan(8000);
});

test("trash, put back and settings survive a restart", async () => {
  const { page } = app;
  await page.locator("[data-meeting]").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await expect(page.locator("[data-meeting]")).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await expect(page.locator("[data-meeting]")).toHaveCount(2);
  await expect(page.locator("[data-line]").first()).toContainText("Good morning");
  await page.keyboard.press("Control+,");
  await page.getByRole("combobox", { name: "Appearance" }).click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await app.quit();
  app = await launch("sample", { fresh: false });
  await expect(app.page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(app.page.locator("[data-line]").first()).toContainText("Good morning");
});

test("vocabulary, retention, templates and data pages", async () => {
  const { page } = app;
  await page.keyboard.press("Control+k");
  await page.keyboard.type("vocab");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "New term", exact: true }).fill("Hartwell");
  await page.getByRole("textbox", { name: "New term is misheard as" }).fill("heart well");
  await page.getByRole("button", { name: "Add term" }).click();
  await expect(page.getByRole("textbox", { name: "Term", exact: true })).toHaveValue("Hartwell");
  const go = (name: string) =>
    page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name }).click();
  await go("Retention");
  await page.getByRole("button", { name: "Add rule" }).click();
  await page.getByRole("button", { name: "Save rules" }).click();
  await expect(page.getByText("Rules saved.")).toBeVisible();
  await go("Templates");
  await page.getByRole("button", { name: "New template" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Board");
  await page.getByRole("button", { name: "Save template" }).click();
  await expect(page.getByText("Board", { exact: true })).toBeVisible();
  await go("Data");
  await page.getByRole("button", { name: "Export all…" }).click();
  await expect(page.getByText(/Exported to .*\.zip/)).toBeVisible({ timeout: 30_000 });
  await go("AI");
  await page.getByRole("radio", { name: /Ollama/ }).click();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("an AI summary cites real lines and can be undone", async () => {
  const { page } = app;
  // Stands in for Ollama. It cites one line that exists and one that does not.
  const asked: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
    });
    req.on("end", () => {
      asked.push(`${req.url} ${body}`);
      const reply = {
        title: "Hartwell pricing",
        items: [
          { section: 1, text: "Fixed price of forty two thousand dollars", owner: null, lines: [9, 999] },
          { section: 2, text: "Send the plan to Priya", owner: "You", lines: [6] },
        ],
      };
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify(
          req.url === "/api/tags"
            ? { models: [{ name: "stand-in:latest" }] }
            : { message: { content: JSON.stringify(reply) }, done: true, done_reason: "stop" },
        ),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    await page.getByRole("textbox", { name: "Server address" }).fill(`http://127.0.0.1:${port}`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "AI model" })).toContainText("stand-in");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Summarise" }).click();
    const decision = page.locator("[data-point]", { hasText: "Fixed price of forty two" });
    await expect(decision).toBeVisible();
    await expect(decision.getByRole("button", { name: /Go to/ })).toHaveCount(1);
    expect(asked.some((a) => a.startsWith("/api/chat") && a.includes("Dana Whitcombe"))).toBe(true);
    await page.keyboard.press("Control+z");
    await expect(page.locator("[data-point]", { hasText: "Can you check whether" })).toBeVisible();
  } finally {
    server.close();
  }
});

test("About names the owner and the licences", async () => {
  const { page } = app;
  await page.keyboard.press("Control+,");
  await page
    .getByRole("navigation", { name: "Settings pages" })
    .getByRole("button", { name: "About" })
    .click();
  await expect(page.getByText(/Copyright © 2026 Waseem Anjum.*Affero General Public/)).toBeVisible();
  await expect(page.getByRole("button", { name: "fabwaseem.com" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open all licences" })).toBeVisible();
  await expect(page.getByRole("button", { name: "source code" })).toBeVisible();
  await page.keyboard.press("Escape");
});
