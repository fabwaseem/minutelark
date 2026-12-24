// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { IconButton, Keys } from "@/components/ui/core";
import { Panes, Search } from "@/components/ui/icons";
import { newRecording } from "@/lib/actions";
import { clock } from "@/lib/format";
import { ipc } from "@/lib/ipc";
import { isMac, os } from "@/lib/platform";
import { elapsed, openMeeting, toggleLibrary, useLive, useNarrow, useUi, useView } from "@/lib/ui";

const win = getCurrentWindow();

export function useElapsed(): number {
  const on = useLive((s) => !!s.recording && !s.recording.paused);
  const [ms, set] = useState(() => elapsed());
  useEffect(() => {
    set(elapsed());
    if (!on) return;
    const t = setInterval(() => set(elapsed()), 250);
    return () => clearInterval(t);
  }, [on]);
  return ms;
}

function RecordingPill() {
  const r = useLive((s) => s.recording);
  const ms = useElapsed();
  if (!r) return null;
  return (
    <button
      type="button"
      onClick={() => openMeeting(r.meetingId)}
      className="flex h-6 items-center gap-2 rounded-ctl border border-margin bg-paper px-2 hover:bg-sheet"
    >
      <span className={`size-2.5 rounded-full ${r.paused ? "border-2 border-margin" : "bg-margin"}`} />
      <span className="sr-only">{r.paused ? "Paused" : "Recording"}. Go to the meeting</span>
      <span aria-hidden="true" className="font-medium text-margin-ink">
        {r.paused ? "Paused" : "Recording"}
      </span>
      <span aria-hidden="true">{clock(ms)}</span>
    </button>
  );
}

const CONTROL = "inline-flex h-9 w-[46px] items-center justify-center hover:bg-press";

export function TitleBar() {
  const [max, setMax] = useState(false);
  const [hover, setHover] = useState(false);
  const narrow = useNarrow();
  const drawer = useUi((s) => s.drawer);
  const wide = useView((v) => v.showLibrary);
  const library = narrow ? drawer : wide;
  const recording = useLive((s) => !!s.recording);
  const maxRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    // The native overlay that shows Windows snap layouts must track our button.
    const place = () => {
      win
        .isMaximized()
        .then((m) => live && setMax(m))
        .catch(() => {});
      const r = maxRef.current?.getBoundingClientRect();
      if (r && os === "windows")
        ipc.placeMaxButton({ x: r.x, y: r.y, width: r.width, height: r.height }).catch(() => {});
    };
    place();
    window.addEventListener("resize", place);
    const off = listen<boolean>("max-hover", (e) => setHover(e.payload));
    return () => {
      live = false;
      window.removeEventListener("resize", place);
      off.then((f) => f()).catch(() => {});
    };
  }, []);
  return (
    <header
      data-tauri-drag-region
      className={`flex h-9 shrink-0 items-center bg-desk ${isMac ? "pl-[78px]" : "pl-3"}`}
    >
      <svg width="17" height="17" viewBox="0 0 16 16" aria-hidden="true" className="pointer-events-none mr-2">
        <path d="M1.500 3h13v11.500h-13z" fill="var(--paper)" stroke="var(--ink)" />
        <path d="M4.700 3v11.500" stroke="var(--margin)" strokeWidth="1.300" />
        <path d="M4 1v3M8 1v3M12 1v3" stroke="var(--ink)" strokeWidth="1.300" />
      </svg>
      <span className="pointer-events-none font-serif text-md">Minutelark</span>
      <IconButton
        label={library ? "Hide the meeting list" : "Show the meeting list"}
        keys="Ctrl B"
        className="ml-2"
        onClick={toggleLibrary}
      >
        <Panes />
      </IconButton>
      {!library && !recording && (
        <IconButton label="New recording" keys="Ctrl Shift R" onClick={newRecording}>
          <span className="size-2.5 rounded-full bg-margin" />
        </IconButton>
      )}
      <div data-tauri-drag-region className="flex flex-1 items-center justify-center gap-3 self-stretch px-4">
        <button
          type="button"
          onClick={() => useUi.setState({ dialog: "palette" })}
          className="flex h-6 w-[300px] min-w-0 items-center gap-2 rounded-ctl border border-edge bg-sheet px-2 text-pencil hover:border-edge-strong"
        >
          <Search size={14} />
          <span className="flex-1 truncate text-left">Go to a meeting or command</span>
          <Keys of="Ctrl K" />
        </button>
        <RecordingPill />
      </div>
      {!isMac && (
        <>
          <button type="button" className={CONTROL} aria-label="Minimise" onClick={() => win.minimize()}>
            <svg width="10" height="10" aria-hidden="true">
              <path d="M0 5.500h10" stroke="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            ref={maxRef}
            className={`${CONTROL} ${hover ? "bg-press" : ""}`}
            aria-label={max ? "Restore" : "Maximise"}
            onClick={() => win.toggleMaximize()}
          >
            <svg width="10" height="10" fill="none" stroke="currentColor" aria-hidden="true">
              {max ? <path d="M.5 2.500h7v7h-7zM2.500 2.500v-2h7v7h-2" /> : <path d="M.5.5h9v9h-9z" />}
            </svg>
          </button>
          <button
            type="button"
            className={`${CONTROL} hover:!bg-[#c42b1c] hover:text-white`}
            aria-label="Close"
            onClick={() => win.close()}
          >
            <svg width="10" height="10" stroke="currentColor" aria-hidden="true">
              <path d="m0 0 10 10M10 0 0 10" />
            </svg>
          </button>
        </>
      )}
    </header>
  );
}
