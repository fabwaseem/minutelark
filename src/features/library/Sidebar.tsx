// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { type ComponentType, useState } from "react";
import { Button, complain, Dialog, ErrorNote, Labelled, Progress, say } from "@/components/ui/core";
import * as I from "@/components/ui/icons";
import { ContextMenu, type Entry } from "@/components/ui/menu";
import { attempt, importMedia, newRecording, stopRecording } from "@/lib/actions";
import { ipc, type Named } from "@/lib/ipc";
import { refreshLibrary, useShelf } from "@/lib/queries";
import { openSettings, type Shelf, useLive, useUi, useView } from "@/lib/ui";
import { useDownload } from "../speech/TranscriptSetup";

const same = (a: Shelf, b: Shelf) => JSON.stringify(a) === JSON.stringify(b);

function Row({
  shelf,
  label,
  count,
  icon: Icon,
}: {
  shelf: Shelf;
  label: string;
  count?: number;
  icon: ComponentType<{ size?: number }>;
}) {
  const on = useView((v) => same(v.shelf, shelf));
  const inSettings = useUi((s) => s.settings !== null);
  return (
    <button
      type="button"
      aria-current={on && !inSettings ? "page" : undefined}
      onClick={() => {
        useView.setState({ shelf });
        useUi.setState({ settings: null, query: "" });
      }}
      className="flex h-7 w-full items-center gap-2 rounded-ctl px-2 text-left hover:bg-hover aria-[current]:bg-press aria-[current]:font-medium"
    >
      <Icon size={15} />
      <span className="flex-1 truncate" title={label.length > 13 ? label : undefined}>
        {label}
      </span>
      {!!count && <span className="text-pencil text-sm">{count}</span>}
    </button>
  );
}

function FolderDialog({ folder, onClose }: { folder: Named | "new"; onClose: () => void }) {
  const isNew = folder === "new";
  const [name, setName] = useState(isNew ? "" : folder.name);
  const [error, setError] = useState<unknown>(null);
  const save = async () => {
    try {
      const id = await ipc.saveFolder(isNew ? null : folder.id, name);
      await refreshLibrary();
      if (isNew) useView.setState({ shelf: { kind: "folder", id } });
      onClose();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      width={380}
      title={isNew ? "New folder" : "Rename folder"}
      footer={
        <Button big tone="primary" disabled={!name.trim()} onClick={save}>
          {isNew ? "Create folder" : "Rename"}
        </Button>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void save();
        }}
      >
        <Labelled label="Name">
          {(id) => (
            <input
              id={id}
              className="field"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Labelled>
        {error !== null && <ErrorNote error={error} />}
      </form>
    </Dialog>
  );
}

function Heading({ children, onAdd, addLabel }: { children: string; onAdd?: () => void; addLabel?: string }) {
  return (
    <div className="mt-3 flex h-6 items-center justify-between pl-2 text-pencil text-sm">
      <h2>{children}</h2>
      {onAdd && (
        <button
          type="button"
          aria-label={addLabel}
          title={addLabel}
          onClick={onAdd}
          className="inline-flex size-6 items-center justify-center rounded-ctl text-ink hover:bg-hover"
        >
          <I.Plus size={14} />
        </button>
      )}
    </div>
  );
}

function DownloadLine() {
  const d = useDownload();
  if (!d) return null;
  const part = d.done / d.model.bytes;
  return (
    <button
      type="button"
      onClick={() => openSettings("speech")}
      className="w-full rounded-ctl px-2 py-1.5 text-left text-pencil text-sm hover:bg-hover"
    >
      Speech model, {Math.floor(part * 100)}%
      <span className="mt-1.5 block">
        <Progress value={part} label="Speech model download" />
      </span>
    </button>
  );
}

export function Sidebar() {
  const width = useView((v) => v.sidebar);
  const recording = useLive((s) => !!s.recording);
  const { data, error, refetch } = useShelf();
  const [folder, setFolder] = useState<Named | "new" | null>(null);
  const folderMenu = (f: Named) => (): Entry[] => [
    { label: "Rename…", icon: I.Pen, run: () => setFolder(f) },
    {
      label: "Delete folder",
      icon: I.Trash,
      danger: true,
      run: () =>
        attempt(async () => {
          await ipc.deleteFolder(f.id);
          useView.setState((v) =>
            same(v.shelf, { kind: "folder", id: f.id }) ? { shelf: { kind: "all" } } : v,
          );
          await refreshLibrary();
          say(`Deleted the folder “${f.name}”. Its meetings are in All meetings.`);
        }),
    },
  ];
  return (
    <nav aria-label="Library" style={{ width }} className="flex shrink-0 flex-col bg-desk">
      <div className="grid gap-1.5 px-2 pt-1 pb-2">
        {recording ? (
          <Button big onClick={stopRecording}>
            <I.Stop size={14} /> Stop recording
          </Button>
        ) : (
          <Button big tone="record" onClick={newRecording}>
            <span className="size-2.5 rounded-full bg-margin" /> New recording
          </Button>
        )}
        <Button onClick={importMedia}>
          <I.Import size={15} /> Import a file
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <Row shelf={{ kind: "all" }} label="All meetings" icon={I.Pad} count={data?.total} />
        <Row shelf={{ kind: "actions" }} label="Action items" icon={I.Tick} count={data?.openActions} />
        <Row shelf={{ kind: "trash" }} label="Trash" icon={I.Trash} count={data?.trashed} />
        {error && <ErrorNote error={error} onRetry={() => refetch().catch(complain)} />}
        <Heading onAdd={() => setFolder("new")} addLabel="New folder">
          Folders
        </Heading>
        {data?.folders.map((f) => (
          <ContextMenu key={f.id} entries={folderMenu(f)}>
            <Row shelf={{ kind: "folder", id: f.id }} label={f.name} icon={I.Folder} count={f.count} />
          </ContextMenu>
        ))}
        {data && !data.folders.length && (
          <p className="px-2 text-pencil text-sm">Group meetings by client or project.</p>
        )}
        {!!data?.people.length && <Heading>People</Heading>}
        {data?.people.map((p) => (
          <Row
            key={p.id}
            shelf={{ kind: "person", name: p.name }}
            label={p.name}
            icon={I.Person}
            count={p.count}
          />
        ))}
        {!!data?.tags.length && <Heading>Tags</Heading>}
        {data?.tags.map((t) => (
          <Row key={t.id} shelf={{ kind: "tag", name: t.name }} label={t.name} icon={I.Tag} count={t.count} />
        ))}
      </div>
      <div className="px-2 pb-2">
        <DownloadLine />
        <button
          type="button"
          onClick={() => openSettings()}
          className="flex h-7 w-full items-center gap-2 rounded-ctl px-2 text-left hover:bg-hover"
        >
          <I.Gear size={15} /> Settings
        </button>
      </div>
      {folder && <FolderDialog folder={folder} onClose={() => setFolder(null)} />}
    </nav>
  );
}
