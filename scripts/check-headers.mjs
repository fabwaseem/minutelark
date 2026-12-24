#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Checks that every hand-written source file starts with the licence header.
// `node scripts/check-headers.mjs --fix` adds the ones that are missing.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const LINES = ["SPDX-License-Identifier: AGPL-3.0-only", "Copyright (C) 2026 Waseem Anjum"];
const line = (mark) => (text) => `${LINES.map((l) => `${mark} ${l}`).join("\n")}\n${text}`;
const block = (text) => `/*\n${LINES.map((l) => ` * ${l}`).join("\n")}\n */\n${text}`;
const STYLES = {
  ".rs": line("//"),
  ".ts": line("//"),
  ".tsx": line("//"),
  ".mjs": line("//"),
  ".css": block,
  ".sql": line("--"),
  ".py": line("#"),
  ".ps1": line("#"),
  ".sh": line("#"),
};
// Generated, built or written by others.
const SKIP = new Set(["node_modules", "target", "dist", "vendor", "gen", "voices", "notices", "test-results", "playwright-report"]);

const root = fileURLToPath(new URL("..", import.meta.url));
function* files(dir) {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
    if (e.isDirectory()) yield* files(path);
    else if (STYLES[extname(e.name)]) yield path;
  }
}

const fix = process.argv.includes("--fix");
const missing = [];
let count = 0;
for (const path of files(".")) {
  count++;
  const text = readFileSync(join(root, path), "utf8");
  const top = text.split(/\r?\n/, 6).join("\n");
  if (LINES.every((l) => top.includes(l))) continue;
  missing.push(path);
  if (!fix) continue;
  const shebang = text.match(/^#!\/.*\n/)?.[0] ?? "";
  writeFileSync(join(root, path), shebang + STYLES[extname(path)](text.slice(shebang.length)));
}
if (missing.length) console.log(`${fix ? "Added to" : "Missing in"}:\n${missing.join("\n")}`);
console.log(`${count} files checked, ${missing.length} ${fix ? "changed" : "without the header"}.`);
process.exit(missing.length && !fix ? 1 : 0);
