#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
# Usage: speech-test.sh [--release]. Runs tests/speech.rs with every model in .fixtures/models, at the same time.
cd "$(dirname "$0")/../src-tauri" || exit 1
t=$(cargo test $1 --test speech --no-run --message-format=json 2>/dev/null | python -c "
import sys,json
for l in sys.stdin:
    j=json.loads(l)
    if j.get('executable') and j['target']['name']=='speech': print(j['executable'].replace(chr(92),'/'))")
[ -n "$t" ] || { cargo test --test speech --no-run; exit 1; }
for m in ../.fixtures/models/*.bin; do
  MINUTELARK_TEST_MODEL="$(cygpath -m "$PWD/$m")" "$t" --nocapture > "../.fixtures/speech-$(basename "$m" .bin).log" 2>&1 &
done
wait
for l in ../.fixtures/speech-*.log; do echo "== $l"; grep -vE "whisper_|ggml_|^$" "$l"; done
