// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Checkbox, Dialog, ErrorNote, say } from "@/components/ui/core";
import { type ExportFormat, type FullMeeting, ipc } from "@/lib/ipc";
import { full } from "@/lib/platform";
import { useUi } from "@/lib/ui";

const FORMATS: { id: ExportFormat; name: string; about: string }[] = [
  { id: "docx", name: "Word", about: "For editing and sharing" },
  { id: "pdf", name: "PDF", about: "Looks the same everywhere" },
  { id: "markdown", name: "Markdown", about: "For notes apps and wikis" },
  { id: "srt", name: "Captions (SRT)", about: "Timed text for a video" },
];

export function ExportDialog({ data }: { data: FullMeeting }) {
  const open = useUi((s) => s.dialog === "export");
  const [format, setFormat] = useState<ExportFormat>("docx");
  const [parts, setParts] = useState({ summary: true, notes: true, transcript: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const close = () => {
    useUi.setState({ dialog: null });
    setError(null);
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const path = await ipc.exportMeeting(data.meeting.id, format, parts);
      if (path) {
        close();
        say(`Exported to ${path}`);
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const none = format !== "srt" && !parts.summary && !parts.notes && !parts.transcript;
  return (
    <Dialog
      open={open}
      onClose={close}
      width={440}
      title="Export meeting"
      footer={
        <>
          <Button big onClick={close}>
            Cancel
          </Button>
          <Button big tone="primary" disabled={busy || none} onClick={run}>
            {busy ? "Exporting…" : "Export…"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <fieldset className="grid gap-1">
          <legend className="mb-1 font-medium">Format</legend>
          {FORMATS.filter((f) => full || f.id !== "pdf").map((f) => (
            <label
              key={f.id}
              className="flex h-9 items-center gap-2.5 rounded-ctl border border-edge bg-paper px-3 has-[:checked]:border-blue has-[:checked]:bg-blue-wash"
            >
              <input
                type="radio"
                name="format"
                checked={format === f.id}
                onChange={() => setFormat(f.id)}
                className="accent-[var(--blue)]"
              />
              <span className="font-medium">{f.name}</span>
              <span className="ml-auto text-pencil">{f.about}</span>
            </label>
          ))}
          {!full && (
            <p className="text-pencil">
              PDF export is only on Windows so far. Export to Word and print from there.
            </p>
          )}
        </fieldset>
        {format !== "srt" && (
          <fieldset className="flex gap-5">
            <legend className="mb-1.5 font-medium">Include</legend>
            <Checkbox checked={parts.summary} onChange={(summary) => setParts({ ...parts, summary })}>
              Summary
            </Checkbox>
            <Checkbox checked={parts.notes} onChange={(notes) => setParts({ ...parts, notes })}>
              Notes
            </Checkbox>
            <Checkbox
              checked={parts.transcript}
              onChange={(transcript) => setParts({ ...parts, transcript })}
            >
              Transcript
            </Checkbox>
          </fieldset>
        )}
        {error !== null && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
