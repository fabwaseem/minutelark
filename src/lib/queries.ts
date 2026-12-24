// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { QueryClient, useQuery } from "@tanstack/react-query";
import { type FullMeeting, ipc, type Settings, type With } from "./ipc";
import { type Shelf, useView } from "./ui";

/** Data only changes through this app, and changes are announced. */
export const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      // Everything is asked of this computer. The default waits for a connection.
      networkMode: "always",
    },
    mutations: { networkMode: "always" },
  },
});

const shelfFilter = (s: Shelf) =>
  s.kind === "folder"
    ? { folderId: s.id }
    : s.kind === "person"
      ? { person: s.name }
      : s.kind === "tag"
        ? { tag: s.name }
        : { trashed: s.kind === "trash" };

export function useMeetings() {
  const shelf = useView((v) => v.shelf);
  return useQuery({ queryKey: ["meetings", shelf], queryFn: () => ipc.meetings(shelfFilter(shelf)) });
}
export const useAllMeetings = () =>
  useQuery({ queryKey: ["meetings", { kind: "all" }], queryFn: () => ipc.meetings({}) });
export const useMeeting = (id: string | null) =>
  useQuery({ queryKey: ["meeting", id], queryFn: () => ipc.meeting(id as string), enabled: !!id });
export const useShelf = () => useQuery({ queryKey: ["shelf"], queryFn: ipc.shelf });
export const useActions = (on: boolean) =>
  useQuery({ queryKey: ["actions"], queryFn: ipc.actions, enabled: on });
export const useAccount = (of: With | null) =>
  useQuery({ queryKey: ["account", of], queryFn: () => ipc.account(of as With), enabled: !!of });
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: ipc.settings });
export const useModels = () => useQuery({ queryKey: ["models"], queryFn: ipc.models });
export const useTemplates = () => useQuery({ queryKey: ["templates"], queryFn: ipc.templates });
export const useTerms = () => useQuery({ queryKey: ["terms"], queryFn: ipc.terms });
export const useRules = () => useQuery({ queryKey: ["rules"], queryFn: ipc.rules });
export const useInfo = () => useQuery({ queryKey: ["info"], queryFn: ipc.info, staleTime: 0 });
export const useMicrophones = () =>
  useQuery({ queryKey: ["microphones"], queryFn: ipc.microphones, staleTime: 0 });

/**
 * Asks again. A first load that is still under way started before the change,
 * and the client would let it finish and keep its old answer, so stop it first.
 */
async function again(queryKey: string[]) {
  const loading = client
    .getQueryCache()
    .findAll({ queryKey })
    .some((q) => q.state.data === undefined && q.state.fetchStatus === "fetching");
  if (loading) await client.cancelQueries({ queryKey });
  await client.invalidateQueries({ queryKey });
}
export const refresh = (...keys: string[]) => Promise.all(keys.map((k) => again([k])));
/** After anything that shows in the sidebar or the list. */
export const refreshLibrary = () => refresh("meetings", "shelf", "search", "actions", "account");
export const refreshMeeting = (id: string) => Promise.all([again(["meeting", id]), refreshLibrary()]);

/** Shows a change at once; the refetch that follows is the truth. */
export function patchCache(id: string, f: (m: FullMeeting) => FullMeeting) {
  client.setQueryData<FullMeeting>(["meeting", id], (m) => m && f(m));
}

export async function saveSettings(patch: Partial<Settings>) {
  const now = client.getQueryData<Settings>(["settings"]) ?? (await ipc.settings());
  const next = { ...now, ...patch };
  client.setQueryData(["settings"], next);
  try {
    await ipc.saveSettings(next);
    await refresh("models");
  } catch (e) {
    client.setQueryData(["settings"], now);
    throw e;
  }
}
