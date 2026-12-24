// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Smoke-tests and measures the release program with its own data folder.
// It never starts a recording, because release builds open real devices.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const root = resolve(import.meta.dirname, "..");
const exe = resolve(root, "src-tauri/target/release/minutelark.exe");
const data = resolve(root, ".fixtures/data/release");
const webview = resolve(root, ".fixtures/webview/release");
for (const d of [data, webview]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
mkdirSync(data, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The web view closes a moment after the program and holds the debugging port until
// then. Ends only those of this script's own folder.
const answers = () => fetch("http://127.0.0.1:9332/json/version", { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
async function released() {
  const find = `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:MINUTELARK_WEBVIEW) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync("powershell", ["-NoProfile", "-Command", find], { env: { ...process.env, MINUTELARK_WEBVIEW: `${webview}\\EBWebView` } });
  for (let i = 0; i < 50 && (await answers()); i++) await sleep(100);
  await sleep(500);
}

async function start(folder = data) {
  const begun = Date.now();
  const child = spawn(exe, [], {
    stdio: "ignore",
    env: {
      ...process.env,
      MINUTELARK_DATA_DIR: folder,
      WEBVIEW2_USER_DATA_FOLDER: webview,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9332 --mute-audio",
    },
  });
  let page;
  while (!page && Date.now() - begun < 40_000) {
    const b = await chromium.connectOverCDP("http://127.0.0.1:9332", { timeout: 5000 }).catch(() => null);
    page = b?.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith("http://tauri.localhost"));
    if (!page) {
      await b?.close();
      await sleep(20);
    }
  }
  if (!page) throw new Error("The window did not load");
  await page.waitForSelector("nav[aria-label=Library]");
  // First paint by the page's own clock, so the time to attach is not counted.
  const painted = await page.evaluate(() => {
    const p = performance.getEntriesByType("paint").find((e) => e.name === "first-contentful-paint");
    return p ? performance.timeOrigin + p.startTime : null;
  });
  return { child, page, ms: Math.round((painted ?? Date.now()) - begun) };
}
const stop = async (child) => {
  const gone = new Promise((r) => child.once("exit", r));
  spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
  await gone;
  await released();
};
/** Private memory of the program and its webview processes, in MB. */
function memory(pid) {
  const ps = `
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
$ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId }).ProcessId | Select-Object -Unique) } while ($ids.Count -gt $n)
$p = Get-Process -Id $ids -ErrorAction SilentlyContinue
"{0} {1} {2}" -f [math]::Round((Get-Process -Id ${pid}).PrivateMemorySize64/1MB), [math]::Round(($p | Measure-Object PrivateMemorySize64 -Sum).Sum/1MB), $p.Count`;
  return spawnSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8" }).stdout.trim();
}

const first = await start();
const errors = [];
first.page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await first.page.getByRole("button", { name: "Open the sample meeting" }).click();
await first.page.locator('[data-line="3"] [data-w="6"]').click();
await first.page.locator("[data-now]").waitFor();
await first.page.getByRole("button", { name: "Pause", exact: true }).click();
const fonts = await first.page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").length);
// Time from the press to the first frame with the result on it.
const timed = async (page, press, result) => {
  await page.evaluate((sel) => {
    window.shown = new Promise((done) => {
      const see = () => (document.querySelector(sel) ? requestAnimationFrame(() => done(performance.now())) : requestAnimationFrame(see));
      see();
    });
    window.addEventListener("pointerdown", () => (window.pressed = performance.now()), { once: true, capture: true });
    window.addEventListener("keydown", () => (window.pressed = performance.now()), { once: true, capture: true });
  }, result);
  await press();
  return Math.round(await page.evaluate(async () => (await window.shown) - window.pressed));
};
const p = first.page;
const act = {};
act.openAccountMs = await timed(p, () => p.getByRole("button", { name: "Where things stand with Dana" }).click(), "[data-change]");
act.openMeetingMs = await timed(p, () => p.locator("[data-meeting]").first().click(), "[data-line]");
act.openPaletteMs = await timed(p, () => p.keyboard.press("Control+k"), "[role=dialog] input");
await p.keyboard.press("Escape");
await sleep(400);
act.openEmailMs = await timed(p, () => p.getByRole("button", { name: "Write follow-up email" }).click(), "[role=dialog] textarea");
await p.keyboard.press("Escape");
// The voice files must load from beside the program, as installed.
const voices = await p.evaluate(async () => {
  const call = window.__TAURI_INTERNALS__.invoke;
  const id = document.querySelector("[data-meeting]").dataset.meeting;
  const before = (await call("get_meeting", { id })).speakers.length;
  const begun = performance.now();
  await call("tell_voices_apart", { id, count: 2 });
  while (performance.now() - begun < 60_000) {
    await new Promise((r) => setTimeout(r, 300));
    const n = (await call("get_meeting", { id })).speakers.length;
    if (n !== before) return `works, ${Math.round(performance.now() - begun)} ms`;
  }
  return "no change after 60 s";
});
await stop(first.child);

const times = [];
let mem = "";
for (let i = 0; i < 5; i++) {
  const s = await start();
  times.push(s.ms);
  if (i === 4) {
    await sleep(12_000);
    mem = memory(s.child.pid);
  }
  await stop(s.child);
}
console.log(JSON.stringify({ firstEverStartMs: first.ms, startsMs: times, mem, act, voices, fonts, errors }));
const longData = resolve(root, ".fixtures/data/release-long");
rmSync(longData, { recursive: true, force: true });
cpSync(resolve(root, ".fixtures/long"), longData, { recursive: true });
const big = await start(longData);
const two = {};
await big.page.getByRole("button", { name: /^All meetings/ }).first().click();
two.openMs = await timed(big.page, () => big.page.locator("[data-meeting]").first().click(), "[data-line]");
two.frameMs = await big.page.evaluate(async () => {
  const box = document.querySelector("[aria-label=Transcript]").parentElement;
  const t = [];
  let last = performance.now();
  for (let i = 0; i < 180; i++) {
    box.scrollTop += 160;
    await new Promise(requestAnimationFrame);
    t.push(performance.now() - last);
    last = performance.now();
  }
  t.sort((a, b) => a - b);
  return { median: Math.round(t[90]), slowest5percent: Math.round(t[171]) };
});
two.memory = memory(big.child.pid);
await stop(big.child);
const [own, all, count] = mem.split(" ");
console.log(JSON.stringify({ firstEverStartMs: first.ms, startsMs: times, appMB: +own, withWebviewMB: +all, processes: +count, act, voices, twoHours: two, fonts, errors }));
process.exit(0);
