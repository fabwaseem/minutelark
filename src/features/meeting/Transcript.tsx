// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, Labelled, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { ContextMenu, type Entry, Menu } from "@/components/ui/menu";
import { addNote, attempt } from "@/lib/actions";
import { clock } from "@/lib/format";
import { change } from "@/lib/history";
import { type FullMeeting, ipc, type Line, type Note, type Point, type Speaker } from "@/lib/ipc";
import { mod } from "@/lib/platform";
import { now, onTime, playFrom, seek, usePlayer } from "@/lib/player";
import { refreshMeeting } from "@/lib/queries";
import {
  citedBy,
  lastBefore,
  lineAt,
  type Match,
  type Only,
  PAGE_MS,
  pageOf,
  placeNotes,
  visibleLines,
  wordAt,
  wordOffsets,
} from "@/lib/transcript";
import { useUi, useView } from "@/lib/ui";
import { edit, pointFrom, renameSpeaker, savePoint } from "./editing";
import { ReadingBar } from "./ReadingBar";

const RULE = 26;
/** The margin gives way before the speech does. */
export const marginWidth = (px: number) => `min(${px}px, 34%)`;

function grow(t: HTMLTextAreaElement) {
  t.style.height = "0";
  t.style.height = `${Math.max(1, Math.round(t.scrollHeight / RULE)) * RULE}px`;
}

/** Grows with its text and stays on the rules. */
export function PageInput({
  value,
  label,
  className = "",
  onSave,
  onCancel,
  placeholder,
}: {
  value: string;
  label: string;
  className?: string;
  placeholder?: string;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const t = ref.current;
    if (!t) return;
    grow(t);
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const text = ref.current?.value.trim() ?? "";
    if (save && text && text !== value) onSave(text);
    else onCancel();
  };
  return (
    <textarea
      ref={ref}
      defaultValue={value}
      aria-label={label}
      placeholder={placeholder}
      rows={1}
      onInput={(e) => grow(e.currentTarget)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") finish(false);
      }}
      className={`block w-full resize-none overflow-hidden bg-blue-wash px-1 -mx-1 outline-none ${className}`}
    />
  );
}

function marked(text: string, from: number, marks: Match[]): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of marks) {
    const a = Math.max(at, m.start - from);
    const b = Math.min(text.length, m.end - from);
    if (b <= a) continue;
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark key={m.start}>{text.slice(a, b)}</mark>);
    at = b;
  }
  if (!out.length) return text;
  out.push(text.slice(at));
  return out;
}

const Words = memo(function Words({ line, marks }: { line: Line; marks: Match[] | undefined }) {
  const offsets = marks && wordOffsets(line.words);
  if (!line.words.length) return <span>{line.text}</span>;
  return line.words.map((w, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a word's place in the line is its identity.
    <span key={i}>
      <span className="word" data-w={i} data-unsure={w.p !== undefined && w.p < 0.45 ? "" : undefined}>
        {marks && offsets ? marked(w.t, offsets[i] ?? 0, marks) : w.t}
      </span>{" "}
    </span>
  ));
});

function NoteItem({ note, meetingId }: { note: Note; meetingId: string }) {
  const [editing, setEditing] = useState(false);
  const save = (next: Note) => ipc.saveNote(meetingId, next).then(() => refreshMeeting(meetingId));
  const remove = () =>
    attempt(() =>
      change(
        "delete note",
        () => ipc.deleteNote(note.id).then(() => refreshMeeting(meetingId)),
        () => save(note),
      ),
    );
  if (editing)
    return (
      <PageInput
        label="Edit note"
        value={note.text}
        className="font-serif text-md leading-[26px] italic"
        onCancel={() => setEditing(false)}
        onSave={(text) => {
          setEditing(false);
          attempt(() =>
            change(
              "edit note",
              () => save({ ...note, text }),
              () => save(note),
            ),
          );
        }}
      />
    );
  return (
    <ContextMenu
      entries={() => [
        { label: "Play from here", icon: I.Play, run: () => playFrom(Math.max(0, note.atMs - 3000)) },
        { label: "Edit note", icon: I.Pen, run: () => setEditing(true) },
        "line",
        { label: "Delete note", icon: I.Trash, danger: true, run: remove },
      ]}
    >
      <button
        type="button"
        data-note={note.id}
        title={`Written at ${clock(note.atMs)}. Click to edit`}
        onClick={() => setEditing(true)}
        className="block w-full whitespace-pre-wrap break-words rounded-ctl text-left font-serif text-md leading-[26px] italic hover:bg-hover"
      >
        {note.text}
      </button>
    </ContextMenu>
  );
}

const POINT_ICON = { point: I.Points, decision: I.Diamond, action: I.Tick };
const POINT_NAME = { point: "Key point", decision: "Decision", action: "Action item" };

/** Shows that the summary rests on this line, and leads back to it. */
function Cited({ points }: { points: Point[] }) {
  return points.slice(0, 2).map((p) => {
    const Icon = POINT_ICON[p.kind];
    const label = `${POINT_NAME[p.kind]}: ${p.text}`;
    return (
      <button
        key={p.id}
        type="button"
        tabIndex={-1}
        title={label}
        aria-label={`Show in summary. ${label}`}
        onClick={() => {
          useView.setState({ showSummary: true });
          useUi.setState({ point: p.id });
        }}
        className="inline-flex h-[26px] w-4 shrink-0 items-center justify-center rounded-ctl text-blue hover:bg-blue-wash"
      >
        <Icon size={12} />
      </button>
    );
  });
}

/** The gap between two sheets of the pad, every ten minutes. Two rules tall. */
function PageBreak({ page }: { page: number }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: it carries text.
    <div role="separator" aria-label={`Page ${page + 1}, from ${clock(page * PAGE_MS)}`} className="h-[52px]">
      <div className="flex h-[26px] items-center border-edge border-y bg-desk">
        <span className="w-[var(--margin-w)] shrink-0 pr-3.5 text-right font-medium text-sm">
          {clock(page * PAGE_MS)}
        </span>
        <span className="pr-4 pl-5 text-pencil text-sm">Page {page + 1}</span>
        <span aria-hidden="true" className="perforated h-full flex-1" />
      </div>
    </div>
  );
}

interface RowProps {
  line: Line;
  index: number;
  page: number | null;
  cited: Point[] | undefined;
  speaker: Speaker | undefined;
  newVoice: boolean;
  isNow: boolean;
  flash: boolean;
  focusable: boolean;
  editing: boolean;
  marks: Match[] | undefined;
  notes: Note[] | undefined;
  noteAt: number | null;
  meetingId: string;
  menu: (index: number, word: number) => Entry[];
  voices: (index: number) => Entry[];
  onSaveText: (index: number, text: string | null) => void;
  onSaveNote: (text: string | null) => void;
  canPlay: boolean;
}

const Row = memo(function Row(p: RowProps) {
  const { line, index } = p;
  const word = useRef(-1);
  const tone = p.speaker?.track === 0 ? "text-blue" : "text-sepia";
  return (
    <>
      {p.page !== null && <PageBreak page={p.page} />}
      <div className="flex">
        <div className="flex w-[var(--margin-w)] shrink-0 pr-2.5 pl-3">
          <div className="mr-1 min-w-0 flex-1">
            {p.notes?.map((n) => (
              <NoteItem key={n.id} note={n} meetingId={p.meetingId} />
            ))}
            {p.noteAt !== null && (
              <PageInput
                label={`New note at ${clock(p.noteAt)}`}
                placeholder="Your note"
                value=""
                className="font-serif text-md leading-[26px] italic placeholder:text-pencil"
                onSave={p.onSaveNote}
                onCancel={() => p.onSaveNote(null)}
              />
            )}
          </div>
          {p.cited && <Cited points={p.cited} />}
          <button
            type="button"
            tabIndex={-1}
            disabled={!p.canPlay}
            onClick={() => playFrom(line.startMs)}
            aria-label={`Play from ${clock(line.startMs)}`}
            className={`h-[26px] shrink-0 rounded-ctl px-1 pt-0.5 text-sm enabled:hover:bg-hover ${p.isNow ? "font-semibold text-ink" : "text-pencil"}`}
          >
            {clock(line.startMs)}
          </button>
        </div>
        <ContextMenu className="min-w-0 flex-1" entries={() => p.menu(index, word.current)}>
          {/* biome-ignore lint/a11y/useSemanticElements: a line is no form field set. */}
          <div
            data-line={index}
            tabIndex={p.focusable ? 0 : -1}
            role="group"
            aria-label={`${p.speaker?.name ?? "Speaker"}, ${clock(line.startMs)}: ${line.text}`}
            onContextMenu={(e) => {
              const w = (e.target as HTMLElement).closest<HTMLElement>("[data-w]");
              word.current = w ? Number(w.dataset.w) : -1;
            }}
            className={`rounded-ctl pr-7 pl-5 outline-offset-[-2px] ${p.flash ? "bg-blue-wash" : ""}`}
          >
            {p.newVoice && (
              <Menu
                entries={p.voices(index)}
                trigger={
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`-ml-1 block h-[26px] max-w-full truncate rounded-ctl px-1 pt-0.5 font-semibold hover:bg-hover ${tone}`}
                  >
                    {p.speaker?.name ?? "Speaker"}
                  </button>
                }
              />
            )}
            <div className="on-rule readable max-w-[68ch] break-words">
              {p.editing ? (
                <PageInput
                  label="Edit line"
                  value={line.text}
                  onSave={(t) => p.onSaveText(index, t)}
                  onCancel={() => p.onSaveText(index, null)}
                />
              ) : (
                <Words line={line} marks={p.marks} />
              )}
            </div>
          </div>
        </ContextMenu>
      </div>
    </>
  );
});

type Naming = { kind: "rename"; speaker: Speaker } | { kind: "new"; lineIds: string[] };
function NameDialog({ meetingId, what, onClose }: { meetingId: string; what: Naming; onClose: () => void }) {
  const [name, setName] = useState(what.kind === "rename" ? what.speaker.name : "");
  const save = () =>
    attempt(async () => {
      if (what.kind === "rename") await renameSpeaker(meetingId, what.speaker.id, name.trim());
      else {
        const id = await ipc.addSpeaker(meetingId, name.trim());
        await edit(meetingId, "change speaker", { kind: "speaker", lineIds: what.lineIds, speakerId: id });
      }
      onClose();
    });
  return (
    <Dialog
      open
      onClose={onClose}
      width={380}
      title={what.kind === "rename" ? `Rename “${what.speaker.name}”` : "New speaker"}
      description={
        what.kind === "rename" ? "Changes the name on every line they said in this meeting." : undefined
      }
      footer={
        <Button big tone="primary" disabled={!name.trim()} onClick={save}>
          {what.kind === "rename" ? "Rename" : "Add speaker"}
        </Button>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save();
        }}
      >
        <Labelled label="Name">
          {(id) => (
            <input
              id={id}
              className="field"
              value={name}
              maxLength={80}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Labelled>
      </form>
    </Dialog>
  );
}

export function Transcript({
  data,
  canEdit,
  matches,
  match,
}: {
  data: FullMeeting;
  canEdit: boolean;
  matches: Match[];
  match: number;
}) {
  const { meeting, lines, speakers } = data;
  const id = meeting.id;
  const margin = useView((v) => v.margin);
  const canPlay = meeting.audio === "present";
  const box = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(-1);
  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [noteAt, setNoteAt] = useState<number | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const wheel = useRef(0);
  const [only, setOnly] = useState<Only>(null);
  const [away, setAway] = useState(false);
  const here = useRef<HTMLSpanElement>(null);
  const byId = useMemo(() => new Map(speakers.map((s) => [s.id, s])), [speakers]);
  const notes = useMemo(() => placeNotes(lines, data.notes), [lines, data.notes]);
  const cited = useMemo(() => citedBy(data.points), [data.points]);
  const visible = useMemo(() => visibleLines(lines, only, cited, notes), [lines, only, cited, notes]);
  const count = visible?.length ?? lines.length;
  /** Rows on screen and lines in the meeting differ while a filter is on. */
  const lineOf = useCallback((row: number) => (visible ? (visible[row] ?? -1) : row), [visible]);
  const rowOf = useCallback(
    (i: number) => {
      if (!visible) return i;
      const r = lastBefore(visible, i, (x) => x);
      return visible[r] === i ? r : -1;
    },
    [visible],
  );
  const long = meeting.durationMs > PAGE_MS;
  const headOf = (row: number) => {
    const line = lines[lineOf(row)];
    const prev = lines[lineOf(row - 1)];
    const page =
      line && long && pageOf(line.startMs) > (prev ? pageOf(prev.startMs) : 0) ? pageOf(line.startMs) : null;
    return { page, newVoice: page !== null || prev?.speakerId !== line?.speakerId };
  };
  const marks = useMemo(() => {
    const m = new Map<number, Match[]>();
    for (const x of matches) m.set(x.line, [...(m.get(x.line) ?? []), x]);
    return m;
  }, [matches]);

  const v = useVirtualizer({
    count,
    getScrollElement: () => box.current,
    estimateSize: (row) => {
      const h = headOf(row);
      const text = Math.max(1, Math.ceil((lines[lineOf(row)]?.text.length ?? 60) / 56));
      return (text + (h.newVoice ? 1 : 0) + (h.page === null ? 0 : 2)) * RULE;
    },
    getItemKey: (row) => lines[lineOf(row)]?.id ?? row,
    overscan: 8,
    paddingStart: RULE,
    paddingEnd: RULE * 6,
  });
  const reveal = useCallback(
    (i: number, always = false) => {
      const el = box.current;
      const at = rowOf(i);
      if (!el || at < 0) return;
      const row = el.querySelector(`[data-index="${at}"]`)?.getBoundingClientRect();
      const page = el.getBoundingClientRect();
      if (!always && row && row.top > page.top + 40 && row.bottom < page.bottom - 80) return;
      v.scrollToIndex(at, { align: "center" });
    },
    [v, rowOf],
  );

  /** Keeps the time at the top right, and offers a way back to the playhead. */
  const look = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const top = v.getVirtualItemForOffset(el.scrollTop + RULE);
    const line = top && lines[lineOf(top.index)];
    if (here.current) here.current.textContent = line ? clock(line.startMs) : "";
    if (!usePlayer.getState().playing) return setAway(false);
    const row = rowOf(lineAt(lines, now()));
    const r = row < 0 ? null : el.querySelector(`[data-index="${row}"]`)?.getBoundingClientRect();
    const page = el.getBoundingClientRect();
    setAway(row >= 0 && (!r || r.bottom < page.top + RULE || r.top > page.bottom - RULE));
  }, [v, lines, lineOf, rowOf]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new filter moves everything.
  useEffect(() => {
    const f = requestAnimationFrame(look);
    return () => cancelAnimationFrame(f);
  }, [look, only]);
  useEffect(() => usePlayer.subscribe(look), [look]);

  // Marks the spoken word without re-rendering the page.
  useEffect(() => {
    let shown: Element | null = null;
    let line = -1;
    const show = (ms: number) => {
      const i = lineAt(lines, ms);
      if (i !== line) {
        line = i;
        setCurrent(i);
        if (usePlayer.getState().playing && performance.now() - wheel.current > 4000) reveal(i);
        else look();
      }
      const l = lines[i];
      const w = l ? wordAt(l.words, ms) : -1;
      const el = w < 0 ? null : (box.current?.querySelector(`[data-line="${i}"] [data-w="${w}"]`) ?? null);
      if (el !== shown) {
        shown?.removeAttribute("data-now");
        el?.setAttribute("data-now", "");
        shown = el;
      }
    };
    show(now());
    const off = onTime(show);
    return () => {
      off();
      shown?.removeAttribute("data-now");
    };
  }, [lines, reveal, look]);

  const target = useUi((s) => s.target);
  useEffect(() => {
    if (target?.meetingId !== id || !lines.length) return;
    const i = target.lineId
      ? lines.findIndex((l) => l.id === target.lineId)
      : Math.max(0, lineAt(lines, target.atMs ?? 0));
    const line = lines[i];
    // A line the filter hides comes back before it is shown.
    if (line && rowOf(i) < 0) return setOnly(null);
    useUi.setState({ target: null });
    if (!line) return;
    seek(target.atMs ?? line.startMs);
    setCursor(i);
    setFlash(line.id);
    // Twice, because rows are measured only once they have been near the view.
    reveal(i, true);
    requestAnimationFrame(() => reveal(i, true));
  }, [target, id, lines, reveal, rowOf]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash]);
  useEffect(() => {
    const m = matches[match];
    if (!m) return;
    if (rowOf(m.line) < 0) setOnly(null);
    else reveal(m.line);
  }, [match, matches, reveal, rowOf]);
  useEffect(() => {
    const open = (e: Event) => {
      const ms = (e as CustomEvent<{ atMs: number }>).detail.atMs;
      const i = Math.max(0, lineAt(lines, ms));
      if (rowOf(i) < 0) setOnly(null);
      reveal(i);
      setNoteAt(ms);
    };
    window.addEventListener("minutelark:note", open);
    return () => window.removeEventListener("minutelark:note", open);
  }, [lines, reveal, rowOf]);
  const noteLine = noteAt === null ? null : lines[Math.max(0, lineAt(lines, noteAt))]?.id;

  const focusRow = (row: number) => {
    const at = Math.min(count - 1, Math.max(0, row));
    const i = lineOf(at);
    setCursor(i);
    v.scrollToIndex(at, { align: "auto" });
    requestAnimationFrame(() =>
      box.current?.querySelector<HTMLElement>(`[data-line="${i}"]`)?.focus({ preventScroll: true }),
    );
  };

  const setSpeaker = (lineIds: string[], speakerId: string) =>
    attempt(() => edit(id, "change speaker", { kind: "speaker", lineIds, speakerId }));
  const speakerItems = (lineIds: string[], now: string | undefined): Entry[] => [
    ...speakers.map((s) => ({
      label: s.name,
      checked: s.id === now,
      disabled: !canEdit,
      run: () => s.id !== now && setSpeaker(lineIds, s.id),
    })),
    {
      label: "Someone else…",
      icon: I.Plus,
      disabled: !canEdit,
      run: () => setNaming({ kind: "new", lineIds }),
    },
  ];
  const menu = (i: number, word: number): Entry[] => {
    const l = lines[i];
    if (!l) return [];
    const off = !canEdit;
    const add = (kind: "point" | "decision" | "action") => () =>
      attempt(async () => {
        await savePoint(id, "add to summary", pointFrom(kind, l), null);
        useView.setState({ showSummary: true });
      });
    return [
      {
        label: word > 0 ? "Play from this word" : "Play from here",
        icon: I.Play,
        disabled: !canPlay,
        run: () => playFrom(l.words[word]?.s ?? l.startMs),
      },
      { label: "Write a note here", icon: I.Note, run: () => setNoteAt(l.words[word]?.s ?? l.startMs) },
      {
        label: "Add to summary as",
        icon: I.Points,
        items: [
          { label: "Key point", run: add("point") },
          { label: "Decision", run: add("decision") },
          { label: "Action item", run: add("action") },
        ],
      },
      "line",
      { label: "Edit text", icon: I.Pen, keys: "Enter", disabled: off, run: () => setEditing(l.id) },
      { label: "Change speaker", icon: I.Person, disabled: off, items: speakerItems([l.id], l.speakerId) },
      {
        label: "Split before this word",
        icon: I.Split,
        disabled: off || word <= 0,
        run: () => attempt(() => edit(id, "split line", { kind: "split", lineId: l.id, word })),
      },
      {
        label: "Join to the line above",
        icon: I.Merge,
        disabled: off || i === 0,
        run: () => attempt(() => edit(id, "join lines", { kind: "mergeUp", lineId: l.id })),
      },
      {
        label: "Copy line",
        icon: I.Copy,
        run: () =>
          attempt(async () => {
            await navigator.clipboard.writeText(`${byId.get(l.speakerId)?.name ?? "Speaker"}: ${l.text}`);
            say("Copied.");
          }),
      },
      "line",
      {
        label: "Delete line",
        icon: I.Trash,
        danger: true,
        disabled: off,
        run: () => attempt(() => edit(id, "delete line", { kind: "delete", lineIds: [l.id] })),
      },
    ];
  };
  /** The name heads a run of lines, so its menu acts on the whole run. */
  const voices = (i: number): Entry[] => {
    const who = lines[i]?.speakerId;
    const run: string[] = [];
    for (let j = i; j < lines.length && lines[j]?.speakerId === who; j++) run.push(lines[j]?.id ?? "");
    const speaker = who ? byId.get(who) : undefined;
    return [
      ...(speaker
        ? [
            {
              label: `Rename “${speaker.name}”…`,
              icon: I.Pen,
              run: () => setNaming({ kind: "rename", speaker }),
            },
          ]
        : []),
      "line",
      ...speakerItems(run, who),
    ];
  };
  // Rows are memoised, so they get stable callbacks that read the latest state.
  const latest = useRef({ menu, voices });
  latest.current = { menu, voices };
  const menuOf = useCallback((i: number, w: number) => latest.current.menu(i, w), []);
  const voicesOf = useCallback((i: number) => latest.current.voices(i), []);
  const saveText = useCallback(
    (i: number, text: string | null) => {
      setEditing(null);
      const l = lines[i];
      if (text !== null && l) attempt(() => edit(id, "edit text", { kind: "text", lineId: l.id, text }));
      requestAnimationFrame(() =>
        box.current?.querySelector<HTMLElement>(`[data-line="${i}"]`)?.focus({ preventScroll: true }),
      );
    },
    [id, lines],
  );
  const saveNote = useCallback(
    (text: string | null) => {
      const ms = noteAt;
      setNoteAt(null);
      if (text && ms !== null) attempt(() => addNote(id, ms, text));
    },
    [id, noteAt],
  );

  // The cursor may be on a line the filter hides; something must stay reachable.
  const tabStop = rowOf(cursor) < 0 ? lineOf(0) : cursor;
  return (
    <>
      <ReadingBar
        data={data}
        margin={marginWidth(margin)}
        here={here}
        only={only}
        onOnly={setOnly}
        cited={lines.reduce((n, l) => n + (cited.has(l.id) ? 1 : 0), 0)}
        noted={notes.size}
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: one handler serves every word on the page. */}
        <div
          ref={box}
          onScroll={look}
          onWheel={() => {
            wheel.current = performance.now();
          }}
          onClick={(e) => {
            if (!canPlay || !window.getSelection()?.isCollapsed) return;
            const w = (e.target as HTMLElement).closest<HTMLElement>("[data-w]");
            const l = w?.closest<HTMLElement>("[data-line]");
            const line = lines[Number(l?.dataset.line)];
            if (!w || !line) return;
            setCursor(Number(l?.dataset.line));
            playFrom(line.words[Number(w.dataset.w)]?.s ?? line.startMs);
          }}
          onDoubleClick={(e) => {
            const l = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
            const line = lines[Number(l?.dataset.line)];
            if (line && canEdit && !(e.target instanceof HTMLButtonElement)) {
              window.getSelection()?.removeAllRanges();
              setEditing(line.id);
            }
          }}
          onKeyDown={(e) => {
            if (!(e.target as HTMLElement).matches("[data-line]")) return;
            const l = lines[cursor];
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              focusRow(rowOf(cursor) + (e.key === "ArrowDown" ? 1 : -1));
            } else if (/^[1-9]$/.test(e.key) && !mod(e) && !e.altKey && l) {
              // Number keys sort out who spoke in a call with several people.
              const s = speakers[Number(e.key) - 1];
              if (!s || !canEdit) return;
              e.preventDefault();
              if (s.id !== l.speakerId) setSpeaker([l.id], s.id);
              focusRow(rowOf(cursor) + 1);
            } else if (e.key === "Enter" && l) {
              e.preventDefault();
              if (mod(e)) {
                if (canPlay) playFrom(l.startMs);
              } else if (canEdit) setEditing(l.id);
            }
          }}
          className="relative min-h-0 flex-1 overflow-y-auto bg-paper [overflow-anchor:none]"
        >
          {/* biome-ignore lint/a11y/useSemanticElements: rows are placed by the virtual list. */}
          <div
            role="list"
            aria-label="Transcript"
            className="ruled relative min-h-full"
            style={{ height: v.getTotalSize(), "--margin-w": marginWidth(margin) } as React.CSSProperties}
          >
            <div
              aria-hidden="true"
              style={{ left: marginWidth(margin) }}
              className="absolute inset-y-0 w-[1.5px] bg-margin"
            />
            {v.getVirtualItems().map((r) => {
              const i = lineOf(r.index);
              const line = lines[i];
              if (!line) return null;
              const head = headOf(r.index);
              return (
                // biome-ignore lint/a11y/useSemanticElements: rows are placed by the virtual list.
                <div
                  key={r.key}
                  role="listitem"
                  ref={v.measureElement}
                  data-index={r.index}
                  style={{ transform: `translateY(${r.start}px)` }}
                  className="absolute inset-x-0 top-0"
                >
                  <Row
                    line={line}
                    index={i}
                    page={head.page}
                    cited={cited.get(line.id)}
                    speaker={byId.get(line.speakerId)}
                    newVoice={head.newVoice}
                    isNow={i === current}
                    flash={flash === line.id}
                    focusable={i === tabStop}
                    editing={editing === line.id}
                    marks={marks.get(i)}
                    notes={notes.get(line.id)}
                    noteAt={noteLine === line.id ? noteAt : null}
                    meetingId={id}
                    menu={menuOf}
                    voices={voicesOf}
                    onSaveText={saveText}
                    onSaveNote={saveNote}
                    canPlay={canPlay}
                  />
                </div>
              );
            })}
          </div>
        </div>
        {!count && (
          <p
            className="on-rule absolute top-[26px] right-6 left-[calc(var(--gap)+20px)]"
            style={{ "--gap": marginWidth(margin) } as React.CSSProperties}
          >
            No lines match this filter any more.{" "}
            <button type="button" className="text-blue underline" onClick={() => setOnly(null)}>
              Show every line
            </button>
          </p>
        )}
        {away && (
          <Button
            className="arrive !absolute bottom-3 left-1/2 -translate-x-1/2 shadow-float"
            onClick={() => {
              wheel.current = 0;
              const go = () => reveal(lineAt(lines, now()), true);
              // Again once the rows there are measured, which can move them.
              go();
              requestAnimationFrame(() => {
                go();
                requestAnimationFrame(look);
              });
            }}
          >
            <I.Play size={12} /> Back to playback
          </Button>
        )}
        {naming && <NameDialog meetingId={id} what={naming} onClose={() => setNaming(null)} />}
      </div>
    </>
  );
}
