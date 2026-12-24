// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** The system this window runs on. The browser engine knows without asking. */
const agent = navigator.userAgent;
export const os = /Windows/.test(agent) ? "windows" : /Macintosh/.test(agent) ? "macos" : "linux";
export const isMac = os === "macos";
export const osName = { windows: "Windows", macos: "macOS", linux: "Linux" }[os];

/** Only Windows lets Minutelark record what the computer plays, print a PDF,
 * and read text aloud for the sample. */
export const full = os === "windows";
export const vault = {
  windows: "Windows Credential Manager",
  macos: "the macOS Keychain",
  linux: "your system's password store",
}[os];

/** The key that starts most shortcuts: Command on a Mac, Ctrl elsewhere. */
export const mod = (e: { ctrlKey: boolean; metaKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey);

/** Shortcuts are written for Windows. macOS uses Command M to minimise. */
export function keysFor(keys: string, mac = isMac): string {
  if (!mac) return keys;
  return keys
    .replace(/^Ctrl M$/, "Ctrl Shift M")
    .replace(/^Ctrl Y$/, "Ctrl Shift Z")
    .replaceAll("Ctrl", "⌘")
    .replaceAll("Shift", "⇧");
}
