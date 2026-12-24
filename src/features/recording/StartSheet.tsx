// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, ErrorNote, Labelled, Select, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import { changes } from "@/lib/changes";
import { plural } from "@/lib/format";
import { type AppError, ipc, toError } from "@/lib/ipc";
import { full, os, osName } from "@/lib/platform";
import {
  saveSettings,
  useAccount,
  useMicrophones,
  useModels,
  useSettings,
  useShelf,
  useTemplates,
} from "@/lib/queries";
import { openAccount, openMeeting, useUi, useView } from "@/lib/ui";
import { TranscriptSetup, useDownload } from "../speech/TranscriptSetup";

const close = () => useUi.setState({ dialog: null });

export function StartSheet() {
  const open = useUi((s) => s.dialog === "record");
  return open ? <Sheet /> : null;
}

function Sheet() {
  const { data: s } = useSettings();
  const { data: shelf } = useShelf();
  const { data: templates } = useTemplates();
  const { data: models } = useModels();
  const skip = useView((v) => v.skipModel);
  const downloading = useDownload();
  const mics = useMicrophones();
  const view = useView((v) => v.shelf);
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState(view.kind === "folder" ? view.id : "");
  const [template, setTemplate] = useState("");
  const { data: account } = useAccount(folder ? { kind: "folder", id: folder } : null);
  const changed = changes(account?.entries ?? []).length;
  const owed = (side: string) => account?.entries.filter((e) => e.side === side && !e.point.done).length ?? 0;
  const [mic, setMic] = useState(true);
  const [system, setSystem] = useState(full);
  const [micId, setMicId] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  useEffect(() => {
    if (!s) return;
    setMic(s.recordMic);
    setSystem(full && s.recordSystem);
    setMicId(s.micId ?? "");
    setTemplate(s.templateId);
  }, [s]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await ipc.start({
        title,
        folderId: folder || null,
        templateId: template || null,
        mic,
        system,
        micId: micId || null,
        consent,
      });
      close();
      // A list of another client would not show the new meeting.
      useView.setState(({ shelf }) =>
        shelf.kind === "folder" && shelf.id === folder ? {} : { shelf: { kind: "all" } },
      );
      openMeeting(r.meetingId);
      attempt(() =>
        saveSettings({
          recordMic: mic,
          ...(full && { recordSystem: system }),
          micId: micId || null,
          onboarded: true,
        }),
      );
    } catch (e) {
      setError(toError(e));
      setBusy(false);
    }
  };
  const gone = micId && mics.data && !mics.data.some((m) => m.id === micId);
  return (
    <Dialog
      open
      onClose={close}
      width={560}
      title="New recording"
      footer={
        <>
          {!consent && <span className="mr-auto text-pencil">First, tick that everyone knows.</span>}
          <Button big onClick={close}>
            Cancel
          </Button>
          <Button big tone="record" disabled={!consent || busy || (!mic && !system)} onClick={start}>
            <span className="size-2.5 rounded-full bg-margin" />
            {busy ? "Starting…" : "Start recording"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {models &&
          !models.accurate &&
          (skip && !downloading ? (
            <p className="text-pencil">
              This recording will have audio and notes, but no text.{" "}
              <button
                type="button"
                className="text-blue underline"
                onClick={() => useView.setState({ skipModel: false })}
              >
                Set up transcripts
              </button>
            </p>
          ) : (
            <div className="grid gap-2">
              {!downloading && (
                <p>
                  <span className="font-medium">Choose a speech model to get a transcript.</span> It runs on
                  this computer. You can start recording while it downloads.
                </p>
              )}
              <TranscriptSetup
                during="You can start now. The recording is transcribed when this finishes."
                onSkip={() => useView.setState({ skipModel: true })}
              />
            </div>
          ))}
        <Labelled label="Title">
          {(id) => (
            <input
              id={id}
              data-focus
              className="field"
              value={title}
              maxLength={300}
              placeholder="Named by date if you leave this empty"
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
        </Labelled>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1">
            <span className="font-medium">Folder</span>
            <Select
              label="Folder"
              value={folder}
              onChange={setFolder}
              options={[
                { value: "", label: "No folder" },
                ...(shelf?.folders ?? []).map((f) => ({ value: f.id, label: f.name })),
              ]}
            />
          </div>
          <div className="grid gap-1">
            <span className="font-medium">Template</span>
            <Select
              label="Template"
              value={template}
              onChange={setTemplate}
              options={(templates ?? []).map((t) => ({ value: t.id, label: t.name }))}
            />
          </div>
        </div>
        {owed("mine") + owed("theirs") > 0 && (
          <p className="-mt-1">
            From earlier calls, you owe {owed("mine")} and they owe {owed("theirs")}
            {changed > 0 && `, and ${plural(changed, "figure or date", "figures or dates")} changed`}.{" "}
            <button
              type="button"
              className="text-blue underline"
              onClick={() => {
                close();
                openAccount({ kind: "folder", id: folder });
              }}
            >
              Read them first
            </button>
          </p>
        )}
        <fieldset className="grid gap-2">
          <legend className="mb-1 font-medium">Record</legend>
          <div className="grid grid-cols-[1fr_236px] items-center gap-3">
            <Checkbox checked={mic} onChange={setMic}>
              <span className="flex items-center gap-1.5">
                <I.Mic size={15} /> You, from your microphone
              </span>
            </Checkbox>
            <Select
              label="Microphone"
              value={gone ? "" : micId}
              disabled={!mic}
              onChange={setMicId}
              options={[
                {
                  value: "",
                  label: `${osName} default${mics.data?.find((m) => m.default) ? ` (${mics.data.find((m) => m.default)?.name})` : ""}`,
                },
                ...(mics.data ?? []).map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          </div>
          {full ? (
            <Checkbox checked={system} onChange={setSystem}>
              <span className="flex items-center gap-1.5">
                <I.Speaker size={15} /> Others, from the sound this computer plays
              </span>
            </Checkbox>
          ) : (
            <p className="text-pencil">
              On {osName}, Minutelark cannot record the other side of a call yet. With loudspeakers your
              microphone hears them too. Or record in your meeting app and import that file.
            </p>
          )}
          {mics.error && <ErrorNote error={mics.error} onRetry={() => void mics.refetch()} />}
          {mics.data?.length === 0 && mic && (
            <p className="text-pencil">
              {osName} reports no microphone. Plug one in
              {os === "linux" ? (
                "."
              ) : (
                <>
                  , or{" "}
                  <button
                    type="button"
                    className="text-blue underline"
                    onClick={() => void ipc.open("micPrivacy")}
                  >
                    check microphone privacy
                  </button>
                  .
                </>
              )}
            </p>
          )}
        </fieldset>
        <div className="border-margin border-l-2 bg-paper py-2.5 pr-3 pl-3.5">
          <p className="font-medium">Tell everyone before you start</p>
          <p className="readable mt-1 font-serif text-md leading-[22px]">“{s?.consentText}”</p>
          <div className="mt-2 flex items-center justify-between gap-3">
            <Checkbox checked={consent} onChange={setConsent}>
              Everyone knows this meeting is being recorded
            </Checkbox>
            <Button
              tone="quiet"
              onClick={() =>
                attempt(async () => {
                  await navigator.clipboard.writeText(s?.consentText ?? "");
                  say("Copied. Paste it into the meeting chat.");
                })
              }
            >
              <I.Copy size={15} /> Copy words
            </Button>
          </div>
        </div>
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
