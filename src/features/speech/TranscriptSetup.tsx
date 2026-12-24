// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type ReactNode, useState } from "react";
import { Button, ErrorNote, Progress, Select } from "@/components/ui/core";
import { attempt } from "@/lib/actions";
import { bytes } from "@/lib/format";
import { ipc, type ModelRow } from "@/lib/ipc";
import { LANGUAGES, recommended } from "@/lib/languages";
import { refresh, saveSettings, useModels, useSettings } from "@/lib/queries";
import { openSettings, useLive } from "@/lib/ui";

/** The model that is downloading, and how far it is. */
export function useDownload(): { model: ModelRow; done: number } | null {
  const { data } = useModels();
  const downloads = useLive((s) => s.downloads);
  // Events are newer than the list, which says "downloading" until it is read again.
  const model = data?.models.find((m) => downloads[m.id]?.running ?? m.downloading);
  return model ? { model, done: downloads[model.id]?.done ?? model.partial } : null;
}

/** Starts or continues a download. With a meeting, that meeting is transcribed after it. */
export const download = (id: string, meetingId?: string) =>
  attempt(async () => {
    if (meetingId) await ipc.transcribeLater(meetingId);
    await ipc.downloadModel(id);
    await refresh("models");
  });

const WORDS = {
  accurate: "Gets more names and unusual words right. Best for meetings you will quote from.",
  quick: "Finishes in less than half the time and suits older laptops, but makes more mistakes.",
};

/**
 * Picks and downloads a speech model without leaving the page. Rows are whole
 * rules high, so what follows on ruled paper stays on its lines.
 */
export function TranscriptSetup({
  meetingId,
  during,
  onSkip,
}: {
  /** The meeting that is waiting for text. */
  meetingId?: string;
  /** Shown while it downloads. */
  during: ReactNode;
  onSkip?: () => void;
}) {
  const { data: models } = useModels();
  const { data: s } = useSettings();
  const running = useDownload();
  const [quick, setQuick] = useState<boolean | null>(null);
  if (!models || !s) return null;
  if (!models.cpuSupported)
    return (
      <ErrorNote
        error={{
          code: "cpu",
          message: "This processor cannot turn speech into text.",
          hint: "That needs AVX2, found in most PCs since 2013. Recording, notes and import still work.",
        }}
      />
    );
  const english = s.language === "en";
  const pair = recommended(models.models, s.language);
  // A stopped download is offered again rather than the default.
  const isQuick = quick ?? (pair.quick.partial > 0 && pair.accurate.partial === 0);
  const chosen = isQuick ? pair.quick : pair.accurate;
  if (running) {
    const { model, done } = running;
    const whole = done >= model.bytes;
    return (
      <section
        aria-label="Speech model"
        className="max-w-[620px] rounded-ctl bg-sheet px-4 font-sans text-base shadow-[inset_0_0_0_1px_var(--edge)] leading-[18px]"
      >
        <div className="flex h-[52px] items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-medium text-md">
            {whole ? "Checking" : "Downloading"}
          </span>
          <span className="text-pencil">
            {bytes(done)} of {bytes(model.bytes)}
          </span>
          <Button onClick={() => attempt(ipc.cancelDownload)}>Stop</Button>
        </div>
        <div className="h-[52px]">
          <Progress value={done / model.bytes} label={`Downloading ${model.name}`} />
          <p className="mt-2 text-pencil">{during}</p>
        </div>
      </section>
    );
  }
  const option = (m: ModelRow, about: string, isQuickOne: boolean) => (
    <label className="flex h-[78px] items-center gap-2.5 border-edge border-t px-4 has-[:checked]:bg-blue-wash">
      <input
        type="radio"
        name="speech-model"
        checked={isQuick === isQuickOne}
        onChange={() => setQuick(isQuickOne)}
        className="shrink-0 accent-[var(--blue)]"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="font-medium text-md">{isQuickOne ? "Quick" : "Accurate"}</span>
          {!isQuickOne && <span className="font-medium text-blue">Recommended</span>}
          <span className="ml-auto text-pencil">{bytes(m.bytes)}</span>
        </span>
        <span className="block text-pencil">{about}</span>
      </span>
    </label>
  );
  return (
    <section
      aria-label="Speech model"
      className="max-w-[620px] rounded-ctl bg-sheet font-sans text-base shadow-[inset_0_0_0_1px_var(--edge)] leading-[18px]"
    >
      <div className="flex h-[52px] items-center gap-2 px-4">
        <span className="font-medium">Meetings in</span>
        <fieldset aria-label="Language spoken in meetings" className="flex gap-1">
          {[true, false].map((en) => (
            <button
              key={String(en)}
              type="button"
              aria-pressed={english === en}
              onClick={() => english !== en && attempt(() => saveSettings({ language: en ? "en" : "auto" }))}
              className="h-7 rounded-ctl border border-edge-strong px-2.5 hover:bg-hover aria-pressed:border-blue aria-pressed:bg-blue-wash aria-pressed:font-medium"
            >
              {en ? "English" : "Another language"}
            </button>
          ))}
        </fieldset>
        {!english && (
          <Select
            label="Language"
            className="min-w-0 flex-1"
            value={s.language}
            onChange={(language) => attempt(() => saveSettings({ language }))}
            options={LANGUAGES.filter(([v]) => v !== "en").map(([value, label]) => ({ value, label }))}
          />
        )}
      </div>
      <div role="radiogroup" aria-label="Speech model">
        {option(pair.accurate, WORDS.accurate, false)}
        {option(pair.quick, WORDS.quick, true)}
      </div>
      <div className="flex h-[52px] items-center gap-2 border-edge border-t px-4">
        <Button big tone="primary" onClick={() => download(chosen.id, meetingId)}>
          {chosen.partial
            ? `Continue, ${bytes(chosen.bytes - chosen.partial)} left`
            : `Download ${bytes(chosen.bytes)}`}
        </Button>
        {onSkip && (
          <Button big onClick={onSkip}>
            Skip for now
          </Button>
        )}
        <span className="flex-1" />
        <Button tone="quiet" onClick={() => openSettings("speech")}>
          All models
        </Button>
      </div>
    </section>
  );
}
