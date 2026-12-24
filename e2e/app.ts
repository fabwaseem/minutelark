// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";

export const root = resolve(import.meta.dirname, "..");
const fixtures = resolve(root, ".fixtures");
export const dialogs = resolve(fixtures, "dialogs");
/** Set EMBEDDED=1 to test the page as shipped, with its security policy. */
const embedded = !!process.env.EMBEDDED;
export const exe = resolve(root, "src-tauri/target/debug/minutelark.exe");
const home = embedded ? "http://tauri.localhost" : "http://localhost:1432";
const CDP = "http://127.0.0.1:9332";

/** Webview processes of one test can outlive the app they belong to, and then
 * hold its folder and the debugging port. Found by that folder, so nothing else
 * is ever touched. */
export function endWebview(folder: string) {
  const find = `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:MINUTELARK_WEBVIEW) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync("powershell", ["-NoProfile", "-Command", find], {
    env: { ...process.env, MINUTELARK_WEBVIEW: `${folder}\\EBWebView` },
  });
}

export interface App {
  page: Page;
  data: string;
  pid: number;
  /** Ends the process at once, as a crash or power cut would. */
  kill: () => Promise<void>;
  /** Closes the window as a person would, then waits for the app to end. */
  quit: () => Promise<void>;
}

const answers = () =>
  fetch(`${CDP}/json/version`, { signal: AbortSignal.timeout(1000) }).then(
    () => true,
    () => false,
  );

/** Starts the app with fixture audio, its own data folder and scripted dialogs. */
export async function launch(
  name: string,
  opt: { fresh?: boolean; env?: Record<string, string> } = {},
): Promise<App> {
  const data = resolve(fixtures, "data", name);
  const webview = resolve(fixtures, "webview", name);
  // Left over from a run that was cut short.
  if (await answers()) endWebview(webview);
  if (await answers()) throw new Error("Port 9332 is still held by an earlier run");
  if (opt.fresh !== false)
    for (const d of [data, webview])
      rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  mkdirSync(data, { recursive: true });
  mkdirSync(dialogs, { recursive: true });
  const child: ChildProcess = spawn(exe, [], {
    stdio: "ignore",
    env: {
      ...process.env,
      MINUTELARK_DATA_DIR: data,
      MINUTELARK_FIXTURE_DIR: resolve(fixtures, "meeting"),
      MINUTELARK_DIALOG_DIR: dialogs,
      WEBVIEW2_USER_DATA_FOLDER: webview,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-port=9332 --autoplay-policy=no-user-gesture-required --mute-audio",
      ...opt.env,
    },
  });
  let browser: Browser | null = null;
  const begun = Date.now();
  const stage = (n: string) => process.env.STAGES && console.log("stage", n, Date.now() - begun);
  const end = begun + 20_000;
  while (!browser) {
    if (child.exitCode !== null) throw new Error(`The app exited with code ${child.exitCode}`);
    if (Date.now() > end) throw new Error("The app did not open its debugging port");
    // Attaching while the webview is still creating its page can stall for good.
    const open = await answers();
    browser = await chromium.connectOverCDP(CDP, { timeout: 5000 }).catch(() => null);
    if (!browser && open) {
      const pages = await fetch(`${CDP}/json/list`, { signal: AbortSignal.timeout(2000) }).then(
        (r) => r.text(),
        (e) => String(e),
      );
      console.log(
        `attaching stalled, trying again. The app shows: ${pages.replace(/\s+/g, " ").slice(0, 400)}`,
      );
    }
    if (!browser) await new Promise((r) => setTimeout(r, 200));
  }
  stage("attached");
  // The window starts on about:blank, so wait for the address, not for a new page.
  let page: Page | undefined;
  while (!page) {
    if (Date.now() > end) {
      const list = await fetch(`${CDP}/json/list`).then((r) => r.text(), String);
      const seen = browser
        .contexts()
        .flatMap((c) => c.pages())
        .map((p) => p.url());
      throw new Error(`The app window did not load. Attached: ${seen}. Shown: ${list.replace(/\s+/g, " ")}`);
    }
    page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().startsWith(home));
    if (!page) await new Promise((r) => setTimeout(r, 50));
  }
  stage("page");
  await page.waitForSelector("nav[aria-label=Library]", { timeout: 15_000 });
  stage("ready");
  const kill = async () => {
    stage("kill");
    if (child.exitCode === null && child.pid) {
      const gone = new Promise((r) => child.once("exit", r));
      // Only this process and its own webview children.
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
      await gone;
    }
    // Closing a connection to a program that has ended can hang, so do not wait long.
    const closed = browser?.close().catch(() => {});
    await Promise.race([closed, new Promise((r) => setTimeout(r, 1000))]);
    // The webview normally ends by itself a moment later.
    for (let i = 0; i < 20 && (await answers()); i++) await new Promise((r) => setTimeout(r, 100));
    if (await answers()) endWebview(webview);
  };
  const quit = async () => {
    const gone = new Promise<boolean>((r) => child.once("exit", () => r(true)));
    // The page can vanish before the click is answered.
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Close" })
      .click()
      .catch(() => {});
    const late = new Promise<boolean>((r) => setTimeout(() => r(false), 10_000));
    const ended = await Promise.race([gone, late]);
    await kill();
    if (!ended) throw new Error("The app did not end after its window was closed");
  };
  return { page, data, pid: child.pid ?? 0, kill, quit };
}

/** Answers the next "open file" dialog. */
export const answerOpen = (path: string) => writeFileSync(resolve(dialogs, "open.txt"), path);
export function saved(name: string): Buffer {
  const p = resolve(dialogs, name);
  if (!existsSync(p)) throw new Error(`${name} was not saved`);
  return readFileSync(p);
}
export const model = process.env.MINUTELARK_TEST_MODEL;
