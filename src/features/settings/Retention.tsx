// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useEffect, useState } from "react";
import { Button, Dialog, ErrorNote, IconButton, Select, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import { fullDate, plural } from "@/lib/format";
import { type Due, ipc, newId, type Rule } from "@/lib/ipc";
import { refresh, useRules, useShelf } from "@/lib/queries";
import { Intro } from "./SettingsPage";

const DAYS = [7, 14, 30, 60, 90, 180, 365, 730];

export function Retention() {
  const { data, error, refetch } = useRules();
  const { data: shelf } = useShelf();
  const [rules, setRules] = useState<Rule[]>([]);
  const [due, setDue] = useState<Due[] | null>(null);
  useEffect(() => {
    if (data) setRules(data);
  }, [data]);
  const changed = JSON.stringify(rules) !== JSON.stringify(data ?? []);
  const put = (i: number, r: Partial<Rule>) => setRules(rules.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const save = () =>
    attempt(async () => {
      setDue(null);
      const n = await ipc.saveRules(rules);
      await refresh("rules", "meetings", "meeting", "shelf");
      say(n ? `Rules saved. ${plural(n, "meeting")} tidied.` : "Rules saved.");
    });
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  return (
    <>
      <Intro>
        Rules run while Minutelark is open and delete for good. To protect one meeting, open it and choose
        “Keep from retention rules”.
      </Intro>
      {rules.map((r, i) => (
        <div key={r.id} className="flex items-center gap-2 border-edge border-b py-2">
          <span>Delete</span>
          <Select<Rule["what"]>
            label="What to delete"
            className="!w-56"
            value={r.what}
            onChange={(what) => put(i, { what })}
            options={[
              { value: "audio", label: "audio, keep the transcript" },
              { value: "meeting", label: "the whole meeting" },
            ]}
          />
          <span>after</span>
          <Select
            label="After how long"
            className="!w-28"
            value={String(r.days)}
            onChange={(d) => put(i, { days: Number(d) })}
            options={[...new Set([...DAYS, r.days])]
              .sort((a, b) => a - b)
              .map((d) => ({ value: String(d), label: plural(d, "day") }))}
          />
          <span>in</span>
          <Select
            label="In which folder"
            className="!w-44"
            value={r.folderId ?? ""}
            onChange={(f) => put(i, { folderId: f || null })}
            options={[
              { value: "", label: "all meetings" },
              ...(shelf?.folders ?? []).map((f) => ({ value: f.id, label: f.name })),
            ]}
          />
          <IconButton label="Remove rule" onClick={() => setRules(rules.filter((_, j) => j !== i))}>
            <I.Trash />
          </IconButton>
        </div>
      ))}
      {!rules.length && (
        <p className="border-edge border-b pb-3 text-pencil">No rules. Everything is kept.</p>
      )}
      <div className="mt-4 flex gap-2">
        <Button
          onClick={() => setRules([...rules, { id: newId(), what: "audio", days: 30, folderId: null }])}
        >
          <I.Plus size={15} /> Add rule
        </Button>
        <Button
          tone="primary"
          disabled={!changed}
          onClick={() =>
            attempt(async () => {
              const d = await ipc.previewRules(rules);
              if (d.length) setDue(d);
              else save();
            })
          }
        >
          Save rules
        </Button>
        {changed && (
          <Button tone="quiet" onClick={() => setRules(data ?? [])}>
            Discard changes
          </Button>
        )}
      </div>
      <Dialog
        open={!!due}
        onClose={() => setDue(null)}
        title={`These rules delete from ${plural(due?.length ?? 0, "meeting")} now`}
        description="This cannot be undone."
        footer={
          <>
            <Button big onClick={() => setDue(null)}>
              Go back
            </Button>
            <Button big tone="danger" onClick={save}>
              Save and delete
            </Button>
          </>
        }
      >
        <ul className="max-h-64 overflow-y-auto">
          {due?.map((d) => (
            <li key={`${d.meetingId}${d.what}`} className="border-edge border-b py-1.5">
              <span className="font-serif text-md">{d.title}</span>
              <span className="block text-pencil text-sm">
                {fullDate(d.startedAt)}: {d.what === "audio" ? "audio only" : "everything"}
              </span>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}
