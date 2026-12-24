// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Dialog, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import type { FullMeeting } from "@/lib/ipc";
import { followUp } from "@/lib/letters";
import { useUi } from "@/lib/ui";

export function FollowUpDialog({ data }: { data: FullMeeting }) {
  const open = useUi((s) => s.dialog === "followUp");
  return open ? <Sheet data={data} /> : null;
}

function Sheet({ data }: { data: FullMeeting }) {
  const [text, setText] = useState(() => followUp(data));
  const close = () => useUi.setState({ dialog: null });
  return (
    <Dialog
      open
      onClose={close}
      width={620}
      title="Follow-up email"
      description="Written from the promises and decisions in this meeting. Read it through and change what you like. Nothing is sent from here."
      footer={
        <>
          <Button big onClick={close}>
            Close
          </Button>
          <Button
            big
            tone="primary"
            onClick={() =>
              attempt(async () => {
                await navigator.clipboard.writeText(text);
                close();
                say("Copied. Paste it into your mail app.");
              })
            }
          >
            <I.Copy size={15} /> Copy email
          </Button>
        </>
      }
    >
      <textarea
        data-focus
        aria-label="Email text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="field !h-[min(52vh,420px)] resize-none !px-3.5 !py-3 font-serif text-md leading-[22px]"
      />
    </Dialog>
  );
}
