// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { Dialog } from "@base-ui/react/dialog";
import { type ComponentType, useEffect, useMemo, useRef, useState } from "react";
import { Keys } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import {
  importMedia,
  markMoment,
  newRecording,
  noteHere,
  openSample,
  redo,
  stopRecording,
  togglePause,
  undo,
} from "@/lib/actions";
import { day } from "@/lib/format";
import { useAllMeetings, useShelf } from "@/lib/queries";
import {
  openAccount,
  openMeeting,
  openSettings,
  showLibrary,
  toggleLibrary,
  useLive,
  useUi,
  useView,
} from "@/lib/ui";

interface Command {
  id?: string;
  label: string;
  hint?: string;
  keys?: string;
  icon: ComponentType<{ size?: number }>;
  run: () => void;
}

/** Every typed word must start some word of the label. */
export function matches(label: string, query: string): boolean {
  const words = label.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((q) => words.some((w) => w.startsWith(q)));
}

function useCommands(): Command[] {
  const recording = useLive((s) => s.recording);
  const meetingId = useView((s) => s.meetingId);
  return useMemo(() => {
    const c: Command[] = recording
      ? [
          { label: "Stop recording", icon: I.Stop, keys: "Ctrl Shift R", run: stopRecording },
          {
            label: recording.paused ? "Resume recording" : "Pause recording",
            icon: recording.paused ? I.Mic : I.Pause,
            keys: "Ctrl Shift P",
            run: togglePause,
          },
          { label: "Mark this moment", icon: I.Flag, keys: "Ctrl D", run: markMoment },
        ]
      : [{ label: "New recording", icon: I.Mic, keys: "Ctrl Shift R", run: newRecording }];
    c.push({ label: "Import audio or video", icon: I.Import, keys: "Ctrl I", run: importMedia });
    if (meetingId)
      c.push(
        { label: "Write a note here", icon: I.Note, keys: "Ctrl M", run: noteHere },
        {
          label: "Find and replace in transcript",
          icon: I.Search,
          keys: "Ctrl F",
          run: () => useUi.setState({ find: true, settings: null }),
        },
        {
          label: "Go to a time in transcript",
          icon: I.Clock,
          keys: "Ctrl G",
          run: () => setTimeout(() => document.querySelector<HTMLInputElement>("#goto")?.select(), 50),
        },
        {
          label: "Write a follow-up email",
          icon: I.Pen,
          run: () => useUi.setState({ dialog: "followUp", settings: null }),
        },
        {
          label: "Export this meeting",
          icon: I.Export,
          keys: "Ctrl E",
          run: () => useUi.setState({ dialog: "export", settings: null }),
        },
        {
          label: "Show or hide summary",
          icon: I.Points,
          keys: "Ctrl J",
          run: () => useView.setState((v) => ({ showSummary: !v.showSummary })),
        },
        { label: "Undo", icon: I.Undo, keys: "Ctrl Z", run: undo },
        { label: "Redo", icon: I.Redo, keys: "Ctrl Y", run: redo },
      );
    c.push(
      { label: "Show or hide meeting list", icon: I.Panes, keys: "Ctrl B", run: toggleLibrary },
      {
        label: "Open action items from all meetings",
        icon: I.Tick,
        run: () => {
          useView.setState({ shelf: { kind: "actions" } });
          useUi.setState({ settings: null, query: "" });
          showLibrary();
        },
      },
      { label: "Settings", icon: I.Gear, keys: "Ctrl ,", run: () => openSettings() },
      { label: "Manage speech models", icon: I.Gear, run: () => openSettings("speech") },
      { label: "Edit custom vocabulary", icon: I.Gear, run: () => openSettings("vocabulary") },
      { label: "Set up AI summaries", icon: I.Gear, run: () => openSettings("ai") },
      { label: "Edit templates", icon: I.Gear, run: () => openSettings("templates") },
      { label: "Retention rules", icon: I.Gear, run: () => openSettings("retention") },
      { label: "Add the sample calls", icon: I.Pad, run: openSample },
      {
        label: "Keyboard shortcuts",
        icon: I.Info,
        keys: "Ctrl /",
        run: () => useUi.setState({ dialog: "shortcuts" }),
      },
    );
    return c;
  }, [recording, meetingId]);
}

export function Palette() {
  const open = useUi((s) => s.dialog === "palette");
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => !o && useUi.setState((s) => (s.dialog === "palette" ? { dialog: null } : s))}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40" />
        <Dialog.Popup
          aria-label="Command palette"
          className="floating fixed top-11 left-1/2 z-40 w-[560px] max-w-[calc(100vw-48px)] -translate-x-1/2 overflow-hidden !transition-none"
        >
          <Body />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Body() {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const commands = useCommands();
  const { data } = useAllMeetings();
  const { data: shelf } = useShelf();
  const list = useRef<HTMLDivElement>(null);
  const found = useMemo(() => {
    const meetings: Command[] = (data ?? [])
      .filter((m) => query && matches(`${m.title} ${m.people.join(" ")}`, query))
      .slice(0, 30)
      .map((m) => ({
        id: m.id,
        label: m.title,
        hint: day(m.startedAt),
        icon: I.Pad,
        run: () => {
          useView.setState({ shelf: { kind: "all" } });
          openMeeting(m.id);
        },
      }));
    const clients: Command[] = [
      ...(shelf?.folders ?? [])
        .filter((f) => f.count)
        .map((f) => ({ id: f.id, name: f.name, of: { kind: "folder" as const, id: f.id } })),
      ...(shelf?.people ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        of: { kind: "person" as const, name: p.name },
      })),
    ]
      .map((x) => ({
        id: x.id,
        label: `Where things stand with ${x.name}`,
        icon: I.Tick,
        run: () => openAccount(x.of),
      }))
      .filter((c) => query && matches(c.label, query))
      .slice(0, 12);
    const all = [...commands.filter((c) => matches(c.label, query)), ...clients, ...meetings];
    if (query.trim())
      all.push({
        label: `Search all transcripts for “${query.trim()}”`,
        icon: I.Search,
        run: () => useUi.setState({ query: query.trim(), settings: null }),
      });
    return all;
  }, [commands, data, shelf, query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  });
  const pick = (c?: Command) => {
    if (!c) return;
    useUi.setState({ dialog: null });
    // After focus has gone back to the page.
    setTimeout(c.run);
  };
  return (
    <>
      <input
        // biome-ignore lint/a11y/noAutofocus: a palette exists to be typed into.
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (d) {
            e.preventDefault();
            setAt((at + d + found.length) % found.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(found[at]);
          }
        }}
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={`palette-${at}`}
        aria-label="Go to a meeting or command"
        placeholder="Go to a meeting or command"
        className="h-10 w-full border-edge border-b bg-paper px-3.5 text-md outline-none placeholder:text-pencil"
      />
      <div
        ref={list}
        id="palette-list"
        role="listbox"
        aria-label="Results"
        className="max-h-[380px] overflow-y-auto p-1"
      >
        {found.map((c, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the input handles the keys.
          <div
            key={c.id ?? c.label}
            id={`palette-${i}`}
            role="option"
            tabIndex={-1}
            aria-selected={i === at}
            onPointerMove={() => setAt(i)}
            onClick={() => pick(c)}
            className="flex h-8 items-center gap-2.5 rounded-ctl px-2.5 aria-selected:bg-blue-wash"
          >
            <c.icon size={15} />
            <span className="flex-1 truncate">{c.label}</span>
            {c.hint && <span className="text-pencil">{c.hint}</span>}
            {c.keys && <Keys of={c.keys} />}
          </div>
        ))}
      </div>
    </>
  );
}
