// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, Dialog, ErrorNote, IconButton, Labelled, Select, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import type { PointKind, Section, Settings, Template } from "@/lib/ipc";
import { ipc, toError } from "@/lib/ipc";
import { refresh, saveSettings, useTemplates } from "@/lib/queries";
import { Intro, Row } from "./SettingsPage";

export function Templates({ s }: { s: Settings }) {
  const { data, error, refetch } = useTemplates();
  const [open, setOpen] = useState<Template | null>(null);
  const blank: Template = {
    id: "",
    name: "",
    guidance: "",
    builtin: false,
    sections: [{ title: "Key points", kind: "point", ask: "The main topics, in order." }],
  };
  return (
    <>
      <Intro>A template decides which sections an AI summary has. Copy one to make your own.</Intro>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      <Row label="Use for new meetings">
        <Select
          label="Default template"
          className="!w-52"
          value={s.templateId}
          onChange={(templateId) => attempt(() => saveSettings({ templateId }))}
          options={(data ?? []).map((t) => ({ value: t.id, label: t.name }))}
        />
      </Row>
      {data?.map((t) => (
        <div key={t.id} className="flex items-center gap-3 border-edge border-b py-2.5">
          <div className="min-w-0 flex-1">
            <div className="font-medium">{t.name}</div>
            <div className="truncate text-pencil">{t.sections.map((x) => x.title).join(", ")}</div>
          </div>
          <Button
            tone="quiet"
            onClick={() => setOpen(t.builtin ? { ...t, id: "", builtin: false, name: `My ${t.name}` } : t)}
          >
            {t.builtin ? "Copy and edit" : "Edit"}
          </Button>
          {!t.builtin && (
            <IconButton
              label={`Delete ${t.name}`}
              onClick={() =>
                attempt(async () => {
                  await ipc.deleteTemplate(t.id);
                  await refresh("templates");
                  say(`Deleted ${t.name}.`);
                })
              }
            >
              <I.Trash />
            </IconButton>
          )}
        </div>
      ))}
      <div className="mt-4 flex items-center gap-3">
        <Button onClick={() => setOpen(blank)}>
          <I.Plus size={15} /> New template
        </Button>
      </div>
      {open && <Editor t={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Editor({ t, onClose }: { t: Template; onClose: () => void }) {
  const [v, setV] = useState(t);
  const [error, setError] = useState<unknown>(null);
  const put = (i: number, s: Partial<Section>) =>
    setV({ ...v, sections: v.sections.map((x, j) => (j === i ? { ...x, ...s } : x)) });
  const save = async () => {
    try {
      await ipc.saveTemplate(v);
      await refresh("templates");
      onClose();
    } catch (e) {
      setError(toError(e));
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      width={620}
      title={t.id ? "Edit template" : "New template"}
      footer={
        <>
          <Button big onClick={onClose}>
            Cancel
          </Button>
          <Button
            big
            tone="primary"
            disabled={!v.name.trim() || !v.sections.length || v.sections.some((s) => !s.title.trim())}
            onClick={save}
          >
            Save template
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Labelled label="Name">
          {(id) => (
            <input
              id={id}
              className="field"
              value={v.name}
              maxLength={60}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Labelled>
        <div className="grid gap-2">
          <span className="font-medium">Sections</span>
          {v.sections.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: sections have no id and only move by editing.
            <div key={i} className="grid grid-cols-[150px_120px_1fr_28px] gap-2">
              <input
                className="field"
                aria-label={`Section ${i + 1} title`}
                placeholder="Title"
                value={s.title}
                maxLength={60}
                onChange={(e) => put(i, { title: e.target.value })}
              />
              <Select<PointKind>
                label={`Section ${i + 1} kind`}
                value={s.kind}
                onChange={(kind) => put(i, { kind })}
                options={[
                  { value: "point", label: "Points" },
                  { value: "decision", label: "Decisions" },
                  { value: "action", label: "Action items" },
                ]}
              />
              <input
                className="field"
                aria-label={`Section ${i + 1} instructions`}
                placeholder="What to look for"
                value={s.ask}
                maxLength={300}
                onChange={(e) => put(i, { ask: e.target.value })}
              />
              <IconButton
                label={`Remove section ${i + 1}`}
                disabled={v.sections.length === 1}
                onClick={() => setV({ ...v, sections: v.sections.filter((_, j) => j !== i) })}
              >
                <I.Close />
              </IconButton>
            </div>
          ))}
          <div>
            <Button
              tone="quiet"
              disabled={v.sections.length >= 12}
              onClick={() => setV({ ...v, sections: [...v.sections, { title: "", kind: "point", ask: "" }] })}
            >
              <I.Plus size={15} /> Add section
            </Button>
          </div>
        </div>
        <Labelled label="Guidance for the whole summary" hint="Tone, length, what to leave out.">
          {(id) => (
            <textarea
              id={id}
              className="field"
              rows={2}
              maxLength={1000}
              value={v.guidance}
              onChange={(e) => setV({ ...v, guidance: e.target.value })}
            />
          )}
        </Labelled>
        {error !== null && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
