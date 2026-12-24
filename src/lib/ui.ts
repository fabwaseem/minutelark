// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AppError, Job, Line, RecordingStatus, TrackState, With } from "./ipc";

export type Shelf =
  | { kind: "all" }
  | { kind: "actions" }
  | { kind: "folder"; id: string }
  | { kind: "person"; name: string }
  | { kind: "tag"; name: string }
  | { kind: "trash" };

export type SettingsPage =
  "general" | "recording" | "speech" | "vocabulary" | "ai" | "templates" | "retention" | "data" | "about";

/** Remembered between runs. */
interface View {
  shelf: Shelf;
  meetingId: string | null;
  /** The client whose running account is open instead of a meeting. */
  account: With | null;
  sidebar: number;
  list: number;
  margin: number;
  notepad: number;
  summary: number;
  showSummary: boolean;
  /** The sidebar and meeting list. */
  showLibrary: boolean;
  speed: number;
  /** The person chose to go on without transcripts. */
  skipModel: boolean;
}
export const useView = create<View>()(
  persist(
    (): View => ({
      shelf: { kind: "all" },
      meetingId: null,
      account: null,
      sidebar: 188,
      list: 260,
      margin: 184,
      notepad: 420,
      summary: 292,
      showSummary: true,
      showLibrary: true,
      speed: 1,
      skipModel: false,
    }),
    { name: "minutelark-view", version: 1 },
  ),
);

interface Ui {
  settings: SettingsPage | null;
  dialog: "record" | "palette" | "shortcuts" | "close" | "export" | "followUp" | "voices" | null;
  query: string;
  /** Scrolls to and marks a line after opening a meeting. */
  target: { meetingId: string; lineId?: string; atMs?: number } | null;
  find: boolean;
  dropping: boolean;
  /** In a narrow window the library slides over the page instead of beside it. */
  drawer: boolean;
  /** Scrolls the summary to a point and marks it. */
  point: string | null;
  /** On Windows the sample is spoken by a system voice, which can take some seconds to start. */
  addingSample: boolean;
}
export const useUi = create<Ui>(() => ({
  settings: null,
  dialog: null,
  query: "",
  target: null,
  find: false,
  dropping: false,
  drawer: false,
  point: null,
  addingSample: false,
}));

/** What the Rust side is doing right now. */
interface Live {
  recording: RecordingStatus | null;
  /** performance.now() when `recording.elapsedMs` was true. */
  since: number;
  tracks: { state: TrackState; message: string | null }[];
  drafts: Line[];
  jobs: Job[];
  downloads: Record<string, { done: number; total: number; error: AppError | null; running: boolean }>;
}
export const useLive = create<Live>(() => ({
  recording: null,
  since: 0,
  tracks: [
    { state: "off", message: null },
    { state: "off", message: null },
  ],
  drafts: [],
  jobs: [],
  downloads: {},
}));

/** Levels change 20 times a second, so they bypass React. */
export const levels = [0, 0];

export function elapsed(now = performance.now()): number {
  const { recording: r, since } = useLive.getState();
  if (!r) return 0;
  return r.paused ? r.elapsedMs : r.elapsedMs + (now - since);
}

export function openMeeting(meetingId: string | null, at?: { lineId?: string; atMs?: number }) {
  useView.setState({ meetingId, account: null });
  useUi.setState({ settings: null, drawer: false, target: meetingId && at ? { meetingId, ...at } : null });
}
export function openAccount(account: With) {
  useView.setState({ account, meetingId: null, shelf: account });
  useUi.setState({ settings: null, drawer: false, query: "", target: null });
}
const narrow = window.matchMedia("(max-width: 1299px)");
/** True when the library, the page and the summary do not fit side by side. */
export const useNarrow = () =>
  useSyncExternalStore(
    (f) => {
      narrow.addEventListener("change", f);
      return () => narrow.removeEventListener("change", f);
    },
    () => narrow.matches,
  );
export const toggleLibrary = () =>
  narrow.matches
    ? useUi.setState((s) => ({ drawer: !s.drawer }))
    : useView.setState((v) => ({ showLibrary: !v.showLibrary }));
export const showLibrary = () =>
  narrow.matches ? useUi.setState({ drawer: true }) : useView.setState({ showLibrary: true });
export const openSettings = (page: SettingsPage = "general") =>
  useUi.setState({ settings: page, dialog: null });
