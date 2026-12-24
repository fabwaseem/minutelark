// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type ReactNode, useEffect, useState } from "react";
import { Button, ErrorNote, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { attempt, newRecording } from "@/lib/actions";
import { changes, standing } from "@/lib/changes";
import { clock, day, plural } from "@/lib/format";
import { type Entry, ipc, type With } from "@/lib/ipc";
import { accountText, byDue, daysTo, dueText } from "@/lib/letters";
import { load, pause, playClip, usePlayer } from "@/lib/player";
import { refreshMeeting, useAccount, useShelf } from "@/lib/queries";
import { openMeeting, useLive, useUi } from "@/lib/ui";

const setDone = (e: Entry, done: boolean) =>
  attempt(async () => {
    const set = async (d: boolean) => {
      await ipc.savePoint(e.meetingId, { ...e.point, done: d });
      await refreshMeeting(e.meetingId);
    };
    await set(done);
    if (done)
      say(e.side === "question" ? "Marked answered." : "Marked kept.", {
        label: "Undo",
        run: () => attempt(() => set(false)),
      });
  });

/** One thing somebody said, with the moment they said it. */
function Item({ e, showOwner, tick }: { e: Entry; showOwner?: boolean; tick?: boolean }) {
  const [clip, setClip] = useState(false);
  const playing = usePlayer((s) => s.playing && s.meetingId === e.meetingId) && clip;
  const recording = useLive((s) => !!s.recording);
  const p = e.point;
  const late = !!p.due && !p.done && daysTo(p.due) < 0;
  const said = `${day(e.startedAt)}${e.startMs === null ? "" : `, ${clock(e.startMs)}`}`;
  return (
    <li className="flex gap-2.5 py-[6.5px]" data-entry={p.id}>
      {tick ? (
        <input
          type="checkbox"
          checked={p.done}
          onChange={() => setDone(e, !p.done)}
          aria-label={`${e.side === "question" ? "Answered" : "Kept"}: ${p.text}`}
          className="mt-[5px] size-4 shrink-0 accent-[var(--blue)]"
        />
      ) : (
        <span aria-hidden="true" className="mt-[12px] h-px w-4 shrink-0 bg-edge-strong" />
      )}
      <div className="min-w-0 flex-1">
        <p
          className={`readable font-serif text-[length:var(--reading)] leading-[26px] ${p.done ? "text-pencil line-through" : ""}`}
        >
          {showOwner && p.owner && <span className="font-semibold">{p.owner}: </span>}
          {p.text}
        </p>
        <p className="-ml-1 flex flex-wrap items-center gap-x-2 leading-[26px]">
          {e.audio && e.startMs !== null && e.endMs !== null ? (
            <button
              type="button"
              disabled={recording}
              aria-label={`${playing ? "Stop" : "Hear"} “${p.text}”, said ${said}`}
              title={recording ? "Stop recording to listen" : undefined}
              onClick={() => {
                if (playing) return pause();
                setClip(true);
                playClip(e.meetingId, e.startMs ?? 0, e.endMs ?? 0, () => setClip(false));
              }}
              className="inline-flex h-6 items-center gap-1 rounded-ctl px-1 text-blue enabled:hover:bg-blue-wash disabled:text-pencil"
            >
              {playing ? <I.Pause size={13} /> : <I.Play size={13} />} {said}
            </button>
          ) : (
            <span className="px-1 text-pencil">{said}</span>
          )}
          <button
            type="button"
            onClick={() => {
              openMeeting(e.meetingId, p.lineIds[0] ? { lineId: p.lineIds[0] } : undefined);
              useUi.setState({ point: p.id });
            }}
            className="min-w-0 max-w-full truncate rounded-ctl px-1 text-pencil hover:bg-hover hover:text-ink hover:underline"
          >
            {e.title}
          </button>
          {p.due && !p.done && (
            <span className={late ? "font-medium text-margin-ink" : "text-ink"}>{dueText(p.due)}</span>
          )}
        </p>
      </div>
    </li>
  );
}

function Side({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="flex items-baseline justify-between border-ink border-b-[1.5px] pb-1 font-serif text-lg leading-[26px]">
        {title}
        <span className="font-sans text-base text-pencil">{count ? `${count} open` : "Nothing open"}</span>
      </h2>
      {children}
    </section>
  );
}

function More({ title, items, tick }: { title: string; items: Entry[]; tick?: boolean }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, 6);
  return (
    <section aria-label={title} className="pt-[26px]">
      <h2 className="border-edge border-b pb-1 font-serif text-lg leading-[26px]">{title}</h2>
      <ul>
        {shown.map((e) => (
          <Item key={e.point.id} e={e} tick={tick} />
        ))}
      </ul>
      {items.length > shown.length && (
        <Button tone="quiet" className="-ml-2.5" onClick={() => setAll(true)}>
          Show {items.length - shown.length} earlier
        </Button>
      )}
    </section>
  );
}

/** What a later call said differently, with both moments to listen to. */
function Changed({ entries }: { entries: Entry[] }) {
  const found = changes(entries);
  if (!found.length) return null;
  return (
    <section aria-label="Changed between calls" className="pt-[26px]">
      <h2 className="border-edge border-b pb-1 font-serif text-lg leading-[26px]">Changed between calls</h2>
      {found.map(({ now, before }) => (
        <div
          key={`${before.point.id}${now.point.id}`}
          data-change
          className="grid gap-x-12 border-edge border-b @[720px]:grid-cols-2"
        >
          {[before, now].map((e, i) => (
            <div key={e.point.id}>
              <h3 className="pt-[6.5px] text-pencil">{i ? "Later" : "First"}</h3>
              <ul>
                <Item e={e} />
              </ul>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

/** Everything owed between you and one client, over every call. */
export function AccountPage({ of }: { of: With }) {
  const { data, error, refetch } = useAccount(of);
  const { data: shelf } = useShelf();
  const [kept, setKept] = useState(false);
  const recording = useLive((s) => !!s.recording);
  useEffect(() => () => load(null), []);
  const name =
    of.kind === "person" ? of.name : (shelf?.folders.find((f) => f.id === of.id)?.name ?? "Folder");
  if (error)
    return (
      <main className="flex-1 bg-paper p-6">
        <ErrorNote error={error} onRetry={() => void refetch()} />
      </main>
    );
  if (!data) return <main aria-busy="true" className="flex-1 bg-paper" />;
  const side = (s: Entry["side"]) => data.entries.filter((e) => e.side === s);
  const list = (s: Entry["side"]) =>
    side(s)
      .filter((e) => kept || !e.point.done)
      .sort((a, b) => Number(a.point.done) - Number(b.point.done) || byDue(a, b));
  const open = (s: Entry["side"]) => side(s).filter((e) => !e.point.done).length;
  const done = data.entries.filter((e) => e.point.done).length;
  const mine = list("mine");
  const theirs = list("theirs");
  return (
    <main aria-label={`Account with ${name}`} className="@container min-w-0 flex-1 overflow-y-auto bg-paper">
      <div className="mx-auto max-w-[1080px] px-8 pt-6 pb-16">
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-[26px]">
          <div className="min-w-0">
            <h1 className="truncate font-serif text-[26px] leading-9">{name}</h1>
            <p className="text-pencil">
              {data.meetings === 0
                ? "No meetings yet."
                : `${plural(data.meetings, "meeting")}, ${data.meetings > 1 && data.firstAt ? `from ${day(data.firstAt)} to ` : "on "}${day(data.lastAt ?? 0)}. Every line below was said in one of them.`}
            </p>
          </div>
          <div className="flex gap-2">
            {data.entries.length > 0 && (
              <Button
                big
                onClick={() =>
                  attempt(async () => {
                    await navigator.clipboard.writeText(accountText(name, data));
                    say("Copied what is open and decided.");
                  })
                }
              >
                <I.Copy size={15} /> Copy
              </Button>
            )}
            {!recording && (
              <Button big tone="record" onClick={newRecording}>
                <span className="size-2.5 rounded-full bg-margin" /> New recording
              </Button>
            )}
          </div>
        </header>
        {data.meetings > 0 && (
          <div className="grid gap-x-12 gap-y-[26px] @[720px]:grid-cols-2">
            <Side title="You owe" count={open("mine")}>
              <ul>
                {mine.map((e) => (
                  <Item key={e.point.id} e={e} tick />
                ))}
              </ul>
              {!mine.length && <p className="py-[6.5px] text-pencil leading-[26px]">You owe nothing here.</p>}
            </Side>
            <Side title="They owe" count={open("theirs")}>
              <ul>
                {theirs.map((e) => (
                  <Item key={e.point.id} e={e} tick showOwner />
                ))}
              </ul>
              {!theirs.length && (
                <p className="py-[6.5px] text-pencil leading-[26px]">They owe you nothing here.</p>
              )}
            </Side>
          </div>
        )}
        <Changed entries={data.entries} />
        <More title="Still open" items={list("question")} tick />
        <More title="Decided" items={standing(data.entries)} />
        <More title="Figures mentioned" items={side("figure")} />
        {done > 0 && (
          <Button tone="quiet" className="-ml-2.5 mt-[13px]" onClick={() => setKept(!kept)}>
            {kept ? "Hide what is kept and answered" : `Show ${done} kept or answered`}
          </Button>
        )}
      </div>
    </main>
  );
}
