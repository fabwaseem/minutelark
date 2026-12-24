// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, ErrorNote, Progress, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { ContextMenu, type Entry } from "@/components/ui/menu";
import { attempt, importMedia, newRecording, restore, trash } from "@/lib/actions";
import { clock, day, dayGroup, length, plural, time } from "@/lib/format";
import { type Action, type HitGroup, ipc, type MeetingRow, type With } from "@/lib/ipc";
import { refreshLibrary, refreshMeeting, useAccount, useActions, useMeetings, useShelf } from "@/lib/queries";
import { snippetParts } from "@/lib/transcript";
import { openAccount, openMeeting, useLive, useUi, useView } from "@/lib/ui";

function State({ m }: { m: MeetingRow }) {
  const job = useLive((s) => s.jobs.find((j) => j.meetingId === m.id));
  const recording = useLive((s) => s.recording?.meetingId === m.id);
  if (recording)
    return (
      <span className="flex items-center gap-1.5 font-medium text-margin-ink">
        <span className="size-2 rounded-full bg-margin" /> Recording
      </span>
    );
  if (job) {
    const what = { import: "Importing", transcribe: "Transcribing", voices: "Telling voices apart" }[
      job.kind
    ];
    return (
      <span className="grid gap-1">
        <span className="text-pencil">
          {job.progress === null
            ? job.kind === "import"
              ? "Waiting to import"
              : "Waiting to transcribe"
            : `${what}, ${Math.round(job.progress * 100)}%`}
        </span>
        <Progress value={job.progress} label={what} />
      </span>
    );
  }
  if (m.transcript === "none") return <span className="text-pencil">No transcript yet</span>;
  if (m.transcript === "failed") return <span className="text-margin-ink">Transcription failed</span>;
  return <span className="line-clamp-2 text-pencil">{m.excerpt}</span>;
}

function Row({ m, on }: { m: MeetingRow; on: boolean }) {
  return (
    <button
      type="button"
      data-meeting={m.id}
      aria-current={on ? "true" : undefined}
      onClick={() => openMeeting(m.id)}
      className="grid h-full w-full grid-cols-[minmax(0,1fr)] content-start gap-0.5 border-edge border-b px-3 py-2 text-left hover:bg-hover aria-[current]:bg-blue-wash"
    >
      <span className="flex items-baseline gap-2">
        <span
          className="flex-1 truncate font-serif text-md"
          title={m.title.length > 28 ? m.title : undefined}
        >
          {m.title}
        </span>
        <span className="text-pencil text-sm">
          {["Today", "Yesterday"].includes(dayGroup(m.startedAt)) ? time(m.startedAt) : day(m.startedAt)}
        </span>
      </span>
      <span className="flex gap-2 text-pencil text-sm">
        {m.source === "sample" && <span className="font-medium text-ink">Sample</span>}
        {m.durationMs > 0 && <span className="shrink-0">{length(m.durationMs)}</span>}
        {m.people.length > 0 && <span className="truncate">{m.people.join(", ")}</span>}
        {m.openActions > 0 && <span className="ml-auto shrink-0">{plural(m.openActions, "action")}</span>}
      </span>
      <State m={m} />
    </button>
  );
}

function rowMenu(
  m: MeetingRow,
  folders: { id: string; name: string }[],
  ask: (m: MeetingRow) => void,
): Entry[] {
  if (m.trashedAt)
    return [
      { label: "Put back", icon: I.Undo, run: () => restore(m.id) },
      "line",
      { label: "Delete permanently…", icon: I.Trash, danger: true, run: () => ask(m) },
    ];
  const move = (folderId: string | null) =>
    attempt(async () => {
      await ipc.patchMeeting(m.id, { folderId });
      await refreshLibrary();
    });
  return [
    { label: "Open", icon: I.Pad, run: () => openMeeting(m.id) },
    {
      label: "Move to folder",
      icon: I.Folder,
      items: [
        { label: "No folder", checked: !m.folderId, run: () => move(null) },
        ...(folders.length ? (["line"] as Entry[]) : []),
        ...folders.map((f) => ({ label: f.name, checked: m.folderId === f.id, run: () => move(f.id) })),
      ],
    },
    "line",
    { label: "Move to trash", icon: I.Trash, danger: true, run: () => trash(m) },
  ];
}

type Item = { head: string } | { m: MeetingRow };

function List({ rows, trashView }: { rows: MeetingRow[]; trashView: boolean }) {
  const open = useView((v) => v.meetingId);
  const { data: shelf } = useShelf();
  const [doomed, setDoomed] = useState<MeetingRow | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const items = useMemo(() => {
    const out: Item[] = [];
    let head = "";
    for (const m of rows) {
      const g = dayGroup(m.startedAt);
      if (g !== head) out.push({ head: g });
      head = g;
      out.push({ m });
    }
    return out;
  }, [rows]);
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => box.current,
    estimateSize: (i) => (items[i] && "head" in items[i] ? 26 : 98),
    getItemKey: (i) => {
      const it = items[i];
      return it && "m" in it ? it.m.id : `h${i}`;
    },
    overscan: 8,
  });
  const move = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const now = rows.findIndex((r) => r.id === open);
    if (e.key === "Delete" && rows[now] && !trashView) return trash(rows[now]);
    const next = rows[Math.min(rows.length - 1, Math.max(0, now + d))];
    if (!d || !next) return;
    e.preventDefault();
    openMeeting(next.id);
    v.scrollToIndex(items.findIndex((x) => "m" in x && x.m.id === next.id));
    requestAnimationFrame(() =>
      box.current?.querySelector<HTMLElement>(`[data-meeting="${next.id}"]`)?.focus({ preventScroll: true }),
    );
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the buttons inside.
    <div ref={box} onKeyDown={move} className="min-h-0 flex-1 overflow-y-auto">
      <div style={{ height: v.getTotalSize() }} className="relative">
        {v.getVirtualItems().map((r) => {
          const it = items[r.index];
          if (!it) return null;
          return (
            <div
              key={r.key}
              style={{ height: r.size, transform: `translateY(${r.start}px)` }}
              className="absolute inset-x-0 top-0"
            >
              {"head" in it ? (
                <h3 className="flex h-full items-center border-edge border-b bg-sheet px-3 text-pencil text-sm">
                  {it.head}
                </h3>
              ) : (
                <ContextMenu
                  className="h-full"
                  entries={() => rowMenu(it.m, shelf?.folders ?? [], setDoomed)}
                >
                  <Row m={it.m} on={it.m.id === open} />
                </ContextMenu>
              )}
            </div>
          );
        })}
      </div>
      <Dialog
        open={!!doomed}
        onClose={() => setDoomed(null)}
        width={400}
        title="Delete permanently?"
        description={`“${doomed?.title}”, its audio, transcript and notes will be erased. This cannot be undone.`}
        footer={
          <>
            <Button big onClick={() => setDoomed(null)}>
              Keep it
            </Button>
            <Button
              big
              tone="danger"
              onClick={() =>
                attempt(async () => {
                  if (!doomed) return;
                  if (open === doomed.id) openMeeting(null);
                  setDoomed(null);
                  await ipc.deleteForever(doomed.id);
                  await refreshLibrary();
                  say("Deleted permanently.");
                })
              }
            >
              Delete permanently
            </Button>
          </>
        }
      />
    </div>
  );
}

function Snippet({ text }: { text: string }) {
  return snippetParts(text).map((p, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string.
    p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>,
  );
}

const KIND = { title: "Title", line: "", note: "Note", point: "Summary" } as const;

function Results({ groups }: { groups: HitGroup[] }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {groups.map((g) => (
        <section key={g.meetingId} className="border-edge border-b py-1.5">
          <button
            type="button"
            onClick={() => openMeeting(g.meetingId)}
            className="flex w-full items-baseline gap-2 px-3 py-1 text-left hover:bg-hover"
          >
            <span className="flex-1 truncate font-serif text-md">{g.title}</span>
            <span className="text-pencil text-sm">{day(g.startedAt)}</span>
          </button>
          {g.hits.slice(0, 6).map((h) => (
            <button
              key={h.reference}
              type="button"
              onClick={() =>
                openMeeting(g.meetingId, {
                  lineId: h.kind === "line" ? h.reference : undefined,
                  atMs: h.atMs ?? undefined,
                })
              }
              className="flex w-full gap-2 px-3 py-1 text-left hover:bg-hover"
            >
              <span className="w-14 shrink-0 pt-px text-pencil text-sm">
                {h.atMs !== null ? clock(h.atMs) : KIND[h.kind]}
              </span>
              <span className="line-clamp-2 font-serif">
                <Snippet text={h.snippet} />
              </span>
            </button>
          ))}
          {g.hits.length > 6 && (
            <p className="px-3 pl-[76px] text-pencil text-sm">{g.hits.length - 6} more in this meeting</p>
          )}
        </section>
      ))}
    </div>
  );
}

/** The way into the running account of the folder or person being looked at. */
function AccountRow({ of }: { of: With }) {
  const { data } = useAccount(of);
  const on = useView((v) => !!v.account);
  if (!data?.meetings) return null;
  const n = (side: string) => data.entries.filter((e) => e.side === side && !e.point.done).length;
  return (
    <button
      type="button"
      aria-current={on ? "true" : undefined}
      onClick={() => openAccount(of)}
      className="flex items-center gap-2 border-edge border-b px-3 py-2.5 text-left hover:bg-hover aria-[current]:bg-blue-wash"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Where things stand</span>
        <span className="block text-pencil">
          You owe {n("mine")}, they owe {n("theirs")}
        </span>
      </span>
      <I.Right size={14} className="text-pencil" />
    </button>
  );
}

/** What everyone agreed to do, from every meeting. */
function Actions() {
  const { data, error, refetch, isPending } = useActions(true);
  const [doneToo, setDoneToo] = useState(false);
  const groups = useMemo(() => {
    const m = new Map<string, Action[]>();
    for (const a of data ?? [])
      if (doneToo || !a.point.done) m.set(a.meetingId, [...(m.get(a.meetingId) ?? []), a]);
    return [...m.values()];
  }, [data, doneToo]);
  if (error)
    return (
      <div className="p-3">
        <ErrorNote error={error} onRetry={() => void refetch()} />
      </div>
    );
  if (isPending) return <p className="p-3 text-pencil">Collecting action items…</p>;
  const toggle = (a: Action) =>
    attempt(async () => {
      const set = async (done: boolean) => {
        await ipc.savePoint(a.meetingId, { ...a.point, done });
        await refreshMeeting(a.meetingId);
      };
      await set(!a.point.done);
      if (!a.point.done) say("Marked done.", { label: "Undo", run: () => attempt(() => set(false)) });
    });
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {groups.map((g) => {
          const first = g[0];
          return (
            first && (
              <section key={first.meetingId} className="border-edge border-b py-1.5">
                <button
                  type="button"
                  onClick={() => openMeeting(first.meetingId)}
                  className="flex w-full items-baseline gap-2 px-3 py-1 text-left hover:bg-hover"
                >
                  <span className="flex-1 truncate font-medium">{first.title}</span>
                  <span className="text-pencil text-sm">{day(first.startedAt)}</span>
                </button>
                {g.map((a) => (
                  <div key={a.point.id} className="flex gap-2 px-3 py-1">
                    <input
                      type="checkbox"
                      checked={a.point.done}
                      onChange={() => toggle(a)}
                      aria-label={`Done: ${a.point.text}`}
                      className="mt-[3px] size-4 shrink-0 accent-[var(--blue)]"
                    />
                    <button
                      type="button"
                      title="Open where it was said"
                      onClick={() => {
                        openMeeting(
                          a.meetingId,
                          a.point.lineIds[0] ? { lineId: a.point.lineIds[0] } : undefined,
                        );
                        useUi.setState({ point: a.point.id });
                      }}
                      className={`min-w-0 flex-1 rounded-ctl text-left font-serif text-md hover:underline ${a.point.done ? "text-pencil line-through" : ""}`}
                    >
                      {a.point.owner && <span className="font-semibold">{a.point.owner}: </span>}
                      {a.point.text}
                    </button>
                  </div>
                ))}
              </section>
            )
          );
        })}
        {!groups.length && (
          <p className="p-3 text-pencil">
            Nothing to do. Action items from your meetings are collected here. To add one, right-click a
            transcript line and choose “Add to summary as”.
          </p>
        )}
      </div>
      {data.some((a) => a.point.done) && (
        <div className="border-edge border-t px-2 py-1.5">
          <Button tone="quiet" onClick={() => setDoneToo(!doneToo)}>
            {doneToo ? "Hide finished" : "Show finished"}
          </Button>
        </div>
      )}
    </>
  );
}

export function MeetingList() {
  const width = useView((v) => v.list);
  const shelf = useView((v) => v.shelf);
  const query = useUi((s) => s.query);
  const late = useDeferredValue(query.trim());
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSettled(late), 120);
    return () => clearTimeout(t);
  }, [late]);
  const { data, error, refetch, isPending } = useMeetings();
  const search = useQuery({
    queryKey: ["search", settled],
    queryFn: () => ipc.search(settled),
    enabled: !!settled,
    placeholderData: (p) => p,
  });
  const { data: names } = useShelf();
  const title =
    shelf.kind === "all"
      ? "All meetings"
      : shelf.kind === "actions"
        ? "Action items"
        : shelf.kind === "trash"
          ? "Trash"
          : shelf.kind === "folder"
            ? (names?.folders.find((f) => f.id === shelf.id)?.name ?? "Folder")
            : shelf.name;
  const hits = search.data?.reduce((n, g) => n + g.hits.length, 0) ?? 0;
  return (
    <section aria-label={title} style={{ width }} className="flex shrink-0 flex-col bg-sheet">
      <div className="grid gap-1.5 border-edge border-b px-3 pt-1 pb-2">
        <div className="flex h-7 items-center justify-between">
          <h2 className="truncate font-medium">{query ? "Search" : title}</h2>
          <span aria-live="polite" className="text-pencil text-sm">
            {settled && search.data ? plural(hits, "match", "matches") : ""}
          </span>
        </div>
        <div className="relative">
          <I.Search size={14} className="absolute top-[7px] left-2 text-pencil" />
          <input
            id="search"
            className="field !pl-7"
            placeholder="Search what was said"
            aria-label="Search all meetings"
            value={query}
            onChange={(e) => useUi.setState({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                useUi.setState({ query: "" });
                e.currentTarget.blur();
              }
            }}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => useUi.setState({ query: "" })}
              className="absolute top-0.5 right-0.5 inline-flex size-6 items-center justify-center rounded-ctl hover:bg-hover"
            >
              <I.Close size={14} />
            </button>
          )}
        </div>
      </div>
      {query.trim() ? (
        search.error ? (
          <div className="p-3">
            <ErrorNote error={search.error} onRetry={() => void search.refetch()} />
          </div>
        ) : search.data?.length ? (
          <Results groups={search.data} />
        ) : (
          settled &&
          !search.isFetching && (
            <p className="p-3 text-pencil">
              Nobody said “{settled}” in your transcripts, notes or summaries. Try fewer or shorter words.
            </p>
          )
        )
      ) : shelf.kind === "actions" ? (
        <Actions />
      ) : error ? (
        <div className="p-3">
          <ErrorNote error={error} onRetry={() => void refetch()} />
        </div>
      ) : isPending ? (
        <p className="p-3 text-pencil">Opening your meetings…</p>
      ) : data.length ? (
        <>
          {(shelf.kind === "folder" || shelf.kind === "person") && <AccountRow of={shelf} />}
          <List rows={data} trashView={shelf.kind === "trash"} />
          {shelf.kind === "trash" && (
            <p className="border-edge border-t px-3 py-2 text-pencil text-sm">
              Meetings stay here for 30 days, then they are erased.
            </p>
          )}
        </>
      ) : (
        <div className="grid gap-2 p-3">
          <p className="text-pencil">
            {shelf.kind === "trash"
              ? "The trash is empty."
              : shelf.kind === "all"
                ? "No meetings yet. They will be listed here, newest first."
                : `Nothing filed under “${title}” yet.`}
          </p>
          {shelf.kind !== "trash" && shelf.kind !== "all" && (
            <div className="flex gap-2">
              <Button onClick={newRecording}>New recording</Button>
              <Button onClick={importMedia}>Import a file</Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
