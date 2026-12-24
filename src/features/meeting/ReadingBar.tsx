// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type ReactNode, type Ref, useEffect, useMemo, useRef, useState } from "react";
import { Tip } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { Menu } from "@/components/ui/menu";
import { clock, parseClock } from "@/lib/format";
import type { FullMeeting } from "@/lib/ipc";
import { type Only, talkShare } from "@/lib/transcript";
import { openMeeting } from "@/lib/ui";

const CHIP =
  "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-ctl px-1.5 text-pencil hover:bg-hover hover:text-ink active:bg-press aria-pressed:bg-blue-wash aria-pressed:text-ink data-[popup-open]:bg-press";

function Chip({
  on,
  label,
  name,
  onClick,
  children,
}: {
  on: boolean;
  label: string;
  /** Spoken name, for when only an icon fits. */
  name?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tip label={label}>
      <button type="button" aria-label={name} aria-pressed={on} onClick={onClick} className={CHIP}>
        {children}
      </button>
    </Tip>
  );
}

function GoTo({ id, ms }: { id: string; ms: number }) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <form
      className="ml-auto shrink-0"
      onSubmit={(e) => {
        e.preventDefault();
        const at = parseClock(text);
        if (at === null || at > ms) return setBad(true);
        setText("");
        openMeeting(id, { atMs: at });
      }}
    >
      <Tip
        label={bad ? `Type a time up to ${clock(ms)}, such as 12:30` : "Go to a time"}
        keys={bad ? undefined : "Ctrl G"}
      >
        <input
          id="goto"
          value={text}
          aria-label="Go to a time"
          aria-invalid={bad}
          placeholder="Go to 0:00"
          onChange={(e) => {
            setText(e.target.value);
            setBad(false);
          }}
          onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
          className="field !h-6 !w-[84px] !border-edge aria-invalid:!border-margin aria-invalid:text-margin-ink"
        />
      </Tip>
    </form>
  );
}

/** Where you are in the meeting, and ways to read less of it. */
export function ReadingBar({
  data,
  margin,
  here,
  only,
  onOnly,
  cited,
  noted,
}: {
  data: FullMeeting;
  margin: string;
  here: Ref<HTMLSpanElement>;
  only: Only;
  onOnly: (o: Only) => void;
  cited: number;
  noted: number;
}) {
  const { speakers, lines, meeting } = data;
  const share = useMemo(() => talkShare(lines), [lines]);
  const talking = speakers.filter((s) => share.has(s.id));
  const isOn = (id: string) => only !== null && typeof only === "object" && only.speaker === id;
  // Names become a menu, then labels become icons, as the page gets narrower.
  const bar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(800);
  useEffect(() => {
    if (!bar.current) return;
    const size = new ResizeObserver(([e]) => e && setRoom(e.contentRect.width));
    size.observe(bar.current);
    return () => size.disconnect();
  }, []);
  const names = talking.reduce((n, s) => n + Math.min(128, s.name.length * 7.5) + 48, 0);
  const asChips = talking.length < 6 && names + 300 < room;
  const words = room > 350;
  const pick = (o: Only, on: boolean) => onOnly(on ? null : o);
  return (
    <div className="flex h-8 shrink-0 items-center border-edge border-b bg-paper">
      <div style={{ width: margin }} className="flex shrink-0 justify-end pr-3.5 text-sm">
        <span ref={here} role="status" aria-label="Time at the top of the page" aria-live="off" />
      </div>
      <div ref={bar} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden pr-3 pl-3.5">
        {talking.length < 2 ? null : asChips ? (
          talking.map((s) => (
            <Chip
              key={s.id}
              on={isOn(s.id)}
              label={
                isOn(s.id)
                  ? "Show everyone"
                  : `Show only ${s.name}. They did ${share.get(s.id)}% of the talking`
              }
              onClick={() => pick({ speaker: s.id }, isOn(s.id))}
            >
              <span className={`max-w-32 truncate font-medium ${s.track === 0 ? "text-blue" : "text-sepia"}`}>
                {s.name}
              </span>
              {share.get(s.id)}%
            </Chip>
          ))
        ) : (
          <Menu
            trigger={
              <button type="button" className={CHIP}>
                <I.Person size={14} />
                <span className="max-w-32 truncate">
                  {talking.find((s) => isOn(s.id))?.name ?? "Everyone"}
                </span>
                <I.Down size={12} />
              </button>
            }
            entries={[
              { label: "Everyone", checked: !only, run: () => onOnly(null) },
              ...talking.map((s) => ({
                label: `${s.name}, ${share.get(s.id)}%`,
                checked: isOn(s.id),
                run: () => onOnly({ speaker: s.id }),
              })),
            ]}
          />
        )}
        {talking.length > 1 && (cited > 0 || noted > 0) && (
          <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-edge" />
        )}
        {cited > 0 && (
          <Chip
            on={only === "cited"}
            name={`In summary ${cited}`}
            label={only === "cited" ? "Show every line" : "Show only lines the summary rests on"}
            onClick={() => pick("cited", only === "cited")}
          >
            <I.Points size={14} /> {words && "Summary"} {cited}
          </Chip>
        )}
        {noted > 0 && (
          <Chip
            on={only === "noted"}
            name={`With notes ${noted}`}
            label={only === "noted" ? "Show every line" : "Show only lines with your notes"}
            onClick={() => pick("noted", only === "noted")}
          >
            <I.Note size={14} /> {words && "Notes"} {noted}
          </Chip>
        )}
        <GoTo id={meeting.id} ms={meeting.durationMs} />
      </div>
    </div>
  );
}
