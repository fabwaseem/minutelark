// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { endWebview, exe, launch, root } from "./app";

/** The title of the window a process shows, or nothing while it shows none. */
const title = (pid: number) =>
  spawnSync(
    "powershell",
    ["-NoProfile", "-Command", `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowTitle`],
    { encoding: "utf8" },
  ).stdout.trim();

/** The web view of a crashed session closes a moment later, and Windows refuses
 * a second one until then. The app used to end without a word. These starts run
 * without the debugging port, as for a real person: the port is freed later than
 * the window and would hide what is tested here. */
test("starting again right after a crash waits and then opens", async () => {
  test.setTimeout(150_000);
  const first = await launch("restart");
  await first.kill();
  const webview = resolve(root, ".fixtures/webview/restart");
  for (let i = 0; i < 5; i++) {
    const child = spawn(exe, [], {
      stdio: "ignore",
      env: { ...process.env, MINUTELARK_DATA_DIR: first.data, WEBVIEW2_USER_DATA_FOLDER: webview },
    });
    await expect
      .poll(() => (child.exitCode === null ? title(child.pid ?? 0) : `exited with ${child.exitCode}`), {
        message: `start ${i + 1}`,
        timeout: 25_000,
      })
      .toBe("Minutelark");
    const gone = new Promise((r) => child.once("exit", r));
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
    await gone;
  }
  const logs = resolve(first.data, "logs");
  const refused = existsSync(logs)
    ? readdirSync(logs)
        .map((f) => readFileSync(resolve(logs, f), "utf8").split("window refused").length - 1)
        .reduce((a, b) => a + b, 0)
    : 0;
  console.log(`5 starts, refused ${refused} times, opened every time`);
  // The library and the page are still whole after all that.
  endWebview(webview);
  const last = await launch("restart", { fresh: false });
  await expect(last.page.getByRole("heading", { name: "Your meetings stay on this computer" })).toBeVisible();
  await last.kill();
});
