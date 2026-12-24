# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
"""Writes src-tauri/notices/THIRD-PARTY-NOTICES.txt from the packages that ship on
Windows, Linux and macOS. Stops if one of them does not fit AGPL-3.0."""
import json, pathlib, re, subprocess, sys

root = pathlib.Path(__file__).resolve().parent.parent
tauri = root / "src-tauri"
meta = json.loads(subprocess.run(
    ["cargo", "metadata", "--format-version", "1", "--locked"],
    cwd=tauri, capture_output=True, check=True).stdout)
nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
seen, todo = set(), [meta["resolve"]["root"]]
while todo:
    i = todo.pop()
    if i in seen:
        continue
    seen.add(i)
    # Test tools do not ship. Build tools can leave code in the program, so they stay.
    todo += [d["pkg"] for d in nodes[i]["deps"] if any(k["kind"] != "dev" for k in d["dep_kinds"])]
items = [(p["name"], p["version"], p["license"] or f"see {p['license_file']}", pathlib.Path(p["manifest_path"]).parent)
         for p in meta["packages"] if p["id"] in seen and p["id"] != meta["resolve"]["root"]]

npm, queue = {}, [(root, n) for n in json.loads((root / "package.json").read_text("utf8"))["dependencies"]]
while queue:
    base, name = queue.pop()
    d = next((b / "node_modules" / name for b in [base, *base.parents] if (b / "node_modules" / name / "package.json").exists()), None)
    if d is None:
        continue
    d = d.resolve()
    if d in npm:
        continue
    j = json.loads((d / "package.json").read_text("utf8"))
    npm[d] = (j["name"], j["version"], str(j.get("license", "unknown")), d)
    queue += [(d, n) for n in j.get("dependencies", {})]
items += npm.values()
items.sort(key=lambda x: (x[0].lower(), x[1]))


# Licences that may be combined with AGPL-3.0. Add one only after checking it.
FITS = set("""MIT MIT-0 Apache-2.0 BSD-2-Clause BSD-3-Clause 0BSD ISC Zlib CC0-1.0 Unlicense
Unicode-3.0 MPL-2.0 OFL-1.1 CDLA-Permissive-2.0 LGPL-2.1-or-later GPL-3.0-or-later""".split())


def fits(expr):
    expr = expr.replace("/", " OR ").replace("(", " ( ").replace(")", " ) ")
    expr = re.sub(r"\s+WITH\s+LLVM-exception", "", expr)
    words = [w if w in "()" else {"OR": "or", "AND": "and"}.get(w, str(w in FITS)) for w in expr.split()]
    return eval(" ".join(words))


bad = [i[:3] for i in items if not fits(i[2])]
if bad:
    sys.exit(f"Not known to fit AGPL-3.0: {bad}")
texts, bare = {}, []
for name, version, lic, d in items:
    found = [f for f in sorted(d.iterdir()) if f.is_file() and re.match(r"(licen[cs]e|copying|notice|unlicense)", f.name, re.I)]
    if not found:
        bare.append(name)
    for f in found:
        texts.setdefault(f.read_text("utf8", "replace").strip(), []).append(f"{name} {version}")
cpp = tauri / "vendor/whisper-rs-sys/whisper.cpp/LICENSE"
texts.setdefault(cpp.read_text("utf8").strip(), []).append("whisper.cpp and the Whisper models")
out = ["Minutelark is licensed under AGPL-3.0-only. It uses the parts below on Windows, Linux or macOS.",
       "Each keeps its own licence.",
       "The voice files have their licences in the folder voices.", ""]
out += [f"{n} {v}: {l}" for n, v, l, _ in items]
for t, who in texts.items():
    out += ["", "=" * 78, "Applies to: " + ", ".join(dict.fromkeys(who)), "", t]
dst = tauri / "notices"
dst.mkdir(exist_ok=True)
(dst / "THIRD-PARTY-NOTICES.txt").write_text("\n".join(out) + "\n", "utf8")
print(len(items), "packages,", len(texts), "licence texts. No text in the package:", ", ".join(bare) or "none")
