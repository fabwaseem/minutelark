// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Typed access to the Rust side. Types mirror the structs in src-tauri/src. */

import { Channel, invoke } from "@tauri-apps/api/core";
import { full } from "./platform";

export interface AppError {
  code: string;
  message: string;
  hint: string;
}

export type Source = "recorded" | "imported" | "sample";
export type Transcript = "none" | "draft" | "final" | "failed";
export type PointKind = "point" | "decision" | "action";

export interface Meeting {
  id: string;
  title: string;
  startedAt: number;
  durationMs: number;
  folderId: string | null;
  templateId: string | null;
  source: Source;
  phase: "recording" | "ready";
  transcript: Transcript;
  audio: "none" | "present" | "deleted";
  language: string | null;
  model: string | null;
  recovered: boolean;
  keep: boolean;
  trashedAt: number | null;
  /** People on the far side, if the user said how many. */
  voices: number | null;
}
export interface MeetingRow extends Meeting {
  excerpt: string;
  people: string[];
  tags: string[];
  openActions: number;
}
export interface Speaker {
  id: string;
  track: number | null;
  name: string;
}
/** t text, s start ms, e end ms, p confidence (absent means certain). */
export interface Word {
  t: string;
  s: number;
  e: number;
  p?: number;
}
export interface Line {
  id: string;
  speakerId: string;
  startMs: number;
  endMs: number;
  text: string;
  words: Word[];
  edited: boolean;
}
export interface Note {
  id: string;
  atMs: number;
  text: string;
}
export interface Point {
  id: string;
  section: string;
  kind: PointKind;
  text: string;
  owner: string | null;
  done: boolean;
  /** YYYY-MM-DD */
  due: string | null;
  lineIds: string[];
}
export interface FullMeeting {
  meeting: Meeting;
  speakers: Speaker[];
  lines: Line[];
  notes: Note[];
  points: Point[];
  people: string[];
  tags: string[];
}
export interface Filter {
  folderId?: string;
  person?: string;
  tag?: string;
  trashed?: boolean;
}
export interface Named {
  id: string;
  name: string;
  count: number;
}
export interface Shelf {
  folders: Named[];
  people: Named[];
  tags: Named[];
  total: number;
  trashed: number;
  openActions: number;
}
/** An action item, with the meeting it came from. */
export interface Action {
  point: Point;
  meetingId: string;
  title: string;
  startedAt: number;
}
export type With = { kind: "folder"; id: string } | { kind: "person"; name: string };
/** Something said in a meeting, from the running account with a client. */
export interface Entry {
  point: Point;
  side: "mine" | "theirs" | "question" | "decision" | "figure";
  meetingId: string;
  title: string;
  startedAt: number;
  startMs: number | null;
  endMs: number | null;
  audio: boolean;
}
export interface Account {
  entries: Entry[];
  meetings: number;
  firstAt: number | null;
  lastAt: number | null;
}
export interface Hit {
  kind: "title" | "line" | "note" | "point";
  reference: string;
  snippet: string;
  atMs: number | null;
}
export interface HitGroup {
  meetingId: string;
  title: string;
  startedAt: number;
  hits: Hit[];
}
export interface Patch {
  put: Line[];
  delete: string[];
}
export type Edit =
  | { kind: "text"; lineId: string; text: string }
  | { kind: "speaker"; lineIds: string[]; speakerId: string }
  | { kind: "split"; lineId: string; word: number }
  | { kind: "mergeUp"; lineId: string }
  | { kind: "delete"; lineIds: string[] }
  | { kind: "replace"; find: string; with: string; matchCase: boolean; wholeWord: boolean };

export type TrackState = "connecting" | "live" | "reconnecting" | "off";
export interface RecordingStatus {
  meetingId: string;
  title: string;
  startedAt: number;
  elapsedMs: number;
  paused: boolean;
  liveDraft: boolean;
  tracks: [TrackState, TrackState];
}
export interface StartOptions {
  title: string;
  folderId: string | null;
  templateId: string | null;
  mic: boolean;
  system: boolean;
  micId: string | null;
  consent: boolean;
}
export interface InputDevice {
  id: string;
  name: string;
  default: boolean;
}
export interface Job {
  meetingId: string;
  kind: "import" | "transcribe" | "voices";
  progress: number | null;
}
export type AppEvent =
  | { type: "recording"; status: RecordingStatus | null }
  | { type: "level"; track: number; peak: number }
  | { type: "track"; track: number; state: TrackState; message: string | null }
  | { type: "draft"; meetingId: string; lines: Line[] }
  | { type: "notice"; message: string }
  | { type: "problem"; error: AppError }
  | { type: "jobs"; jobs: Job[] }
  | {
      type: "download";
      model: string;
      done: number;
      total: number;
      state: "running" | "done" | "failed";
      error: AppError | null;
    }
  | { type: "changed"; meetingId: string | null }
  | { type: "confirmClose" };

export interface ModelRow {
  id: string;
  name: string;
  file: string;
  bytes: number;
  sha256: string;
  englishOnly: boolean;
  about: string;
  installed: boolean;
  downloading: boolean;
  /** Bytes kept from a download that was stopped. */
  partial: number;
}
export interface Models {
  models: ModelRow[];
  draft: string | null;
  accurate: string | null;
  source: string;
  cpuSupported: boolean;
  /** Meetings that will be transcribed once a model is installed. */
  waiting: string[];
}
export type Provider = "ollama" | "anthropic" | "openai" | "compatible";
export interface AiConfig {
  provider: Provider;
  model: string;
  baseUrl: string;
}
export interface Settings {
  theme: "system" | "light" | "dark";
  language: string;
  draftModel: string | null;
  finalModel: string | null;
  micId: string | null;
  recordMic: boolean;
  recordSystem: boolean;
  autoTranscribe: boolean;
  tellApart: boolean;
  findPromises: boolean;
  consentText: string;
  templateId: string;
  ai: AiConfig | null;
  textSize: number;
  onboarded: boolean;
}
export interface Section {
  title: string;
  kind: PointKind;
  ask: string;
}
export interface Template {
  id: string;
  name: string;
  sections: Section[];
  guidance: string;
  builtin: boolean;
}
export interface Term {
  id: string;
  term: string;
  hears: string;
}
export interface Rule {
  id: string;
  what: "audio" | "meeting";
  days: number;
  folderId: string | null;
}
export interface Due {
  meetingId: string;
  title: string;
  startedAt: number;
  what: "audio" | "meeting";
}
export interface Info {
  version: string;
  dataDir: string;
  dataBytes: number;
  freeBytes: number | null;
  updatesEnabled: boolean;
  fixtures: boolean;
}
export type ExportFormat = "markdown" | "docx" | "srt" | "pdf";
export interface Parts {
  summary: boolean;
  notes: boolean;
  transcript: boolean;
}
export type Place = "author" | "notices" | "source" | "ollama" | "micPrivacy" | "dataFolder";

export function toError(e: unknown): AppError {
  if (e && typeof e === "object" && "message" in e && "hint" in e) return e as AppError;
  return { code: "unexpected", message: "Something went wrong.", hint: String(e) };
}

const call = <T>(name: string, args?: Record<string, unknown>) =>
  invoke<T>(name, args).catch((e: unknown) => {
    throw toError(e);
  });

export const newId = () => crypto.randomUUID().replaceAll("-", "");

export const ipc = {
  connect(onEvent: (e: AppEvent) => void) {
    const channel = new Channel<AppEvent>();
    channel.onmessage = onEvent;
    return call<void>("connect", { channel });
  },
  meetings: (filter: Filter) => call<MeetingRow[]>("list_meetings", { filter }),
  meeting: (id: string) => call<FullMeeting>("get_meeting", { id }),
  patchMeeting: (
    id: string,
    patch: Partial<Pick<Meeting, "title" | "folderId" | "templateId" | "keep" | "startedAt">>,
  ) => call<void>("patch_meeting", { id, patch }),
  setPeople: (id: string, names: string[]) => call<void>("set_people", { id, names }),
  setTags: (id: string, names: string[]) => call<void>("set_tags", { id, names }),
  trash: (id: string, trashed: boolean) => call<void>("trash_meeting", { id, trashed }),
  deleteForever: (id: string) => call<void>("delete_meeting", { id }),
  deleteAudio: (id: string) => call<void>("delete_audio", { id }),
  shelf: () => call<Shelf>("get_shelf"),
  account: (of: With) => call<Account>("get_account", { with: of }),
  findPromises: (id: string) => call<{ previous: Point[]; title: string | null }>("find_promises", { id }),
  actions: () => call<Action[]>("list_actions"),
  saveFolder: (id: string | null, name: string) => call<string>("save_folder", { id, name }),
  deleteFolder: (id: string) => call<void>("delete_folder", { id }),
  search: (query: string) => call<HitGroup[]>("search", { query }),
  edit: (id: string, edit: Edit) => call<{ undo: Patch; changed: number }>("edit_transcript", { id, edit }),
  applyPatch: (id: string, patch: Patch) => call<Patch>("apply_patch", { id, patch }),
  renameSpeaker: (id: string, name: string) => call<string>("rename_speaker", { id, name }),
  addSpeaker: (meetingId: string, name: string) => call<string>("add_speaker", { meetingId, name }),
  saveNote: (meetingId: string, note: Note) => call<void>("save_note", { meetingId, note }),
  deleteNote: (id: string) => call<void>("delete_note", { id }),
  savePoint: (meetingId: string, point: Point) => call<void>("save_point", { meetingId, point }),
  deletePoint: (id: string) => call<void>("delete_point", { id }),
  addSample: () => call<string>("add_sample"),
  peaks: (id: string, buckets: number) =>
    call<ArrayBuffer>("get_peaks", { id, buckets }).then((b) => new Uint8Array(b)),
  microphones: () => call<InputDevice[]>("list_microphones"),
  start: (options: StartOptions) => call<RecordingStatus>("start_recording", { options }),
  setPaused: (paused: boolean) => call<RecordingStatus>("set_paused", { paused }),
  stop: () => call<string>("stop_recording"),
  stopAndClose: () => call<void>("stop_and_close"),
  models: () => call<Models>("list_models"),
  downloadModel: (id: string) => call<void>("download_model", { id }),
  cancelDownload: () => call<void>("cancel_download"),
  addModelFile: () => call<string | null>("add_model_file"),
  deleteModel: (id: string) => call<void>("delete_model", { id }),
  transcribeLater: (id: string) => call<void>("transcribe_later", { id }),
  transcribe: (id: string) => call<void>("transcribe", { id }),
  tellVoicesApart: (id: string, count: number | null) => call<void>("tell_voices_apart", { id, count }),
  cancelJob: (id: string) => call<void>("cancel_job", { id }),
  terms: () => call<Term[]>("list_terms"),
  saveTerm: (term: Term) => call<string>("save_term", { term }),
  deleteTerm: (id: string) => call<void>("delete_term", { id }),
  importMedia: (folderId: string | null) => call<string[]>("import_media", { folderId }),
  exportMeeting: (id: string, format: ExportFormat, parts: Parts) =>
    call<string | null>("export_meeting", { id, format, parts }),
  exportAll: (withAudio: boolean) => call<string | null>("export_all", { withAudio }),
  moveLibrary: () => call<string | null>("move_library"),
  hasAiKey: (provider: Provider) => call<boolean>("has_ai_key", { provider }),
  setAiKey: (provider: Provider, key: string) => call<void>("set_ai_key", { provider, key }),
  aiModels: (config: AiConfig) => call<string[]>("list_ai_models", { config }),
  summarise: (id: string, templateId: string) =>
    call<{ previous: Point[]; title: string | null }>("summarise", { id, templateId }),
  cancelSummary: () => call<void>("cancel_summary"),
  restorePoints: (id: string, points: Point[]) => call<void>("restore_points", { id, points }),
  templates: () => call<Template[]>("list_templates"),
  saveTemplate: (template: Template) => call<string>("save_template", { template }),
  deleteTemplate: (id: string) => call<void>("delete_template", { id }),
  settings: () => call<Settings>("get_settings"),
  saveSettings: (settings: Settings) => call<void>("save_settings", { settings }),
  info: () => call<Info>("get_info"),
  checkUpdate: () => call<string | null>("check_update"),
  restart: () => call<void>("restart"),
  open: (place: Place) => call<void>("open_place", { place }),
  rules: () => call<Rule[]>("list_rules"),
  previewRules: (rules: Rule[]) => call<Due[]>("preview_rules", { rules }),
  saveRules: (rules: Rule[]) => call<number>("save_rules", { rules }),
  placeMaxButton: (rect: { x: number; y: number; width: number; height: number }) =>
    call<void>("place_max_button", { rect }),
  recordingBadge: (on: boolean) => call<void>("set_recording_badge", { on }),
};

/** One virtual WAV of the chosen tracks. Bit 1 is You, bit 2 is Others. */
export const audioUrl = (id: string, mask: number) =>
  `${full ? "http://mlaudio.localhost" : "mlaudio://localhost"}/${id}/${mask}`;
