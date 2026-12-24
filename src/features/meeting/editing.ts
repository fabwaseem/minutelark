// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type Reversal, record } from "@/lib/history";
import { type Edit, ipc, type Line, newId, type Patch, type Point, type PointKind } from "@/lib/ipc";
import { refreshMeeting } from "@/lib/queries";

const patching =
  (id: string, patch: Patch): Reversal =>
  async () => {
    const back = await ipc.applyPatch(id, patch);
    await refreshMeeting(id);
    return patching(id, back);
  };

/** Changes the transcript and remembers how to undo it. */
export async function edit(id: string, label: string, e: Edit): Promise<number> {
  const r = await ipc.edit(id, e);
  if (r.changed) record(label, patching(id, r.undo));
  await refreshMeeting(id);
  return r.changed;
}

const renaming =
  (id: string, speakerId: string, name: string): Reversal =>
  async () => {
    const before = await ipc.renameSpeaker(speakerId, name);
    await refreshMeeting(id);
    return renaming(id, speakerId, before);
  };
export async function renameSpeaker(id: string, speakerId: string, name: string) {
  record("rename speaker", await renaming(id, speakerId, name)());
}

export const SECTION: Record<PointKind, string> = {
  point: "Key points",
  decision: "Decisions",
  action: "Action items",
};

const saving =
  (id: string, next: Point | null, prev: Point | null): Reversal =>
  async () => {
    if (next) await ipc.savePoint(id, next);
    else if (prev) await ipc.deletePoint(prev.id);
    await refreshMeeting(id);
    return saving(id, prev, next);
  };
export async function savePoint(id: string, label: string, next: Point | null, prev: Point | null) {
  record(label, await saving(id, next, prev)());
}
export const pointFrom = (kind: PointKind, line?: Line): Point => ({
  id: newId(),
  section: SECTION[kind],
  kind,
  text: line?.text ?? "",
  owner: null,
  done: false,
  due: null,
  lineIds: line ? [line.id] : [],
});
