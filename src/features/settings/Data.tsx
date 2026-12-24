// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Checkbox, Dialog, ErrorNote, say } from "@/components/ui/core";
import { attempt, checkUpdates, openSample } from "@/lib/actions";
import { bytes } from "@/lib/format";
import { ipc } from "@/lib/ipc";
import { useInfo } from "@/lib/queries";
import { useLive, useUi } from "@/lib/ui";
import { Intro, Row } from "./SettingsPage";

export function Data() {
  const { data, error, refetch } = useInfo();
  const adding = useUi((s) => s.addingSample);
  const recording = useLive((s) => !!s.recording);
  const jobs = useLive((s) => s.jobs.length > 0);
  const [audio, setAudio] = useState(true);
  const [busy, setBusy] = useState<"export" | "move" | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  return (
    <>
      <Intro>
        Everything is in one folder on this computer: a database, the audio files and your speech models.
        Minutelark has no account and sends no usage data.
      </Intro>
      <Row
        label="Data folder"
        hint={
          <span className="readable">
            <span className="break-all">{data?.dataDir}</span>
            {data && `. ${bytes(data.dataBytes)} used`}
            {data?.freeBytes && `, ${bytes(data.freeBytes)} free on this disk.`}
          </span>
        }
      >
        <div className="flex gap-2">
          <Button onClick={() => attempt(() => ipc.open("dataFolder"))}>Open</Button>
          <Button
            disabled={recording || jobs || busy !== null}
            onClick={() =>
              attempt(async () => {
                setBusy("move");
                try {
                  setMoved(await ipc.moveLibrary());
                } finally {
                  setBusy(null);
                }
              })
            }
          >
            {busy === "move" ? "Copying…" : "Move…"}
          </Button>
        </div>
      </Row>
      <Row
        label="Export everything"
        hint="A zip with each meeting as Markdown and captions, plus one JSON file of all your data."
      >
        <div className="flex items-center gap-4">
          <Checkbox checked={audio} onChange={setAudio}>
            With audio
          </Checkbox>
          <Button
            disabled={busy !== null || recording}
            onClick={() =>
              attempt(async () => {
                setBusy("export");
                try {
                  const path = await ipc.exportAll(audio);
                  if (path) say(`Exported to ${path}`);
                } finally {
                  setBusy(null);
                }
              })
            }
          >
            {busy === "export" ? "Exporting…" : "Export all…"}
          </Button>
        </div>
      </Row>
      <Row label="Sample calls" hint="Two short calls with one client, marked as samples.">
        <Button disabled={adding} onClick={openSample}>
          {adding ? "Adding…" : "Add sample"}
        </Button>
      </Row>
      <Dialog
        open={!!moved}
        onClose={() => {}}
        title="Your data was copied"
        description={`Restart to use ${moved}. The old copy is still in ${data?.dataDir}. Delete it once you have checked your meetings.`}
        footer={
          <Button big tone="primary" onClick={() => attempt(ipc.restart)}>
            Restart Minutelark
          </Button>
        }
      />
    </>
  );
}

const PARTS = [
  ["whisper.cpp and OpenAI Whisper models", "MIT"],
  ["sherpa-onnx, which tells voices apart", "Apache 2.0"],
  ["ONNX Runtime", "MIT"],
  ["pyannote segmentation 3.0 model", "MIT"],
  ["WeSpeaker CAM++ voice model, unchanged", "CC BY 4.0"],
  ["Tauri", "MIT or Apache 2.0"],
  ["Symphonia", "MPL 2.0"],
  ["opus-decoder", "MIT or Apache 2.0"],
  ["SQLite", "Public domain"],
  ["React, Base UI, TanStack, Zustand, Motion", "MIT"],
  ["Literata and Karla fonts", "SIL Open Font License"],
];

export function About() {
  const { data } = useInfo();
  return (
    <>
      <p className="font-serif text-lg">Minutelark {data?.version}</p>
      <p className="mb-4 max-w-[60ch] text-pencil">
        A private meeting recorder. Audio, transcripts and notes stay on this computer.
      </p>
      <Row
        label="Updates"
        hint={
          data?.updatesEnabled
            ? "Signed updates, installed when you ask."
            : "This build does not update itself."
        }
      >
        {data?.updatesEnabled && <Button onClick={checkUpdates}>Check for updates</Button>}
      </Row>
      <Row label="Keyboard shortcuts">
        <Button onClick={() => useUi.setState({ dialog: "shortcuts" })}>Show</Button>
      </Row>
      <h3 className="mt-6 mb-1 font-semibold text-md">When Minutelark uses the internet</h3>
      <ul className="grid max-w-[64ch] gap-1 text-pencil">
        <li>huggingface.co, when you download a speech model.</li>
        <li>The AI provider you choose, when you list its models or press Summarise.</li>
        <li>Nothing else.{data?.updatesEnabled && " Except the update server, when you check."}</li>
      </ul>
      <h3 className="mt-6 mb-1 font-semibold text-md">Built with</h3>
      {PARTS.map(([name, licence]) => (
        <div key={name} className="flex justify-between border-edge border-b py-1">
          <span>{name}</span>
          <span className="text-pencil">{licence}</span>
        </div>
      ))}
      <Button className="mt-3" onClick={() => attempt(() => ipc.open("notices"))}>
        Open all licences
      </Button>
      <p className="mt-6 text-pencil">
        Made by Waseem Anjum,{" "}
        <button
          type="button"
          className="text-blue underline"
          onClick={() => attempt(() => ipc.open("author"))}
        >
          fabwaseem.com
        </button>
        . Copyright © 2026 Waseem Anjum. Minutelark is free software under the GNU Affero General Public
        License, version 3. It comes without any warranty. The{" "}
        <button
          type="button"
          className="text-blue underline"
          onClick={() => attempt(() => ipc.open("source"))}
        >
          source code
        </button>{" "}
        is on GitHub.
      </p>
    </>
  );
}
