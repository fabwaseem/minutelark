// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Dialog, ErrorNote, Progress, Select, Switch, say } from "@/components/ui/core";
import { Check, Import } from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import { bytes } from "@/lib/format";
import { ipc, type ModelRow, type Settings } from "@/lib/ipc";
import { recommended } from "@/lib/languages";
import { refresh, saveSettings, useModels } from "@/lib/queries";
import { useLive } from "@/lib/ui";
import { download } from "../speech/TranscriptSetup";
import { Intro, Row } from "./SettingsPage";

function Model({ m, busy, used, first }: { m: ModelRow; busy: boolean; used: string; first: boolean }) {
  const d = useLive((s) => s.downloads[m.id]);
  const [ask, setAsk] = useState(false);
  const running = d?.running || (m.downloading && !d);
  return (
    <div className="border-edge border-b py-3">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="font-medium text-md">{m.name}</span>
            <span className="text-pencil">{bytes(m.bytes)}</span>
            {first && <span className="font-medium text-blue">Recommended</span>}
            {m.installed && (
              <span className="flex items-center gap-1 text-blue">
                <Check size={13} /> Installed{used && `, used for ${used}`}
              </span>
            )}
          </div>
          <p className="text-pencil">{m.about}</p>
          <p className="readable truncate text-pencil text-xs" title={`SHA-256 ${m.sha256}`}>
            {m.file}, SHA-256 {m.sha256.slice(0, 16)}…
          </p>
        </div>
        {m.installed ? (
          <Button tone="quiet" onClick={() => setAsk(true)}>
            Remove
          </Button>
        ) : running ? (
          <Button onClick={() => attempt(ipc.cancelDownload)}>Stop</Button>
        ) : (
          <Button tone={first ? "primary" : "plain"} disabled={busy} onClick={() => download(m.id)}>
            {m.partial ? "Continue download" : "Download"}
          </Button>
        )}
      </div>
      {!running && !m.installed && m.partial > 0 && (
        <p className="mt-1 text-pencil">
          {bytes(m.partial)} of {bytes(m.bytes)} is kept.
        </p>
      )}
      {running && (
        <div className="mt-2 flex items-center gap-3">
          <div className="flex-1">
            <Progress value={d ? d.done / d.total : null} label={`Downloading ${m.name}`} />
          </div>
          <span className="w-32 text-right text-pencil">
            {d ? `${bytes(d.done)} of ${bytes(d.total)}` : "Starting"}
          </span>
        </div>
      )}
      {d?.error && !running && (
        <div className="mt-2">
          <ErrorNote error={d.error} />
        </div>
      )}
      <Dialog
        open={ask}
        onClose={() => setAsk(false)}
        width={400}
        title={`Remove ${m.name}?`}
        description={`This frees ${bytes(m.bytes)}. To use it again you will need to download it again. Your transcripts stay.`}
        footer={
          <>
            <Button big onClick={() => setAsk(false)}>
              Keep it
            </Button>
            <Button
              big
              tone="danger"
              onClick={() =>
                attempt(async () => {
                  setAsk(false);
                  await ipc.deleteModel(m.id);
                  await refresh("models");
                  say(`Removed ${m.name}.`);
                })
              }
            >
              Remove model
            </Button>
          </>
        }
      />
    </div>
  );
}

export function Speech({ s }: { s: Settings }) {
  const { data, error, refetch } = useModels();
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!data) return null;
  const fits = data.models.filter((m) => m.installed && (s.language === "en" || !m.englishOnly));
  const options = (auto: string | null) => [
    {
      value: "",
      label: `Best installed${auto ? ` (${data.models.find((m) => m.id === auto)?.name})` : ""}`,
    },
    ...fits.map((m) => ({ value: m.id, label: m.name })),
  ];
  const start = fits.length ? undefined : recommended(data.models, s.language).accurate;
  const uses = (id: string) =>
    [data.draft === id && "live draft", data.accurate === id && "accurate pass"]
      .filter(Boolean)
      .join(" and ");
  return (
    <>
      <Intro>
        Speech models turn audio into text on this computer. Your audio is never uploaded. Models come from
        huggingface.co and are checked against a known fingerprint before use.
      </Intro>
      {!data.cpuSupported && (
        <div className="mb-4">
          <ErrorNote
            error={{
              code: "cpu",
              message: "This processor cannot run speech models.",
              hint: "Transcription needs AVX2, found in most PCs since 2013. Recording, notes and import still work.",
            }}
          />
        </div>
      )}
      <Row label="Live draft" hint="Shown while you record. Quick matters most.">
        <Select
          label="Live draft model"
          className="!w-64"
          value={fits.some((m) => m.id === s.draftModel) ? (s.draftModel ?? "") : ""}
          onChange={(v) => attempt(() => saveSettings({ draftModel: v || null }))}
          options={options(s.draftModel ? null : data.draft)}
        />
      </Row>
      <Row label="Accurate pass" hint="Runs after you stop, or on an imported file.">
        <Select
          label="Accurate model"
          className="!w-64"
          value={fits.some((m) => m.id === s.finalModel) ? (s.finalModel ?? "") : ""}
          onChange={(v) => attempt(() => saveSettings({ finalModel: v || null }))}
          options={options(s.finalModel ? null : data.accurate)}
        />
      </Row>
      <Row
        label="Tell voices apart"
        hint="Gives each person on the far side their own name after transcribing. You are always separate."
      >
        <Switch
          label="Tell voices apart"
          checked={s.tellApart}
          onChange={(tellApart) => attempt(() => saveSettings({ tellApart }))}
        />
      </Row>
      <Row
        label="List promises and decisions"
        hint="Fills an empty summary from the transcript, without AI. English only."
      >
        <Switch
          label="List promises and decisions"
          checked={s.findPromises}
          onChange={(findPromises) => attempt(() => saveSettings({ findPromises }))}
        />
      </Row>
      <h3 className="mt-6 font-semibold text-md">Models</h3>
      {data.models.map((m) => (
        <Model
          key={m.id}
          m={m}
          busy={data.models.some((x) => x.downloading)}
          used={uses(m.id)}
          first={m.id === start?.id}
        />
      ))}
      <div className="mt-4 flex items-center gap-3">
        <Button
          onClick={() =>
            attempt(async () => {
              const id = await ipc.addModelFile();
              if (!id) return;
              await refresh("models");
              say("Speech model added.");
            })
          }
        >
          <Import size={15} /> Add a model file
        </Button>
        <span className="text-pencil">For computers without internet. Use one of the files named above.</span>
      </div>
    </>
  );
}
