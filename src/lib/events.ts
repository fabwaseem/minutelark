// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { complain, say } from "@/components/ui/core";
import { plural } from "./format";
import { type AppEvent, ipc } from "./ipc";
import { client, refresh, refreshLibrary, refreshMeeting } from "./queries";
import { levels, useLive, useUi } from "./ui";

export function handle(e: AppEvent) {
  switch (e.type) {
    case "recording": {
      const before = useLive.getState().recording;
      const same = before?.meetingId === e.status?.meetingId;
      useLive.setState((s) => ({
        recording: e.status,
        since: performance.now(),
        drafts: same ? s.drafts : [],
        tracks: e.status
          ? e.status.tracks.map((state, i) => ({
              state,
              message: same ? (s.tracks[i]?.message ?? null) : null,
            }))
          : s.tracks,
      }));
      if (!e.status) levels.fill(0);
      if (!same) {
        ipc.recordingBadge(!!e.status).catch(() => {});
        void refreshLibrary();
      }
      // A window that reconnects mid-meeting picks up the draft so far.
      const id = e.status?.meetingId;
      if (id && !same)
        ipc
          .meeting(id)
          .then((m) =>
            useLive.setState((s) => {
              const seen = new Set(s.drafts.map((l) => l.id));
              return { drafts: [...m.lines.filter((l) => !seen.has(l.id)), ...s.drafts] };
            }),
          )
          .catch(() => {});
      break;
    }
    case "level":
      levels[e.track] = e.peak;
      break;
    case "track":
      useLive.setState((s) => ({
        tracks: s.tracks.map((t, i) => (i === e.track ? { state: e.state, message: e.message } : t)),
      }));
      break;
    case "draft":
      useLive.setState((s) =>
        s.recording?.meetingId === e.meetingId
          ? { drafts: [...s.drafts, ...e.lines].sort((a, b) => a.startMs - b.startMs) }
          : s,
      );
      break;
    case "notice":
      say(e.message);
      break;
    case "problem":
      complain(e.error);
      break;
    case "jobs":
      useLive.setState({ jobs: e.jobs });
      break;
    case "download":
      useLive.setState((s) => ({
        downloads: {
          ...s.downloads,
          [e.model]: { done: e.done, total: e.total, error: e.error, running: e.state === "running" },
        },
      }));
      if (e.state !== "running") void refresh("models");
      if (e.state === "done") {
        const n = useLive.getState().jobs.filter((j) => j.kind === "transcribe").length;
        say(n ? `Speech model ready. Transcribing ${plural(n, "meeting")}.` : "Speech model ready.");
      }
      if (e.error) complain(e.error);
      break;
    case "changed":
      if (e.meetingId) void refreshMeeting(e.meetingId);
      else void refreshLibrary();
      // It may have joined or left the meetings that wait for a speech model.
      void refresh("models");
      void client.invalidateQueries({ queryKey: ["peaks", e.meetingId] });
      break;
    case "confirmClose":
      useUi.setState({ dialog: "close" });
      break;
  }
}
