#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
# Makes .fixtures/formats from the synthetic meeting. Needs ffmpeg on PATH.
cd "$(dirname "$0")/.." && mkdir -p .fixtures/formats && cd .fixtures/formats || exit 1
S=../meeting/others.wav
V="-f lavfi -i testsrc2=s=320x180:r=15"
for f in mp3 m4a flac ogg wma aac opus aiff caf; do ffmpeg -y -v error -t 12 -i $S $f.$f || exit 1; done
for f in mp4 mov mkv; do
  ffmpeg -y -v error $V -t 12 -i $S -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac video.$f || exit 1
done
ffmpeg -y -v error $V -t 12 -i $S -shortest webm.webm || exit 1
ffmpeg -y -v error $V -t 12 -i $S -shortest wmv.wmv || exit 1
ffmpeg -y -v error $V -t 3 silent.mp4
head -c 60000 video.mp4 > cut-short.mp4
