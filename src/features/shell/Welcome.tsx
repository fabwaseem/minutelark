// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import type { ReactNode } from "react";
import { Button } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { importMedia, newRecording, openSample } from "@/lib/actions";
import { full, osName } from "@/lib/platform";
import { useAllMeetings, useModels } from "@/lib/queries";
import { useUi, useView } from "@/lib/ui";
import { TranscriptSetup, useDownload } from "../speech/TranscriptSetup";

function Entry({ margin, children }: { margin: string; children: ReactNode }) {
  const width = useView((v) => v.margin);
  return (
    <div className="flex pb-[26px]">
      <div style={{ width }} className="shrink-0 pr-4 pl-3 text-right text-pencil leading-[26px]">
        {margin}
      </div>
      <div className="min-w-0 flex-1 pr-8 pl-5">{children}</div>
    </div>
  );
}

/** Shown when no meeting is open. On a first run it is the way in. */
export function Welcome() {
  const { data } = useAllMeetings();
  const { data: models } = useModels();
  const margin = useView((v) => v.margin);
  const skip = useView((v) => v.skipModel);
  const downloading = useDownload();
  const adding = useUi((s) => s.addingSample);
  const first = data?.length === 0;
  return (
    <main aria-label="Start" className="ruled relative min-w-0 flex-1 overflow-y-auto">
      <div aria-hidden="true" style={{ left: margin }} className="absolute inset-y-0 w-[1.5px] bg-margin" />
      {data && (
        <div className="max-w-[860px] pt-[52px]">
          <Entry margin="">
            <h1 className="font-serif text-[26px] leading-[52px]">
              {first ? "Your meetings stay on this computer" : "Choose a meeting from the list"}
            </h1>
            <p className="on-rule max-w-[58ch]">
              {first
                ? `Minutelark records ${full ? "both sides of a call" : "your microphone"} without sending a bot, turns speech into text here, and remembers what each side promised.`
                : "Or start something new."}
            </p>
          </Entry>
          {models && !models.accurate && (!skip || downloading) && (
            <Entry margin="Get transcripts">
              <p className="on-rule max-w-[58ch] pb-[26px]">
                A speech model turns your recordings into text on this computer. Download one now and it works
                offline from then on. The audio is never uploaded.
              </p>
              <TranscriptSetup
                during="You can start recording now. Transcripts follow when this finishes."
                onSkip={() => useView.setState({ skipModel: true })}
              />
            </Entry>
          )}
          {first && (
            <Entry margin="Look around">
              <p className="on-rule max-w-[58ch]">
                Two short sample calls with one client: {full && "hear them, "}read them, and see what each
                side promised.{!full && " They have no sound here."}
              </p>
              <Button big className="mt-[10px] mb-[10px]" disabled={adding} onClick={openSample}>
                {adding ? "Preparing the sample…" : "Open the sample meeting"}
              </Button>
            </Entry>
          )}
          <Entry margin="Record a meeting">
            <p className="on-rule max-w-[58ch]">
              {full
                ? "Works with any meeting app, in a browser or in person."
                : `Works in person. On ${osName} the other side of an online call is not recorded yet; import a recording from your meeting app instead.`}{" "}
              Audio is saved as you go, so a crash or a flat battery costs you seconds at most.
            </p>
            <div className="mt-[10px] mb-[10px] flex gap-2">
              <Button big tone="record" onClick={newRecording}>
                <span className="size-2.5 rounded-full bg-margin" /> New recording
              </Button>
              <Button big onClick={importMedia}>
                <I.Import size={15} /> Import a file
              </Button>
            </div>
            {models && !models.accurate && skip && !downloading && (
              <p className="on-rule text-pencil">
                Recordings will have audio and notes, but no text.{" "}
                <button
                  type="button"
                  className="text-blue underline"
                  onClick={() => useView.setState({ skipModel: false })}
                >
                  Set up transcripts
                </button>
              </p>
            )}
          </Entry>
        </div>
      )}
    </main>
  );
}
