// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, ErrorNote, Splitter, Tip } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { attempt, markMoment, stopRecording, togglePause } from "@/lib/actions";
import { clock } from "@/lib/format";
import { ipc, type Line, type Note, newId } from "@/lib/ipc";
import { refreshMeeting, useMeeting, useModels } from "@/lib/queries";
import { elapsed, levels, useLive, useView } from "@/lib/ui";
import { useElapsed } from "../shell/TitleBar";
import { TranscriptSetup } from "../speech/TranscriptSetup";

function Meter({ track, label }: { track: 0 | 1; label: string }) {
  const s = useLive((l) => l.tracks[track]);
  const paused = useLive((l) => !!l.recording?.paused);
  const bar = useRef<HTMLDivElement>(null);
  const on = s?.state !== "off";
  useEffect(() => {
    if (!on) return;
    let shown = 0;
    let f = 0;
    const draw = () => {
      // Speech sits low on a linear scale, so show decibels from -54 to 0.
      const db = Math.max(0, 1 + (20 * Math.log10(Math.max(levels[track] ?? 0, 1e-5))) / 54);
      shown = Math.max(db, shown - 0.02);
      if (bar.current) bar.current.style.transform = `scaleX(${paused ? 0 : shown})`;
      f = requestAnimationFrame(draw);
    };
    f = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(f);
  }, [track, on, paused]);
  if (!on) return null;
  const word = { connecting: "Connecting", live: "", reconnecting: "Reconnecting", off: "" }[
    s?.state ?? "off"
  ];
  return (
    <div className="grid w-36 gap-1" title={s?.message ?? undefined}>
      <span className="flex justify-between">
        <span className={`font-medium ${track ? "text-sepia" : "text-blue"}`}>{label}</span>
        {word && <span className="text-margin-ink">{word}</span>}
      </span>
      <span className="h-1.5 overflow-hidden bg-edge">
        <div ref={bar} className={`h-full origin-left scale-x-0 ${track ? "bg-sepia" : "bg-blue"}`} />
      </span>
    </div>
  );
}

function Notepad({ meetingId }: { meetingId: string }) {
  const { data } = useMeeting(meetingId);
  const [text, setText] = useState("");
  const [began, setBegan] = useState<number | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // One id per note, so repeated saves update it instead of adding copies.
  const id = useRef(newId());
  const pending = useRef({ text, began });
  pending.current = { text, began };

  const save = useCallback(
    async (finish: boolean) => {
      const { text: t, began: at } = pending.current;
      if (!t.trim() || at === null) return;
      const note: Note = { id: id.current, atMs: Math.round(at), text: t.trim() };
      if (finish) {
        id.current = newId();
        setText("");
        setBegan(null);
      }
      try {
        await ipc.saveNote(meetingId, note);
        setFailed(null);
        if (finish) await refreshMeeting(meetingId);
      } catch (e) {
        setFailed(e);
        if (finish) {
          id.current = note.id;
          setText(note.text);
          setBegan(note.atMs);
        }
      }
    },
    [meetingId],
  );
  // Half-typed notes are saved too, so a crash costs at most a second of typing.
  useEffect(() => {
    if (!text.trim()) return;
    const t = setTimeout(() => void save(false), 800);
    return () => clearTimeout(t);
  }, [text, save]);
  useEffect(() => {
    const flush = () => void save(true);
    const focus = () => box.current?.focus();
    focus();
    window.addEventListener("minutelark:flush", flush);
    window.addEventListener("minutelark:note", focus);
    return () => {
      window.removeEventListener("minutelark:flush", flush);
      window.removeEventListener("minutelark:note", focus);
      void save(true);
    };
  }, [save]);
  const notes = useMemo(
    () => (data?.notes ?? []).filter((n) => n.id !== id.current).sort((a, b) => a.atMs - b.atMs),
    [data],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when a note is added.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [notes.length, text]);
  return (
    <div className="ruled min-h-0 flex-1 overflow-y-auto">
      <div className="py-[26px] pr-5 pl-4">
        {notes.map((n) => (
          <div key={n.id} className="arrive flex gap-3">
            <span className="h-[26px] w-11 shrink-0 pt-1 text-right text-pencil text-sm">
              {clock(n.atMs)}
            </span>
            <p className="readable on-rule min-w-0 flex-1 whitespace-pre-wrap break-words italic">{n.text}</p>
          </div>
        ))}
        <div className="flex gap-3">
          <span className="h-[26px] w-11 shrink-0 pt-1 text-right text-pencil text-sm">
            {began !== null ? clock(began) : ""}
          </span>
          <textarea
            ref={box}
            value={text}
            aria-label="Note"
            placeholder="Write a note. Enter saves it at this moment."
            rows={1}
            onChange={(e) => {
              const v = e.target.value;
              if (began === null && v.trim()) setBegan(elapsed());
              if (!v.trim()) setBegan(null);
              setText(v);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void save(true);
              }
            }}
            className="on-rule min-w-0 flex-1 resize-none bg-transparent italic outline-none [field-sizing:content] placeholder:text-pencil"
          />
        </div>
        {failed !== null && (
          <div className="mt-3">
            <ErrorNote error={failed} onRetry={() => void save(true)} />
          </div>
        )}
        <div ref={end} />
      </div>
    </div>
  );
}

function LiveDraft() {
  const drafts = useLive((s) => s.drafts);
  const on = useLive((s) => !!s.recording?.liveDraft);
  const { data: models } = useModels();
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow new lines.
  useEffect(() => {
    if (stick.current) box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [drafts.length]);
  // The page keeps the last part; the whole draft is in the finished meeting.
  const shown = drafts.slice(-200);
  return (
    <div
      ref={box}
      onScroll={(e) => {
        const b = e.currentTarget;
        stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
      }}
      className="ruled min-h-0 flex-1 overflow-y-auto"
    >
      <div role="log" aria-label="Live draft" className="py-[26px] pr-8 pl-5">
        {shown.map((l, i) => (
          <DraftLine key={l.id} line={l} prev={shown[i - 1]} />
        ))}
        {!shown.length && !on && models && !models.accurate ? (
          <>
            <p className="on-rule max-w-[56ch] pb-[26px] text-pencil">
              Recording sound and notes. There is no live text without a speech model.
            </p>
            <TranscriptSetup during="This meeting is transcribed after you stop, when this has finished." />
          </>
        ) : (
          !shown.length && (
            <p className="on-rule max-w-[56ch] text-pencil">
              {on
                ? "Listening. Words appear a few seconds after they are said."
                : "The audio is being recorded. The transcript will be made when you stop."}
            </p>
          )
        )}
      </div>
    </div>
  );
}

function DraftLine({ line, prev }: { line: Line; prev: Line | undefined }) {
  const id = useLive((s) => s.recording?.meetingId ?? null);
  const { data } = useMeeting(id);
  const who = data?.speakers.find((s) => s.id === line.speakerId);
  const first = prev?.speakerId !== line.speakerId;
  return (
    <div className={`arrive flex gap-3 ${first && prev ? "pt-[26px]" : ""}`}>
      <span
        className={`w-16 shrink-0 truncate pt-1 font-semibold ${who?.track === 0 ? "text-blue" : "text-sepia"}`}
      >
        {first && (who?.name ?? "")}
      </span>
      <p className="readable on-rule min-w-0 max-w-[68ch] flex-1">{line.text}</p>
    </div>
  );
}

export function RecordingPage() {
  const r = useLive((s) => s.recording);
  const tracks = useLive((s) => s.tracks);
  const ms = useElapsed();
  const width = useView((v) => v.notepad);
  const { data } = useMeeting(r?.meetingId ?? null);
  const [stopping, setStopping] = useState(false);
  if (!r) return null;
  const bad = tracks.find((t) => t.state === "reconnecting" && t.message);
  return (
    <main aria-label={`Recording ${r.title}`} className="flex min-w-0 flex-1 flex-col bg-paper">
      <header className="shrink-0 border-edge border-b bg-paper px-4 pt-3 pb-3">
        <input
          key={data?.meeting.title}
          defaultValue={data?.meeting.title ?? r.title}
          aria-label="Meeting title"
          maxLength={300}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          onBlur={(e) => {
            const title = e.target.value.trim();
            if (title && title !== data?.meeting.title)
              attempt(async () => {
                await ipc.patchMeeting(r.meetingId, { title });
                await refreshMeeting(r.meetingId);
              });
          }}
          className="-ml-1 w-full truncate rounded-ctl bg-transparent px-1 font-serif text-xl leading-8 hover:bg-hover focus:bg-blue-wash"
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-3">
          <div
            className="flex items-center gap-2.5"
            role="status"
            aria-label={r.paused ? "Paused" : "Recording"}
          >
            <span className={`size-3.5 rounded-full ${r.paused ? "border-2 border-margin" : "bg-margin"}`} />
            <span className="w-20 text-xl leading-7">{clock(ms)}</span>
          </div>
          <Meter track={0} label="You" />
          <Meter track={1} label="Others" />
          <div className="ml-auto flex gap-2">
            <Tip label="Marks this moment in your notes" keys="Ctrl D">
              <Button big disabled={r.paused} onClick={markMoment}>
                <I.Flag size={15} /> Mark
              </Button>
            </Tip>
            <Button big onClick={togglePause}>
              {r.paused ? <I.Mic size={15} /> : <I.Pause size={15} />} {r.paused ? "Resume" : "Pause"}
            </Button>
            <Button
              big
              tone="record"
              disabled={stopping}
              onClick={() => {
                setStopping(true);
                stopRecording();
                setTimeout(() => setStopping(false), 8000);
              }}
            >
              <I.Stop size={14} /> {stopping ? "Saving…" : "Stop and transcribe"}
            </Button>
          </div>
        </div>
      </header>
      <p role="note" className="flex shrink-0 items-center gap-2 border-edge border-b bg-sheet px-4 py-1.5">
        <I.Info size={15} />
        {r.paused
          ? "Paused. Nothing is being recorded until you resume."
          : "This meeting is being recorded. If someone joins late, tell them too."}
      </p>
      {bad && (
        <p
          role="alert"
          className="flex shrink-0 items-center gap-2 border-edge border-b px-4 py-1.5 text-margin-ink"
        >
          <I.Warn size={15} /> {bad.message} The rest of the recording continues.
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <section aria-label="Notepad" style={{ width }} className="flex min-w-0 flex-col">
          <Notepad meetingId={r.meetingId} />
        </section>
        <div aria-hidden="true" className={`w-[5px] shrink-0 ${r.paused ? "bg-edge" : "bg-margin"}`} />
        <Splitter
          label="Notepad width"
          side="left"
          value={width}
          min={240}
          max={720}
          className="!w-0"
          onChange={(notepad) => useView.setState({ notepad })}
        />
        <section aria-label="Draft" className="flex min-w-[240px] flex-1 flex-col">
          <LiveDraft />
        </section>
      </div>
    </main>
  );
}
