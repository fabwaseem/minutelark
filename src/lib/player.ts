// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { create } from "zustand";
import { audioUrl } from "./ipc";
import { os } from "./platform";
import { useView } from "./ui";

interface Player {
  meetingId: string | null;
  mask: number;
  playing: boolean;
  failed: boolean;
}
export const usePlayer = create<Player>(() => ({ meetingId: null, mask: 3, playing: false, failed: false }));

const audio = new Audio();
audio.preload = "metadata";
audio.addEventListener("play", () => usePlayer.setState({ playing: true, failed: false }));
audio.addEventListener("pause", () => usePlayer.setState({ playing: false }));
audio.addEventListener("ended", () => usePlayer.setState({ playing: false }));
audio.addEventListener("error", () => {
  if (audio.getAttribute("src")) usePlayer.setState({ playing: false, failed: true });
});

const listeners = new Set<(ms: number) => void>();
let frame = 0;
function tick() {
  const ms = now();
  for (const l of listeners) l(ms);
  frame = audio.paused ? 0 : requestAnimationFrame(tick);
}
for (const e of ["play", "pause", "seeked", "loadedmetadata"])
  audio.addEventListener(e, () => {
    if (!frame) frame = requestAnimationFrame(tick);
  });

/** The media player of WebKitGTK cannot read our own address, but it can play a
 * file held by the page. This is what to do once that file is here. */
let waiting: { at: number; play: boolean } | null = null;
let held = "";
async function fetchWhole(url: string, at: number, resume: boolean) {
  const mine = { at, play: resume };
  waiting = mine;
  audio.removeAttribute("src");
  audio.load();
  URL.revokeObjectURL(held);
  held = "";
  try {
    const parts: ArrayBuffer[] = [];
    for (let from = 0; ; ) {
      const r = await fetch(`${url}?from=${from}`);
      if (r.status === 416) break;
      if (!r.ok) throw new Error(`${r.status}`);
      const part = await r.arrayBuffer();
      if (waiting !== mine) return;
      parts.push(part);
      from += part.byteLength;
    }
    const file = new Blob(parts, { type: "audio/wav" });
    // Another meeting was opened meanwhile.
    if (waiting !== mine) return;
    waiting = null;
    held = URL.createObjectURL(file);
    begin(held, mine.at, mine.play);
  } catch {
    if (waiting !== mine) return;
    waiting = null;
    usePlayer.setState({ playing: false, failed: true });
  }
}

export const now = () => Math.round((waiting?.at ?? audio.currentTime) * 1000);
/** Called every frame while playing, and after each jump. */
export function onTime(f: (ms: number) => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function load(meetingId: string | null, mask = 3) {
  const s = usePlayer.getState();
  if (s.meetingId === meetingId && s.mask === mask) return;
  const at = s.meetingId === meetingId ? audio.currentTime : 0;
  const resume = s.meetingId === meetingId && !audio.paused;
  usePlayer.setState({ meetingId, mask, failed: false, playing: resume });
  waiting = null;
  if (!meetingId) {
    audio.removeAttribute("src");
    audio.load();
    return;
  }
  if (os === "linux") return void fetchWhole(audioUrl(meetingId, mask), at, resume);
  begin(audioUrl(meetingId, mask), at, resume);
}
function begin(src: string, at: number, resume: boolean) {
  audio.src = src;
  audio.playbackRate = audio.defaultPlaybackRate = useView.getState().speed;
  audio.currentTime = at;
  if (resume) play();
}
const play = () => {
  if (waiting) waiting.play = true;
  else void audio.play().catch(() => {});
};
export const toggle = () => (audio.paused ? play() : audio.pause());
export const pause = () => audio.pause();
export function seek(ms: number) {
  const at = Math.max(0, ms / 1000);
  if (waiting) waiting.at = at;
  else audio.currentTime = at;
}
export function playFrom(ms: number) {
  seek(ms);
  play();
}
let endClip: (() => void) | null = null;
/** Plays one passage of any meeting, then stops. */
export function playClip(meetingId: string, from: number, to: number, done: () => void) {
  endClip?.();
  load(meetingId);
  const off = onTime((ms) => {
    if (ms >= to + 250) audio.pause();
  });
  const finish = () => {
    off();
    audio.removeEventListener("pause", finish);
    audio.removeEventListener("error", finish);
    endClip = null;
    done();
  };
  endClip = finish;
  playFrom(from);
  audio.addEventListener("pause", finish);
  audio.addEventListener("error", finish);
}
export const skip = (ms: number) => seek(now() + ms);
export function setSpeed(speed: number) {
  audio.playbackRate = audio.defaultPlaybackRate = speed;
  useView.setState({ speed });
}
