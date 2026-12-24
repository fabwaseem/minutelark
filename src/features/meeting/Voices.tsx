// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Dialog, Select } from "@/components/ui/core";
import { attempt } from "@/lib/actions";
import { clearHistory } from "@/lib/history";
import { type FullMeeting, ipc } from "@/lib/ipc";
import { refreshMeeting } from "@/lib/queries";
import { useUi } from "@/lib/ui";

export function VoicesDialog({ data }: { data: FullMeeting }) {
  const open = useUi((s) => s.dialog === "voices");
  return open ? <Sheet data={data} /> : null;
}

function Sheet({ data }: { data: FullMeeting }) {
  const m = data.meeting;
  const [count, setCount] = useState(m.voices ? String(m.voices) : "");
  const both = data.speakers.some((s) => s.track === 1);
  const close = () => useUi.setState({ dialog: null });
  return (
    <Dialog
      open
      onClose={close}
      width={440}
      title="Tell voices apart"
      description={
        both
          ? "Compares the voices on the far side of the call. You are already separate, because your microphone has its own track."
          : "Compares the voices in this recording."
      }
      footer={
        <>
          <Button big onClick={close}>
            Cancel
          </Button>
          <Button
            big
            tone="primary"
            onClick={() =>
              attempt(async () => {
                await ipc.tellVoicesApart(m.id, count ? Number(count) : null);
                close();
                // Lines are cut in new places, so old undo steps no longer fit.
                clearHistory();
                await refreshMeeting(m.id);
              })
            }
          >
            Tell apart
          </Button>
        </>
      }
    >
      <div className="grid gap-1">
        <span className="font-medium">{both ? "People on the far side" : "People in the recording"}</span>
        <Select
          label="Number of people"
          value={count}
          onChange={setCount}
          options={[
            { value: "", label: "Work it out" },
            { value: "1", label: "1, keep them together" },
            ...[2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: String(n) })),
          ]}
        />
        <p className="mt-1 text-pencil">
          Saying how many gives a better result. Your wording, notes and summary stay. Lines you gave to
          another speaker by hand are decided again.
        </p>
      </div>
    </Dialog>
  );
}
