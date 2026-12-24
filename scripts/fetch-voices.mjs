#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Downloads the parts that tell voices apart into src-tauri/voices. They are too
// large for the repository. Every file has a fixed address and checksum.
//   node scripts/fetch-voices.mjs [windows|linux|macos] [folder]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
// The builds without speech synthesis, which Minutelark does not use.
const LIBRARIES = {
  windows: {
    file: "sherpa-onnx-v2.0.4-win-x64-shared-MT-Release-no-tts-lib.tar.bz2",
    sha256: "cb82aa455d4058ab68b64ba0db79f35aabc407c93b679608116555ea1b6a18ae",
    take: ["onnxruntime.dll", "sherpa-onnx-c-api.dll"],
  },
  linux: {
    file: "sherpa-onnx-v2.0.4-linux-x64-shared-no-tts-lib.tar.bz2",
    sha256: "dcf27991f0c4becbc631087df6bb7459ebd9a87cbf7d92d5fbd4c77a7ba61293",
    take: ["libonnxruntime.so", "libsherpa-onnx-c-api.so"],
  },
  // For Intel and Apple silicon.
  macos: {
    file: "sherpa-onnx-v2.0.4-osx-universal2-shared-no-tts-lib.tar.bz2",
    sha256: "0f39ddf8f652b8753547c54e649190fdb406feb700e6c65df3ce0b19b30ebaa0",
    take: ["libonnxruntime.dylib", "libsherpa-onnx-c-api.dylib"],
  },
};
const here = { win32: "windows", linux: "linux", darwin: "macos" }[process.platform];
const system = process.argv[2] ?? here;
const library = LIBRARIES[system];
if (!library) throw new Error(`Choose windows, linux or macos, not ${system}`);
const to = resolve(process.argv[3] ?? join(import.meta.dirname, "../src-tauri/voices"));

const PARTS = [
  { url: `${RELEASES}/v2.0.4/${library.file}`, sha256: library.sha256, take: library.take },
  {
    url: `${RELEASES}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2`,
    sha256: "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488",
    take: ["model.onnx"],
    as: "segmentation.onnx",
  },
  {
    url: `${RELEASES}/speaker-recongition-models/wespeaker_en_voxceleb_CAM++_LM.onnx`,
    sha256: "0be5daa2973ccf935ff75016ac908e78a2b8bba6b0d92a4d51474a6f4e767704",
    as: "speaker.onnx",
  },
];

/** Finds a file by name anywhere below a folder. */
function find(dir, name) {
  const hit = readdirSync(dir, { recursive: true }).find((f) => basename(f) === name);
  if (!hit) throw new Error(`${name} is not in the archive`);
  return join(dir, hit);
}

mkdirSync(to, { recursive: true });
for (const p of PARTS) {
  const names = p.as ? [p.as] : p.take;
  if (names.every((n) => existsSync(join(to, n))) && !process.env.FORCE) {
    console.log(`already here: ${names.join(", ")}`);
    continue;
  }
  const r = await fetch(p.url);
  if (!r.ok) throw new Error(`${p.url}: ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  const sum = createHash("sha256").update(bytes).digest("hex");
  if (sum !== p.sha256) throw new Error(`${p.url}: checksum is ${sum}, expected ${p.sha256}`);
  if (!p.take) writeFileSync(join(to, p.as), bytes);
  else {
    const tmp = mkdtempSync(join(tmpdir(), "minutelark-"));
    writeFileSync(join(tmp, "a.tar.bz2"), bytes);
    // Windows has its own tar, which reads bzip2 and drive letters.
    const tar = process.platform === "win32" ? `${process.env.SystemRoot}\\System32\\tar.exe` : "tar";
    const t = spawnSync(tar, ["-xf", "a.tar.bz2"], { cwd: tmp, stdio: "inherit" });
    if (t.status !== 0) throw new Error(`tar could not unpack ${p.url}`);
    for (const name of p.take) copyFileSync(find(tmp, name), join(to, p.as ?? name));
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`${names.map((n) => `${n} (${readFileSync(join(to, n)).length} bytes)`).join(", ")}`);
}
