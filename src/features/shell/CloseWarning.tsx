// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Dialog } from "@/components/ui/core";
import { attempt } from "@/lib/actions";
import { ipc } from "@/lib/ipc";
import { useUi } from "@/lib/ui";

export function CloseWarning() {
  const open = useUi((s) => s.dialog === "close");
  const [busy, setBusy] = useState(false);
  const close = () => useUi.setState({ dialog: null });
  return (
    <Dialog
      open={open}
      onClose={close}
      width={420}
      title="You are still recording"
      description="Closing Minutelark stops the recording. What you have so far is saved, and transcription continues the next time you open the app."
      footer={
        <>
          <Button big disabled={busy} onClick={close}>
            Keep recording
          </Button>
          <Button
            big
            tone="record"
            disabled={busy}
            onClick={() =>
              attempt(async () => {
                setBusy(true);
                window.dispatchEvent(new Event("minutelark:flush"));
                await new Promise((r) => setTimeout(r, 60));
                try {
                  await ipc.stopAndClose();
                } finally {
                  setBusy(false);
                }
              })
            }
          >
            {busy ? "Saving…" : "Stop, save and close"}
          </Button>
        </>
      }
    />
  );
}
