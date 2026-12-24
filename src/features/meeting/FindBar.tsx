// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, complain, IconButton, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { plural } from "@/lib/format";
import { useUi } from "@/lib/ui";
import { edit } from "./editing";

export interface Finding {
  find: string;
  matchCase: boolean;
  wholeWord: boolean;
}

export function FindBar({
  meetingId,
  value,
  onChange,
  count,
  at,
  onStep,
  canEdit,
}: {
  meetingId: string;
  value: Finding;
  onChange: (f: Finding) => void;
  count: number;
  at: number;
  onStep: (d: number) => void;
  canEdit: boolean;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const close = () => useUi.setState({ find: false });
  const replace = async () => {
    try {
      const n = await edit(meetingId, "replace all", { kind: "replace", ...value, with: text });
      say(n ? `Changed ${plural(n, "line")}.` : "Nothing to replace.");
    } catch (e) {
      complain(e);
    }
  };
  return (
    <search
      onKeyDown={(e) => e.key === "Escape" && close()}
      className="flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-edge border-b bg-sheet px-3 py-1.5"
    >
      <input
        ref={ref}
        className="field !w-36"
        aria-label="Find in transcript"
        placeholder="Find"
        value={value.find}
        onChange={(e) => onChange({ ...value, find: e.target.value })}
        onKeyDown={(e) => e.key === "Enter" && onStep(e.shiftKey ? -1 : 1)}
      />
      <span aria-live="polite" className="min-w-14 text-pencil">
        {value.find.trim() ? (count ? `${at + 1} of ${count}` : "No matches") : ""}
      </span>
      <IconButton label="Previous match" keys="Shift Enter" disabled={!count} onClick={() => onStep(-1)}>
        <I.Up />
      </IconButton>
      <IconButton label="Next match" keys="Enter" disabled={!count} onClick={() => onStep(1)}>
        <I.Down />
      </IconButton>
      <Checkbox checked={value.matchCase} onChange={(matchCase) => onChange({ ...value, matchCase })}>
        Match case
      </Checkbox>
      <Checkbox checked={value.wholeWord} onChange={(wholeWord) => onChange({ ...value, wholeWord })}>
        Whole words
      </Checkbox>
      <span className="flex-1" />
      <input
        className="field !w-36"
        aria-label="Replace with"
        placeholder="Replace with"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Button disabled={!count || !canEdit} onClick={replace}>
        Replace all
      </Button>
      <IconButton label="Close find" keys="Esc" onClick={close}>
        <I.Close />
      </IconButton>
    </search>
  );
}
