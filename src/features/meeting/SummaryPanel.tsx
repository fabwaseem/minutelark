// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, complain, ErrorNote, IconButton, Select, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { ContextMenu, Menu } from "@/components/ui/menu";
import { attempt } from "@/lib/actions";
import { clock } from "@/lib/format";
import { type Reversal, record } from "@/lib/history";
import { type AppError, type FullMeeting, ipc, type Point, type PointKind, toError } from "@/lib/ipc";
import { daysTo, dueText } from "@/lib/letters";
import { keysFor } from "@/lib/platform";
import { playFrom } from "@/lib/player";
import { refreshMeeting, useSettings, useShelf, useTemplates } from "@/lib/queries";
import { openAccount, openMeeting, openSettings, useUi, useView } from "@/lib/ui";
import { pointFrom, SECTION, savePoint } from "./editing";
import { PageInput } from "./Transcript";

function PointRow({ p, data, canPlay }: { p: Point; data: FullMeeting; canPlay: boolean }) {
  const [editing, setEditing] = useState(false);
  const id = data.meeting.id;
  const wanted = useUi((s) => s.point === p.id);
  const [flash, setFlash] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wanted) return;
    useUi.setState({ point: null });
    row.current?.scrollIntoView({ block: "center" });
    setFlash(true);
  }, [wanted]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 1600);
    return () => clearTimeout(t);
  }, [flash]);
  const lines = p.lineIds.flatMap((l) => data.lines.find((x) => x.id === l) ?? []);
  const save = (label: string, next: Point | null) => attempt(() => savePoint(id, label, next, p));
  return (
    <ContextMenu
      entries={() => [
        { label: "Edit", icon: I.Pen, run: () => setEditing(true) },
        {
          label: "Mark as",
          items: (["point", "decision", "action"] as PointKind[]).map((kind) => ({
            label: { point: "Key point", decision: "Decision", action: "Action item" }[kind],
            checked: p.kind === kind,
            run: () => save("change kind", { ...p, kind, section: SECTION[kind] }),
          })),
        },
        "line",
        { label: "Delete", icon: I.Trash, danger: true, run: () => save("delete from summary", null) },
      ]}
    >
      <div
        ref={row}
        className={`-mx-1.5 flex gap-2 rounded-ctl px-1.5 py-[3px] ${flash ? "bg-blue-wash" : ""}`}
        data-point={p.id}
      >
        {p.kind === "action" ? (
          <input
            type="checkbox"
            aria-label={`Done: ${p.text}`}
            checked={p.done}
            onChange={() => save(p.done ? "mark not done" : "mark done", { ...p, done: !p.done })}
            className="mt-[3px] size-4 shrink-0 accent-[var(--blue)]"
          />
        ) : (
          <span aria-hidden="true" className="mt-[10px] ml-1 h-px w-2 shrink-0 bg-edge-strong" />
        )}
        <div className="min-w-0 flex-1">
          {editing ? (
            <PageInput
              label="Edit summary point"
              value={p.text}
              className="font-serif text-md leading-[26px]"
              onCancel={() => setEditing(false)}
              onSave={(text) => {
                setEditing(false);
                save("edit summary", { ...p, text });
              }}
            />
          ) : (
            <p
              onDoubleClick={() => setEditing(true)}
              className={`readable font-serif text-md leading-[22px] ${p.done ? "text-pencil line-through" : ""}`}
            >
              {p.owner && <span className="font-semibold">{p.owner}: </span>}
              {p.text}
            </p>
          )}
          <div className="mt-0.5 flex flex-wrap gap-1">
            {p.due && !p.done && (
              <span
                className={`mr-1 text-sm ${daysTo(p.due) < 0 ? "font-medium text-margin-ink" : "text-ink"}`}
              >
                {dueText(p.due)}
              </span>
            )}
            {lines.map((l) => (
              <button
                key={l.id}
                type="button"
                title={l.text}
                aria-label={`Go to ${clock(l.startMs)} in the transcript`}
                onClick={() => {
                  openMeeting(id, { lineId: l.id });
                  if (canPlay) playFrom(l.startMs);
                }}
                className="rounded-[2px] px-1 text-blue text-sm hover:bg-blue-wash hover:underline"
              >
                {clock(l.startMs)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </ContextMenu>
  );
}

const restoring =
  (id: string, points: Point[], current: Point[]): Reversal =>
  async () => {
    await ipc.restorePoints(id, points);
    await refreshMeeting(id);
    return restoring(id, current, points);
  };

export function SummaryPanel({ data }: { data: FullMeeting }) {
  const id = data.meeting.id;
  const width = useView((v) => v.summary);
  const { data: settings } = useSettings();
  const { data: templates } = useTemplates();
  const [template, setTemplate] = useState(data.meeting.templateId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const chosen =
    templates?.find((t) => t.id === template) ?? templates?.find((t) => t.id === settings?.templateId);
  const ai = settings?.ai?.model ? settings.ai : null;
  const sections = useMemo(() => {
    const m = new Map<string, Point[]>();
    for (const p of data.points) m.set(p.section, [...(m.get(p.section) ?? []), p]);
    return [...m];
  }, [data.points]);
  useEffect(() => () => void ipc.cancelSummary().catch(() => {}), []);

  const run = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const r = await ipc.summarise(id, chosen.id);
      const next = await ipc.meeting(id);
      record("summarise", restoring(id, r.previous, next.points));
      await refreshMeeting(id);
      if (r.previous.length) say(`Replaced the summary. ${keysFor("Ctrl Z")} brings the old one back.`);
    } catch (e) {
      const x = toError(e);
      if (x.code !== "cancelled") setError(x);
    } finally {
      setBusy(false);
    }
  };
  const find = () =>
    attempt(async () => {
      const r = await ipc.findPromises(id);
      const next = await ipc.meeting(id);
      const added = next.points.length - r.previous.length;
      if (!added)
        return say(
          data.points.length
            ? "Nothing more was found."
            : "No clear promises or decisions were found. You can add them by hand.",
        );
      record("find promises", restoring(id, r.previous, next.points));
      await refreshMeeting(id);
      say(`Added ${added} from the transcript.`);
    });
  const { data: shelf } = useShelf();
  const folder = shelf?.folders.find((f) => f.id === data.meeting.folderId);
  const person = data.people[0];
  const client = folder
    ? { name: folder.name, of: { kind: "folder" as const, id: folder.id } }
    : person
      ? { name: person, of: { kind: "person" as const, name: person } }
      : null;
  const english = !settings || ["en", "auto"].includes(settings.language);
  const copy = () =>
    attempt(async () => {
      const part = ([name, points]: [string, Point[]]) =>
        [
          name,
          ...points.map((p) => `- ${p.owner ? `${p.owner}: ` : ""}${p.text}${p.done ? " (done)" : ""}`),
        ].join("\n");
      await navigator.clipboard.writeText([data.meeting.title, ...sections.map(part)].join("\n\n"));
      say("Summary copied.");
    });
  const [adding, setAdding] = useState<PointKind | null>(null);
  const where =
    ai?.provider === "ollama"
      ? !ai.baseUrl || /\/\/(localhost|127\.|\[::1\])/.test(ai.baseUrl)
        ? "Runs on this computer."
        : `Sends this transcript to Ollama at ${ai.baseUrl}.`
      : ai
        ? `Sends this transcript to ${{ anthropic: "Anthropic", openai: "OpenAI", compatible: "your AI server", ollama: "" }[ai.provider]}.`
        : "";

  return (
    <aside aria-label="Summary" style={{ width }} className="flex shrink-0 flex-col bg-sheet">
      <div className="flex h-10 shrink-0 items-center justify-between pr-2 pl-4">
        <h2 className="font-medium">Summary</h2>
        <span className="flex items-center">
          {sections.length > 0 && (
            <IconButton label="Copy the summary" onClick={copy}>
              <I.Copy size={15} />
            </IconButton>
          )}
          <Menu
            trigger={
              <Button tone="quiet" aria-label="Add to summary">
                <I.Plus size={15} /> Add
              </Button>
            }
            entries={[
              { label: "Key point", run: () => setAdding("point") },
              { label: "Decision", run: () => setAdding("decision") },
              { label: "Action item", run: () => setAdding("action") },
              ...(english && data.lines.length
                ? (["line", { label: "Find promises and decisions", run: find }] as const)
                : []),
            ]}
          />
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {error && (
          <div className="mb-3">
            <ErrorNote error={error} onRetry={() => void run()}>
              {["ai_off", "ai_key", "ai_offline"].includes(error.code) && (
                <Button onClick={() => openSettings("ai")}>AI settings</Button>
              )}
            </ErrorNote>
          </div>
        )}
        {adding && (
          <PageInput
            label={`New ${adding === "action" ? "action item" : adding}`}
            placeholder={adding === "action" ? "What needs doing, and by whom" : "What was said"}
            value=""
            className="mb-2 font-serif text-md leading-[26px] placeholder:text-pencil"
            onCancel={() => setAdding(null)}
            onSave={(text) => {
              const kind = adding;
              setAdding(null);
              attempt(() => savePoint(id, "add to summary", { ...pointFrom(kind), text }, null));
            }}
          />
        )}
        {sections.map(([name, points]) => (
          <section key={name} className="mb-4">
            <h3 className="mb-1 border-edge border-b pb-1 font-semibold">{name}</h3>
            {points.map((p) => (
              <PointRow key={p.id} p={p} data={data} canPlay={data.meeting.audio === "present"} />
            ))}
          </section>
        ))}
        {!sections.length && !adding && !busy && (
          <div className="grid justify-items-start gap-3">
            <p className="text-pencil">
              {!data.lines.length
                ? "Promises, decisions and open questions are listed here once there is a transcript."
                : english
                  ? "Nothing here yet. Minutelark can list who promised what, what was decided and which questions stayed open. It reads the transcript on this computer, without AI."
                  : "Nothing here yet. Right-click a transcript line and choose “Add to summary as”. Finding promises by itself works in English only."}
            </p>
            {english && data.lines.length > 0 && (
              <Button big tone={ai ? "plain" : "primary"} onClick={find}>
                Find promises and decisions
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="grid shrink-0 gap-2 border-edge border-t px-4 py-3 empty:hidden">
        {data.points.length > 0 && (
          <Button onClick={() => useUi.setState({ dialog: "followUp" })}>
            <I.Pen size={14} /> Write follow-up email
          </Button>
        )}
        {client && (
          <Button className="min-w-0" onClick={() => openAccount(client.of)}>
            <span className="truncate">Where things stand with {client.name}</span>
          </Button>
        )}
        {ai ? (
          <>
            <div className="flex gap-2">
              <Select
                label="Summary template"
                className="min-w-0 flex-1"
                value={chosen?.id ?? ""}
                onChange={setTemplate}
                disabled={busy}
                options={(templates ?? []).map((t) => ({ value: t.id, label: t.name }))}
              />
              {busy ? (
                <Button onClick={() => void ipc.cancelSummary().catch(complain)}>Stop</Button>
              ) : (
                <Button tone="primary" disabled={!data.lines.length || !chosen} onClick={run}>
                  Summarise
                </Button>
              )}
            </div>
            <p aria-live="polite" className="text-pencil text-sm">
              {busy ? `Reading the transcript with ${ai.model}…` : where}
            </p>
          </>
        ) : (
          sections.length > 0 && (
            <p className="text-pencil text-sm">
              For a fuller summary, use a local model or your own key.{" "}
              <button type="button" className="text-blue underline" onClick={() => openSettings("ai")}>
                Set up AI
              </button>
            </p>
          )
        )}
      </div>
    </aside>
  );
}
