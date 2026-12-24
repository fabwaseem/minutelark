// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useRef, useState } from "react";
import { IconButton } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { type Entry, Menu } from "@/components/ui/menu";
import { attempt, redo, trash, undo } from "@/lib/actions";
import { fullDate, length, time } from "@/lib/format";
import { change, useHistory } from "@/lib/history";
import { type FullMeeting, ipc } from "@/lib/ipc";
import { refreshMeeting, useShelf } from "@/lib/queries";
import { useUi, useView } from "@/lib/ui";

function Chips({
  names,
  known,
  label,
  onChange,
}: {
  names: string[];
  known: string[];
  label: string;
  onChange: (names: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const add = (raw: string) => {
    const name = raw.trim();
    setAdding(false);
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) onChange([...names, name]);
  };
  const id = `known-${label}`;
  return (
    <>
      {names.map((n) => (
        <span
          key={n}
          className="group inline-flex h-6 items-center gap-1 rounded-ctl border border-edge bg-sheet pr-0.5 pl-1.5"
        >
          {n}
          <button
            type="button"
            aria-label={`Remove ${n}`}
            onClick={() => onChange(names.filter((x) => x !== n))}
            className="inline-flex size-5 items-center justify-center rounded-[2px] text-pencil hover:bg-press hover:text-ink"
          >
            <I.Close size={12} />
          </button>
        </span>
      ))}
      {adding ? (
        <>
          <input
            // biome-ignore lint/a11y/noAutofocus: opened by the person to type into.
            autoFocus
            list={id}
            aria-label={`Add ${label}`}
            maxLength={80}
            className="field !h-6 !w-32"
            onBlur={(e) => add(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add(e.currentTarget.value);
              if (e.key === "Escape") setAdding(false);
            }}
          />
          <datalist id={id}>
            {known
              .filter((k) => !names.includes(k))
              .map((k) => (
                <option key={k} value={k} />
              ))}
          </datalist>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex h-6 items-center gap-1 rounded-ctl px-1.5 text-pencil hover:bg-hover hover:text-ink"
        >
          <I.Plus size={13} /> Add {label}
        </button>
      )}
    </>
  );
}

export function Header({
  data,
  onRetranscribe,
  onDeleteAudio,
}: {
  data: FullMeeting;
  onRetranscribe: () => void;
  onDeleteAudio: () => void;
}) {
  const m = data.meeting;
  const { data: shelf } = useShelf();
  const { past, future } = useHistory();
  const showSummary = useView((v) => v.showSummary);
  const find = useUi((s) => s.find);
  const title = useRef<HTMLInputElement>(null);
  const patch = (label: string, next: Parameters<typeof ipc.patchMeeting>[1], back: typeof next) =>
    attempt(() =>
      change(
        label,
        () => ipc.patchMeeting(m.id, next).then(() => refreshMeeting(m.id)),
        () => ipc.patchMeeting(m.id, back).then(() => refreshMeeting(m.id)),
      ),
    );
  const names = (label: string, set: typeof ipc.setPeople, before: string[]) => (after: string[]) =>
    attempt(() =>
      change(
        label,
        () => set(m.id, after).then(() => refreshMeeting(m.id)),
        () => set(m.id, before).then(() => refreshMeeting(m.id)),
      ),
    );
  const folder = shelf?.folders.find((f) => f.id === m.folderId);
  const toFolder = (folderId: string | null) =>
    patch("move to folder", { folderId }, { folderId: m.folderId });
  const more: Entry[] = [
    {
      label: m.transcript === "none" ? "Transcribe" : "Transcribe again…",
      icon: I.Refresh,
      disabled: m.audio !== "present",
      run: onRetranscribe,
    },
    {
      label: "Tell voices apart…",
      icon: I.Person,
      disabled: m.audio !== "present" || !data.lines.length,
      run: () => useUi.setState({ dialog: "voices" }),
    },
    {
      label: "Keep from retention rules",
      icon: I.Lock,
      checked: m.keep,
      run: () => patch(m.keep ? "stop keeping" : "keep", { keep: !m.keep }, { keep: m.keep }),
    },
    "line",
    { label: "Delete audio only…", icon: I.Speaker, disabled: m.audio !== "present", run: onDeleteAudio },
    { label: "Move to trash", icon: I.Trash, danger: true, run: () => trash(m) },
  ];
  return (
    <header className="shrink-0 border-edge border-b bg-paper pt-2 pr-3 pb-2.5 pl-4">
      <div className="flex items-center gap-1">
        <input
          ref={title}
          key={m.title}
          defaultValue={m.title}
          aria-label="Meeting title"
          maxLength={300}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = m.title;
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            const next = e.target.value.trim();
            if (!next) e.target.value = m.title;
            else if (next !== m.title) patch("rename meeting", { title: next }, { title: m.title });
          }}
          className="-ml-1 min-w-0 flex-1 truncate rounded-ctl bg-transparent px-1 font-serif text-xl leading-8 hover:bg-hover focus:bg-blue-wash"
        />
        <IconButton
          label={past.length ? `Undo ${past.at(-1)?.label}` : "Undo"}
          keys="Ctrl Z"
          disabled={!past.length}
          onClick={undo}
        >
          <I.Undo />
        </IconButton>
        <IconButton
          label={future.length ? `Redo ${future.at(-1)?.label}` : "Redo"}
          keys="Ctrl Y"
          disabled={!future.length}
          onClick={redo}
        >
          <I.Redo />
        </IconButton>
        <span className="mx-1 h-4 w-px bg-edge" />
        <IconButton
          label="Find and replace"
          keys="Ctrl F"
          aria-pressed={find}
          onClick={() => useUi.setState({ find: !find })}
        >
          <I.Search />
        </IconButton>
        <IconButton label="Export" keys="Ctrl E" onClick={() => useUi.setState({ dialog: "export" })}>
          <I.Export />
        </IconButton>
        <IconButton
          label={showSummary ? "Hide summary" : "Show summary"}
          keys="Ctrl J"
          aria-pressed={showSummary}
          onClick={() => useView.setState({ showSummary: !showSummary })}
        >
          <I.Points />
        </IconButton>
        <Menu
          trigger={
            <button
              type="button"
              aria-label="More actions"
              className="inline-flex size-7 items-center justify-center rounded-ctl hover:bg-hover data-[popup-open]:bg-press"
            >
              <I.More />
            </button>
          }
          entries={more}
        />
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="mr-2 text-pencil">
          {m.source === "sample" && <span className="font-medium text-ink">Sample meeting. </span>}
          {fullDate(m.startedAt)}, {time(m.startedAt)}
          {m.durationMs > 0 && `, ${length(m.durationMs)}`}
        </span>
        <Menu
          trigger={
            <button
              type="button"
              className="inline-flex h-6 items-center gap-1 rounded-ctl px-1.5 text-pencil hover:bg-hover hover:text-ink data-[popup-open]:bg-press"
            >
              <I.Folder size={14} /> {folder?.name ?? "No folder"}
            </button>
          }
          entries={[
            { label: "No folder", checked: !m.folderId, run: () => toFolder(null) },
            ...(shelf?.folders ?? []).map((f) => ({
              label: f.name,
              checked: f.id === m.folderId,
              run: () => toFolder(f.id),
            })),
          ]}
        />
        <Chips
          label="person"
          names={data.people}
          known={shelf?.people.map((p) => p.name) ?? []}
          onChange={names("change people", ipc.setPeople, data.people)}
        />
        <Chips
          label="tag"
          names={data.tags}
          known={shelf?.tags.map((t) => t.name) ?? []}
          onChange={names("change tags", ipc.setTags, data.tags)}
        />
      </div>
    </header>
  );
}
