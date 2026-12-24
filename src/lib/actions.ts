// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Things a person can do from more than one place: menus, keys, the palette. */
import { complain, say } from "@/components/ui/core";
import { change, redo as redoStep, undo as undoStep } from "./history";
import { ipc, type Meeting, type Note, newId } from "./ipc";
import { now } from "./player";
import { client, refreshLibrary, refreshMeeting } from "./queries";
import { elapsed, openMeeting, openSettings, useLive, useUi, useView } from "./ui";

/** Runs something and shows its error, if any. */
export const attempt = (f: () => Promise<unknown>) => void f().catch(complain);

export function newRecording() {
  const r = useLive.getState().recording;
  if (r) openMeeting(r.meetingId);
  else useUi.setState({ dialog: "record", settings: null });
}

let stopping = false;
export const stopRecording = () =>
  attempt(async () => {
    if (stopping) return;
    stopping = true;
    try {
      // Let a note that is still being typed save itself first.
      window.dispatchEvent(new Event("minutelark:flush"));
      await new Promise((r) => setTimeout(r, 60));
      const id = await ipc.stop();
      openMeeting(id);
    } finally {
      stopping = false;
    }
  });

export const togglePause = () =>
  attempt(async () => {
    const r = useLive.getState().recording;
    if (r) await ipc.setPaused(!r.paused);
  });

export const importMedia = () =>
  attempt(async () => {
    const s = useView.getState().shelf;
    const ids = await ipc.importMedia(s.kind === "folder" ? s.id : null);
    if (!ids[0]) return;
    useView.setState((v) => ({ shelf: v.shelf.kind === "folder" ? v.shelf : { kind: "all" } }));
    await refreshLibrary();
    openMeeting(ids[0]);
  });

export const openSample = () =>
  attempt(async () => {
    if (useUi.getState().addingSample) return;
    useUi.setState({ addingSample: true });
    try {
      const id = await ipc.addSample();
      await refreshLibrary();
      useView.setState({ shelf: { kind: "all" } });
      openMeeting(id);
    } finally {
      useUi.setState({ addingSample: false });
    }
  });

export const trash = (m: Pick<Meeting, "id" | "title">) =>
  attempt(async () => {
    await ipc.trash(m.id, true);
    if (useView.getState().meetingId === m.id) openMeeting(null);
    await refreshLibrary();
    say(`Moved “${m.title}” to the trash.`, { label: "Undo", run: () => restore(m.id) });
  });

export const restore = (id: string) =>
  attempt(async () => {
    await ipc.trash(id, false);
    useView.setState((v) => ({ shelf: v.shelf.kind === "trash" ? { kind: "all" } : v.shelf }));
    await refreshMeeting(id);
    openMeeting(id);
  });

export const undo = () =>
  attempt(async () => {
    const label = await undoStep();
    if (label) say(`Undid: ${label}`);
  });
export const redo = () =>
  attempt(async () => {
    const label = await redoStep();
    if (label) say(`Redid: ${label}`);
  });

export async function addNote(meetingId: string, atMs: number, text: string) {
  const note: Note = { id: newId(), atMs: Math.round(atMs), text };
  await change(
    "add note",
    () => ipc.saveNote(meetingId, note).then(() => refreshMeeting(meetingId)),
    () => ipc.deleteNote(note.id).then(() => refreshMeeting(meetingId)),
  );
}

/** Opens a note at the playhead, or jumps to the notepad while recording. */
export function noteHere() {
  const r = useLive.getState().recording;
  const id = useView.getState().meetingId;
  if (r && (id === r.meetingId || !id)) openMeeting(r.meetingId);
  window.dispatchEvent(
    new CustomEvent("minutelark:note", { detail: { atMs: r && id === r.meetingId ? elapsed() : now() } }),
  );
}

/** One key during a meeting, for when there is no time to type. */
export const markMoment = () =>
  attempt(async () => {
    const r = useLive.getState().recording;
    if (!r) return;
    await ipc.saveNote(r.meetingId, { id: newId(), atMs: Math.round(elapsed()), text: "Marked moment" });
    await refreshMeeting(r.meetingId);
  });

export const checkUpdates = () =>
  attempt(async () => {
    const v = await ipc.checkUpdate();
    if (v) say(`Version ${v} is installed.`, { label: "Restart", run: () => void ipc.restart() });
    else say("Minutelark is up to date.");
  });

export function askAi(): boolean {
  const s = client.getQueryData<{ ai: { model: string } | null }>(["settings"]);
  if (s?.ai?.model) return true;
  openSettings("ai");
  return false;
}
