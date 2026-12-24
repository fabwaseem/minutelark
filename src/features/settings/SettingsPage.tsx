// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import type { ReactNode } from "react";
import { Button, ErrorNote, IconButton, Select, Switch } from "@/components/ui/core";
import { Close } from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import type { Settings } from "@/lib/ipc";
import { LANGUAGES } from "@/lib/languages";
import { full, osName } from "@/lib/platform";
import { saveSettings, useMicrophones, useSettings } from "@/lib/queries";
import { type SettingsPage as Page, useUi } from "@/lib/ui";
import { Ai } from "./Ai";
import { About, Data } from "./Data";
import { Retention } from "./Retention";
import { Speech } from "./Speech";
import { Templates } from "./Templates";
import { Vocabulary } from "./Vocabulary";

const PAGES: [Page, string][] = [
  ["general", "General"],
  ["recording", "Recording"],
  ["speech", "Speech models"],
  ["vocabulary", "Vocabulary"],
  ["ai", "AI"],
  ["templates", "Templates"],
  ["retention", "Retention"],
  ["data", "Data"],
  ["about", "About"],
];

export function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-6 border-edge border-b py-2">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{label}</div>
        {hint && <div className="text-pencil">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
export function Intro({ children }: { children: ReactNode }) {
  return <p className="mb-4 max-w-[64ch] text-pencil text-md leading-5">{children}</p>;
}

const set = (patch: Partial<Settings>) => attempt(() => saveSettings(patch));

function General({ s }: { s: Settings }) {
  return (
    <>
      <Row label="Appearance">
        <Select
          label="Appearance"
          className="!w-52"
          value={s.theme}
          onChange={(theme) => set({ theme })}
          options={[
            { value: "system", label: `Same as ${osName}` },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </Row>
      <Row label="Transcript text size">
        <Select
          label="Transcript text size"
          className="!w-52"
          value={String(s.textSize)}
          onChange={(v) => set({ textSize: Number(v) })}
          options={[
            { value: "14", label: "Small" },
            { value: "15.5", label: "Normal" },
            { value: "17", label: "Large" },
            { value: "19", label: "Larger" },
          ]}
        />
      </Row>
      <Row label="Language spoken in meetings" hint="Other languages need a model that is not English-only.">
        <Select
          label="Language"
          className="!w-52"
          value={s.language}
          onChange={(language) => set({ language })}
          options={LANGUAGES.map(([value, label]) => ({ value, label }))}
        />
      </Row>
    </>
  );
}

function Recording({ s }: { s: Settings }) {
  const mics = useMicrophones();
  return (
    <>
      <Row label="Record your microphone" hint="Labelled You.">
        <Switch
          label="Record your microphone"
          checked={s.recordMic}
          onChange={(recordMic) => set({ recordMic })}
        />
      </Row>
      <Row label="Microphone" hint={mics.data?.length === 0 ? `${osName} reports no microphone.` : undefined}>
        <Select
          label="Microphone"
          className="!w-72"
          value={mics.data?.some((m) => m.id === s.micId) ? (s.micId ?? "") : ""}
          onChange={(v) => set({ micId: v || null })}
          options={[
            { value: "", label: `${osName} default` },
            ...(mics.data ?? []).map((m) => ({ value: m.id, label: m.name })),
          ]}
        />
      </Row>
      {mics.error && <ErrorNote error={mics.error} onRetry={() => void mics.refetch()} />}
      <Row
        label="Record the sound this computer plays"
        hint={
          full
            ? "Labelled Others. Music and notifications are recorded too, so close what you do not need."
            : `Not possible on ${osName} yet. Record in your meeting app and import that file.`
        }
      >
        {full && (
          <Switch
            label="Record system audio"
            checked={s.recordSystem}
            onChange={(recordSystem) => set({ recordSystem })}
          />
        )}
      </Row>
      <Row label="Transcribe when a recording stops" hint="Runs in the background. You can keep working.">
        <Switch
          label="Transcribe automatically"
          checked={s.autoTranscribe}
          onChange={(autoTranscribe) => set({ autoTranscribe })}
        />
      </Row>
      <div className="mt-4 grid max-w-[600px] gap-1.5">
        <label htmlFor="consent" className="font-medium">
          What you say to ask for consent
        </label>
        <textarea
          id="consent"
          className="field font-serif !text-md leading-[22px]"
          rows={3}
          maxLength={600}
          defaultValue={s.consentText}
          onBlur={(e) => e.target.value.trim() && set({ consentText: e.target.value.trim() })}
        />
        <p className="text-pencil">
          Shown before every recording. The reminder cannot be turned off: many places require everyone's
          consent.
        </p>
      </div>
    </>
  );
}

export function SettingsPage({ page }: { page: Page }) {
  const { data: s, error, refetch } = useSettings();
  const title = PAGES.find((p) => p[0] === page)?.[1];
  const close = () => useUi.setState({ settings: null });
  return (
    <main aria-label="Settings" className="flex min-w-0 flex-1 bg-paper">
      <nav aria-label="Settings pages" className="w-44 shrink-0 border-edge border-r bg-sheet px-2 pt-2">
        <h1 className="px-2 pb-2 font-serif text-lg leading-7">Settings</h1>
        {PAGES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={id === page ? "page" : undefined}
            onClick={() => useUi.setState({ settings: id })}
            className="flex h-7 w-full items-center rounded-ctl px-2 hover:bg-hover aria-[current]:bg-press aria-[current]:font-medium"
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[760px] px-8 pt-2 pb-10">
          <div className="mb-3 flex h-8 items-center justify-between">
            <h2 className="font-serif text-xl">{title}</h2>
            <IconButton label="Close settings" keys="Esc" onClick={close}>
              <Close />
            </IconButton>
          </div>
          {error ? (
            <ErrorNote error={error}>
              <Button onClick={() => void refetch()}>Try again</Button>
            </ErrorNote>
          ) : s ? (
            {
              general: <General s={s} />,
              recording: <Recording s={s} />,
              speech: <Speech s={s} />,
              vocabulary: <Vocabulary />,
              ai: <Ai s={s} />,
              templates: <Templates s={s} />,
              retention: <Retention />,
              data: <Data />,
              about: <About />,
            }[page]
          ) : null}
        </div>
      </div>
    </main>
  );
}
