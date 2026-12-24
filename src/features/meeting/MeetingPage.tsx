// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button, Dialog, ErrorNote, Progress, Splitter, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { attempt, restore } from "@/lib/actions";
import { clock } from "@/lib/format";
import { clearHistory } from "@/lib/history";
import { type FullMeeting, ipc, toError } from "@/lib/ipc";
import { load } from "@/lib/player";
import { refresh, refreshMeeting, useMeeting, useModels } from "@/lib/queries";
import { findMatches } from "@/lib/transcript";
import { openMeeting, openSettings, useLive, useUi, useView } from "@/lib/ui";
import { RecordingPage } from "../recording/RecordingPage";
import { Welcome } from "../shell/Welcome";
import { TranscriptSetup, useDownload } from "../speech/TranscriptSetup";
import { ExportDialog } from "./ExportDialog";
import { FindBar, type Finding } from "./FindBar";
import { FollowUpDialog } from "./FollowUp";
import { Header } from "./Header";
import { Player } from "./Player";
import { SummaryPanel } from "./SummaryPanel";
import { marginWidth, Transcript } from "./Transcript";
import { VoicesDialog } from "./Voices";

function Strip({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex min-h-9 shrink-0 items-center gap-3 border-edge border-b bg-sheet px-4 py-1"
    >
      {children}
    </div>
  );
}

function Status({ data, onTranscribe }: { data: FullMeeting; onTranscribe: () => void }) {
  const m = data.meeting;
  const job = useLive((s) => s.jobs.find((j) => j.meetingId === m.id));
  const { data: models } = useModels();
  const [seen, setSeen] = useState(false);
  if (m.trashedAt)
    return (
      <Strip>
        <span className="flex-1">This meeting is in the trash.</span>
        <Button onClick={() => restore(m.id)}>Put back</Button>
      </Strip>
    );
  if (job) {
    const pct = job.progress === null ? null : Math.round(job.progress * 100);
    return (
      <Strip>
        <span className="flex-1">
          {pct === null
            ? job.kind === "voices"
              ? "Waiting to tell voices apart"
              : `Waiting to ${job.kind}`
            : job.kind === "import"
              ? `Reading the file, ${pct}%`
              : job.kind === "voices"
                ? `The text is ready. Telling voices apart, ${pct}%`
                : `Transcribing accurately, ${pct}%`}
          {data.lines.length > 0 && job.kind === "transcribe" && ". The draft stays until it is done."}
        </span>
        <div className="w-40">
          <Progress value={job.progress} label={job.kind === "voices" ? "Telling voices apart" : job.kind} />
        </div>
        <Button onClick={() => attempt(() => ipc.cancelJob(m.id))}>Stop</Button>
      </Strip>
    );
  }
  if (m.transcript === "draft" && m.audio === "present")
    return (
      <Strip>
        <span className="flex-1">This is the live draft. The accurate pass has not run yet.</span>
        {models?.accurate ? (
          <Button onClick={onTranscribe}>Transcribe accurately</Button>
        ) : (
          <Button onClick={() => openSettings("speech")}>Choose a speech model</Button>
        )}
      </Strip>
    );
  const failed = m.transcript === "failed" && data.lines.length > 0 && (
    <Strip>
      <span className="flex-1">
        The accurate pass did not finish. The text below is from before it, and the audio is safe.
      </span>
      <Button onClick={onTranscribe}>Try again</Button>
    </Strip>
  );
  const recovered = m.recovered && !seen && (
    <Strip>
      <span className="flex-1">
        Minutelark closed unexpectedly during this recording. Everything up to {clock(m.durationMs)} was
        recovered.
      </span>
      <Button tone="quiet" onClick={() => setSeen(true)}>
        Dismiss
      </Button>
    </Strip>
  );
  return (
    <>
      {recovered}
      {failed}
    </>
  );
}

function NoTranscript({ data, onTranscribe }: { data: FullMeeting; onTranscribe: () => void }) {
  const m = data.meeting;
  const { data: models } = useModels();
  const job = useLive((s) => s.jobs.some((j) => j.meetingId === m.id));
  const downloading = useDownload();
  const margin = useView((v) => v.margin);
  let body: ReactNode = null;
  if (job) body = <p>The transcript will appear here.</p>;
  else if (m.transcript === "failed")
    body = (
      <>
        <p>Transcription did not finish. The audio is safe.</p>
        <Button className="mt-1" onClick={onTranscribe}>
          Try again
        </Button>
      </>
    );
  else if (m.audio !== "present") body = <p>There is no audio and no transcript for this meeting.</p>;
  else if (m.transcript === "final") body = <p>No speech was found in this recording.</p>;
  else if (models && !models.accurate)
    body = (
      <>
        <p className="pb-[26px]">
          Your recording is saved.{" "}
          {downloading ? "Its text comes next." : "Download a speech model and it is transcribed for you."}
        </p>
        <TranscriptSetup
          meetingId={m.id}
          during={
            models.waiting.includes(m.id) ? (
              "This meeting is transcribed as soon as this finishes."
            ) : (
              <button
                type="button"
                className="text-blue underline"
                onClick={() =>
                  attempt(async () => {
                    await ipc.transcribeLater(m.id);
                    await refresh("models");
                  })
                }
              >
                Transcribe this meeting when it finishes
              </button>
            )
          }
        />
      </>
    );
  else
    body = (
      <>
        <p>This meeting has not been transcribed.</p>
        <Button className="mt-1" tone="primary" onClick={onTranscribe}>
          Transcribe now
        </Button>
      </>
    );
  return (
    <div className="ruled relative min-h-0 flex-1 overflow-y-auto">
      <div
        aria-hidden="true"
        style={{ left: marginWidth(margin) }}
        className="absolute inset-y-0 w-[1.5px] bg-margin"
      />
      <div className="flex pt-[26px]">
        <ul style={{ width: marginWidth(margin) }} className="shrink-0 px-3">
          {data.notes.map((n) => (
            <li key={n.id} className="font-serif text-md italic leading-[26px]">
              {clock(n.atMs)} {n.text}
            </li>
          ))}
        </ul>
        <div className="on-rule min-w-0 max-w-[680px] flex-1 pr-8 pl-5">{body}</div>
      </div>
    </div>
  );
}

export function MeetingPage() {
  const id = useView((v) => v.meetingId);
  const recording = useLive((s) => s.recording?.meetingId === id);
  const { data, error, refetch } = useMeeting(id);
  // The remembered meeting may have been erased by a retention rule since.
  const gone = !!error && toError(error).code === "not_found";
  useEffect(() => {
    if (gone) openMeeting(null);
  }, [gone]);
  if (!id || gone) return <Welcome />;
  if (recording) return <RecordingPage key={id} />;
  if (error)
    return (
      <main className="flex-1 bg-paper p-6">
        <ErrorNote error={error} onRetry={() => void refetch()} />
      </main>
    );
  if (!data) return <main aria-busy="true" className="ruled flex-1" />;
  return <Open key={id} data={data} />;
}

function Open({ data }: { data: FullMeeting }) {
  const m = data.meeting;
  const { showSummary, margin, summary } = useView();
  const finding = useUi((s) => s.find);
  const job = useLive((s) => s.jobs.some((j) => j.meetingId === m.id));
  const [find, setFind] = useState<Finding>({ find: "", matchCase: false, wholeWord: false });
  const [at, setAt] = useState(0);
  const [ask, setAsk] = useState<"again" | "audio" | null>(null);
  const matches = useMemo(
    () => (finding ? findMatches(data.lines, find.find, find) : []),
    [data.lines, find, finding],
  );
  const shown = matches.length ? Math.min(at, matches.length - 1) : 0;
  useEffect(() => {
    clearHistory();
    return () => {
      clearHistory();
      load(null);
    };
  }, []);
  const canEdit = !job && !m.trashedAt;
  const transcribe = () => attempt(() => ipc.transcribe(m.id));
  const edited = data.lines.some((l) => l.edited);
  return (
    <main aria-label={m.title} className="flex min-w-0 flex-1 flex-col bg-paper">
      <Header
        data={data}
        onRetranscribe={() => (data.lines.length ? setAsk("again") : transcribe())}
        onDeleteAudio={() => setAsk("audio")}
      />
      <Status data={data} onTranscribe={() => (edited ? setAsk("again") : transcribe())} />
      {finding && (
        <FindBar
          meetingId={m.id}
          value={find}
          onChange={(f) => {
            setFind(f);
            setAt(0);
          }}
          count={matches.length}
          at={shown}
          onStep={(d) => matches.length && setAt((shown + d + matches.length) % matches.length)}
          canEdit={canEdit}
        />
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 justify-center bg-desk">
          <div className="relative flex min-w-0 max-w-[1180px] flex-1 flex-col border-edge min-[1900px]:border-x">
            {data.lines.length ? (
              <Transcript data={data} canEdit={canEdit} matches={matches} match={shown} />
            ) : (
              <NoTranscript data={data} onTranscribe={transcribe} />
            )}
            <div style={{ left: marginWidth(margin) }} className="absolute inset-y-0">
              <Splitter
                label="Margin width"
                side="left"
                value={margin}
                min={72}
                max={360}
                className="!bg-transparent h-full"
                onChange={(v) => useView.setState({ margin: v })}
              />
            </div>
          </div>
        </div>
        {showSummary && (
          <>
            <Splitter
              label="Summary width"
              side="right"
              value={summary}
              min={240}
              max={520}
              onChange={(v) => useView.setState({ summary: v })}
            />
            <SummaryPanel data={data} />
          </>
        )}
      </div>
      {m.audio === "present" ? (
        <Player data={data} />
      ) : (
        m.audio === "deleted" && (
          <footer className="flex h-9 shrink-0 items-center gap-2 border-edge border-t bg-sheet px-4 text-pencil">
            <I.Info size={15} /> The audio was deleted. The transcript and notes are kept.
          </footer>
        )
      )}
      <ExportDialog data={data} />
      <FollowUpDialog data={data} />
      <VoicesDialog data={data} />
      <Dialog
        open={ask === "again"}
        onClose={() => setAsk(null)}
        width={420}
        title="Transcribe again?"
        description={
          edited
            ? "The new transcript replaces this one, including the lines you edited. Notes and summary stay."
            : "The new transcript replaces this one. Notes and summary stay."
        }
        footer={
          <>
            <Button big onClick={() => setAsk(null)}>
              Keep this one
            </Button>
            <Button
              big
              tone="primary"
              onClick={() => {
                setAsk(null);
                clearHistory();
                transcribe();
              }}
            >
              Transcribe again
            </Button>
          </>
        }
      />
      <Dialog
        open={ask === "audio"}
        onClose={() => setAsk(null)}
        width={420}
        title="Delete the audio?"
        description="The transcript, notes and summary stay. The recording is erased and cannot be brought back."
        footer={
          <>
            <Button big onClick={() => setAsk(null)}>
              Keep audio
            </Button>
            <Button
              big
              tone="danger"
              onClick={() =>
                attempt(async () => {
                  setAsk(null);
                  load(null);
                  await ipc.deleteAudio(m.id);
                  await refreshMeeting(m.id);
                  say("Audio deleted.");
                })
              }
            >
              Delete audio
            </Button>
          </>
        }
      />
    </main>
  );
}
