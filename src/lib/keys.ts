// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import {
  importMedia,
  markMoment,
  newRecording,
  noteHere,
  redo,
  stopRecording,
  togglePause,
  undo,
} from "./actions";
import { isMac, mod } from "./platform";
import { skip, toggle, usePlayer } from "./player";
import { openSettings, showLibrary, toggleLibrary, useLive, useUi, useView } from "./ui";

export interface Shortcut {
  keys: string;
  does: string;
}
export const SHORTCUTS: { group: string; items: Shortcut[] }[] = [
  {
    group: "Anywhere",
    items: [
      { keys: "Ctrl K", does: "Command palette" },
      { keys: "Ctrl Shift R", does: "Start or stop recording" },
      { keys: "Ctrl Shift P", does: "Pause or resume recording" },
      { keys: "Ctrl M", does: "Write a note at this moment" },
      { keys: "Ctrl D", does: "Mark this moment while recording" },
      { keys: "Ctrl I", does: "Import audio or video" },
      { keys: "Ctrl Shift F", does: "Search all meetings" },
      { keys: "Ctrl B", does: "Show or hide the meeting list" },
      { keys: "Ctrl ,", does: "Settings" },
      { keys: "Ctrl /", does: "This list" },
    ],
  },
  {
    group: "In a meeting",
    items: [
      { keys: "Space", does: "Play or pause" },
      { keys: "Left Right", does: "Back or forward 5 seconds" },
      { keys: "Ctrl F", does: "Find and replace" },
      { keys: "Ctrl G", does: "Go to a time" },
      { keys: "Ctrl J", does: "Show or hide the summary" },
      { keys: "Ctrl E", does: "Export" },
      { keys: "Ctrl Z", does: "Undo" },
      { keys: "Ctrl Y", does: "Redo" },
    ],
  },
  {
    group: "On a transcript line",
    items: [
      { keys: "Up Down", does: "Move between lines" },
      { keys: "Enter", does: "Edit the line" },
      { keys: "Ctrl Enter", does: "Play from the line" },
      { keys: "1 – 9", does: "Say who spoke, then move on" },
      { keys: "Shift F10", does: "All actions for the line" },
    ],
  },
];

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function onKey(e: KeyboardEvent) {
  const k = e.key.toLowerCase();
  const inField = typing(e.target);
  // The page must never reload or print under a running recording.
  if (e.key === "F5" || (mod(e) && !e.shiftKey && (k === "r" || k === "p"))) return e.preventDefault();
  const dialogOpen =
    useUi.getState().dialog !== null || !!document.querySelector("[data-modal]:not([data-closed])");
  const go = (f: () => void) => {
    e.preventDefault();
    f();
  };
  if (
    e.key === "Escape" &&
    useUi.getState().settings &&
    !dialogOpen &&
    !document.querySelector("[data-open] [role=listbox], [role=listbox][data-open]")
  )
    return go(() => useUi.setState({ settings: null }));
  if (e.key === "Escape" && useUi.getState().drawer && !dialogOpen)
    return go(() => useUi.setState({ drawer: false }));
  if (mod(e) && !e.altKey) {
    if (k === "k")
      return go(() => useUi.setState((s) => ({ dialog: s.dialog === "palette" ? null : "palette" })));
    if (dialogOpen) return;
    const inMeeting = !!useView.getState().meetingId && !useUi.getState().settings;
    if (e.shiftKey && k === "r")
      return go(() => (useLive.getState().recording ? stopRecording() : newRecording()));
    if (e.shiftKey && k === "p") return go(togglePause);
    if (e.shiftKey && k === "f")
      return go(() => {
        useUi.setState({ settings: null });
        showLibrary();
        const box = () => document.querySelector<HTMLInputElement>("#search");
        // At once, so the first letters typed are not lost.
        if (box()) box()?.focus();
        else setTimeout(() => box()?.focus());
      });
    if (k === "b") return go(toggleLibrary);
    if (k === "m" && (!isMac || e.shiftKey)) return go(noteHere);
    if (k === "d") return go(markMoment);
    if (k === "g") return go(() => document.querySelector<HTMLInputElement>("#goto")?.select());
    if (k === "i") return go(importMedia);
    if (k === ",") return go(() => openSettings());
    if (k === "/") return go(() => useUi.setState({ dialog: "shortcuts" }));
    if (k === "f") return go(() => inMeeting && useUi.setState({ find: true }));
    if (k === "j") return go(() => useView.setState((v) => ({ showSummary: !v.showSummary })));
    if (k === "e") return go(() => inMeeting && useUi.setState({ dialog: "export" }));
    if (!inField && (k === "y" || (e.shiftKey && k === "z"))) return go(redo);
    if (!inField && k === "z") return go(undo);
    return;
  }
  if (inField || dialogOpen || e.altKey || useUi.getState().settings || !usePlayer.getState().meetingId)
    return;
  const onControl =
    e.target instanceof HTMLElement &&
    e.target.closest("button,[role=menuitem],[role=option],[role=separator],[role=slider]");
  if (onControl) return;
  if (e.key === " ") go(toggle);
  else if (e.key === "ArrowLeft") go(() => skip(-5000));
  else if (e.key === "ArrowRight") go(() => skip(5000));
}
