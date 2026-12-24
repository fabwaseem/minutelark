// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { Menu } from "@/components/ui/menu";
import { clock } from "@/lib/format";
import { type FullMeeting, ipc } from "@/lib/ipc";
import { load, now, onTime, seek, setSpeed, skip, toggle, usePlayer } from "@/lib/player";
import { lineAt } from "@/lib/transcript";
import { useView } from "@/lib/ui";

const BUCKETS = 1200;
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

interface Mark {
  at: number;
  kind: "note" | "point" | "decision" | "action";
  text: string;
}
const MARK = { note: "bg-margin", point: "bg-pencil", decision: "rotate-45 bg-ink", action: "bg-blue" };
const MARK_NAME = { note: "Your note", point: "Key point", decision: "Decision", action: "Action item" };

function marksOf(data: FullMeeting): Mark[] {
  const start = new Map(data.lines.map((l) => [l.id, l.startMs]));
  return [
    ...data.notes.map((n): Mark => ({ at: n.atMs, kind: "note", text: n.text })),
    ...data.points.flatMap((p): Mark[] => {
      const at = start.get(p.lineIds[0] ?? "");
      return at === undefined ? [] : [{ at, kind: p.kind, text: p.text }];
    }),
  ];
}

/** Says what is under the pointer: a mark if there is one, else the words. */
function Under({
  x,
  ms,
  data,
  marks,
  near,
}: {
  x: number;
  ms: number;
  data: FullMeeting;
  marks: Mark[];
  near: number;
}) {
  const mark = marks.reduce<Mark | null>(
    (best, m) =>
      Math.abs(m.at - ms) <= near && (!best || Math.abs(m.at - ms) < Math.abs(best.at - ms)) ? m : best,
    null,
  );
  const line = data.lines[lineAt(data.lines, ms)];
  const who = data.speakers.find((s) => s.id === line?.speakerId)?.name;
  return (
    <div
      style={{ left: `clamp(150px, ${x}px, calc(100% - 150px))` }}
      className="floating pointer-events-none absolute bottom-[46px] z-30 w-[300px] -translate-x-1/2 px-2.5 py-1.5"
    >
      <span className="text-pencil text-sm">
        {clock(mark?.at ?? ms)} {mark ? MARK_NAME[mark.kind] : who}
      </span>
      {(mark ?? line) && <p className="line-clamp-2 font-serif text-md">{mark?.text ?? line?.text}</p>}
    </div>
  );
}

function Wave({ data: meeting }: { data: FullMeeting }) {
  const { id, durationMs: ms } = meeting.meeting;
  const marks = useMemo(() => marksOf(meeting), [meeting]);
  const [over, setOver] = useState<{ x: number; ms: number; near: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const { data } = useQuery({ queryKey: ["peaks", id], queryFn: () => ipc.peaks(id, BUCKETS) });
  useEffect(() => {
    const c = canvas.current;
    if (!c || !data?.length) return;
    const draw = () => {
      const { width: w, height: h } = c.getBoundingClientRect();
      const dpr = window.devicePixelRatio;
      c.width = w * dpr;
      c.height = h * dpr;
      const g = c.getContext("2d");
      if (!g) return;
      g.scale(dpr, dpr);
      const css = getComputedStyle(document.documentElement);
      const mid = h / 2;
      const bars = Math.floor(w / 3);
      for (const track of [0, 1]) {
        g.fillStyle = css.getPropertyValue(track ? "--sepia" : "--blue");
        for (let i = 0; i < bars; i++) {
          const from = Math.floor((i * BUCKETS) / bars);
          const to = Math.max(from + 1, Math.floor(((i + 1) * BUCKETS) / bars));
          let p = 0;
          for (let b = from; b < to; b++) p = Math.max(p, data[track * BUCKETS + b] ?? 0);
          const tall = Math.max(p ? 1 : 0, (p / 255) ** 0.7 * (mid - 2));
          g.fillRect(i * 3, track ? mid + 1 : mid - 1 - tall, 2, tall);
        }
      }
    };
    draw();
    const size = new ResizeObserver(draw);
    size.observe(c);
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => {
      size.disconnect();
      theme.disconnect();
    };
  }, [data]);
  useEffect(() => {
    const show = (t: number) => {
      if (head.current) head.current.style.left = `${ms ? Math.min(100, (t / ms) * 100) : 0}%`;
      slider.current?.setAttribute("aria-valuenow", String(Math.round(t / 1000)));
      slider.current?.setAttribute("aria-valuetext", `${clock(t)} of ${clock(ms)}`);
    };
    show(now());
    return onTime(show);
  }, [ms]);
  const to = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    seek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * ms);
  };
  return (
    <div
      ref={slider}
      role="slider"
      tabIndex={0}
      aria-label="Position"
      aria-valuemin={0}
      aria-valuemax={Math.round(ms / 1000)}
      aria-valuenow={0}
      className="relative h-10 min-w-0 flex-1"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        to(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons === 1) to(e);
        const r = e.currentTarget.getBoundingClientRect();
        const x = Math.min(r.width, Math.max(0, e.clientX - r.left));
        setOver({ x, ms: (x / r.width) * ms, near: (5 / r.width) * ms });
      }}
      onPointerLeave={() => setOver(null)}
      onKeyDown={(e) => {
        const d = { ArrowLeft: -5000, ArrowRight: 5000, PageDown: -60_000, PageUp: 60_000 }[e.key];
        if (d) skip(d);
        else if (e.key === "Home") seek(0);
        else if (e.key === "End") seek(ms);
        else return;
        e.preventDefault();
      }}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      {marks.map((m, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: marks have no state.
          key={i}
          aria-hidden="true"
          style={{ left: `${ms ? (m.at / ms) * 100 : 0}%` }}
          className={`absolute -top-1 size-[5px] -translate-x-1/2 ${MARK[m.kind]}`}
        />
      ))}
      {over && <Under {...over} data={meeting} marks={marks} />}
      <div ref={head} className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-ink" />
    </div>
  );
}

function Time() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const show = (t: number) => {
      if (ref.current) ref.current.textContent = clock(t);
    };
    show(now());
    return onTime(show);
  }, []);
  return <span ref={ref} className="w-12 text-right" />;
}

export function Player({ data }: { data: FullMeeting }) {
  const { meeting, speakers } = data;
  const { playing, failed, mask, meetingId } = usePlayer();
  const speed = useView((v) => v.speed);
  useEffect(() => load(meeting.id), [meeting.id]);
  useEffect(() => () => load(null), []);
  const name = (track: number, fallback: string) => speakers.find((s) => s.track === track)?.name ?? fallback;
  const both = speakers.some((s) => s.track === 1);
  return (
    <footer className="flex h-14 shrink-0 items-center gap-2 border-edge border-t bg-sheet px-3">
      <IconButton label="Back 5 seconds" keys="Left" onClick={() => skip(-5000)}>
        <I.Back5 />
      </IconButton>
      <IconButton
        label={playing ? "Pause" : "Play"}
        keys="Space"
        onClick={toggle}
        className="!size-8 bg-ink !text-paper enabled:hover:!bg-ink enabled:hover:brightness-125"
      >
        {playing && meetingId === meeting.id ? <I.Pause /> : <I.Play />}
      </IconButton>
      <IconButton label="Forward 5 seconds" keys="Right" onClick={() => skip(5000)}>
        <I.Fwd5 />
      </IconButton>
      <Time />
      {failed ? (
        <p role="alert" className="flex-1 px-2 text-margin-ink">
          This audio could not be played. The file may have been moved or deleted.
        </p>
      ) : (
        <Wave data={data} />
      )}
      <span className="text-pencil">{clock(meeting.durationMs)}</span>
      {both && (
        <Menu
          trigger={
            <button type="button" className="h-7 max-w-32 truncate rounded-ctl px-2 hover:bg-hover">
              {mask === 3 ? "Both sides" : mask === 1 ? name(0, "You") : name(1, "Others")}
            </button>
          }
          entries={[
            { label: "Both sides", checked: mask === 3, run: () => load(meeting.id, 3) },
            { label: `Only ${name(0, "You")}`, checked: mask === 1, run: () => load(meeting.id, 1) },
            { label: `Only ${name(1, "Others")}`, checked: mask === 2, run: () => load(meeting.id, 2) },
          ]}
        />
      )}
      <Menu
        trigger={
          <button
            type="button"
            aria-label={`Speed ${speed}×`}
            className="h-7 rounded-ctl px-2 hover:bg-hover"
          >
            {speed}×
          </button>
        }
        entries={SPEEDS.map((s) => ({ label: `${s}×`, checked: s === speed, run: () => setSpeed(s) }))}
      />
    </footer>
  );
}
