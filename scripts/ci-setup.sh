#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
# Fetches the voice libraries and models. Addresses and checksums are in the script.
set -euo pipefail
node scripts/fetch-voices.mjs
