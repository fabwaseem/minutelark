// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, ErrorNote, Labelled, Select, say } from "@/components/ui/core";
import { Outside } from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import { type AiConfig, ipc, type Provider, type Settings, toError } from "@/lib/ipc";
import { vault } from "@/lib/platform";
import { client, refresh, saveSettings } from "@/lib/queries";
import { Intro } from "./SettingsPage";

const PROVIDERS: { id: Provider | "off"; name: string; about: string }[] = [
  { id: "off", name: "Off", about: "No AI. Recording, transcripts, notes, search and export all work." },
  {
    id: "ollama",
    name: "Ollama, on this computer",
    about: "Free and private. At its usual address, the transcript never leaves this PC.",
  },
  {
    id: "anthropic",
    name: "Anthropic, with your API key",
    about: "Sends the transcript to api.anthropic.com.",
  },
  { id: "openai", name: "OpenAI, with your API key", about: "Sends the transcript to api.openai.com." },
  {
    id: "compatible",
    name: "Another server",
    about: "Any server that speaks the OpenAI chat format, such as LM Studio or vLLM.",
  },
];
/** Offered first where the provider has it; the person can pick another. */
const PREFERRED: Partial<Record<Provider, string>> = { anthropic: "claude-opus-5-6" };

export function Ai({ s }: { s: Settings }) {
  const provider = s.ai?.provider ?? "off";
  const pick = (id: Provider | "off") =>
    attempt(() => saveSettings({ ai: id === "off" ? null : { provider: id, model: "", baseUrl: "" } }));
  return (
    <>
      <Intro>
        AI drafts summaries, decisions and action items, each linked to the line it came from. It runs only
        when you press Summarise.
      </Intro>
      <div role="radiogroup" aria-label="AI provider" className="grid gap-1">
        {PROVIDERS.map((p) => (
          <label
            key={p.id}
            className="flex items-start gap-2.5 rounded-ctl border border-edge px-3 py-2 has-[:checked]:border-blue has-[:checked]:bg-blue-wash"
          >
            <input
              type="radio"
              name="provider"
              checked={provider === p.id}
              onChange={() => pick(p.id)}
              className="mt-[3px] accent-[var(--blue)]"
            />
            <span>
              <span className="block font-medium">{p.name}</span>
              <span className="text-pencil">{p.about}</span>
            </span>
          </label>
        ))}
      </div>
      {s.ai && <Connection key={s.ai.provider} ai={s.ai} />}
    </>
  );
}

function Connection({ ai }: { ai: AiConfig }) {
  const { provider } = ai;
  const needsKey = provider === "anthropic" || provider === "openai";
  const hasKey = useQuery({ queryKey: ["ai-key", provider], queryFn: () => ipc.hasAiKey(provider) });
  const [key, setKey] = useState("");
  const [url, setUrl] = useState(ai.baseUrl);
  const [saveError, setSaveError] = useState<unknown>(null);
  const ready = (!needsKey || hasKey.data === true) && (provider !== "compatible" || !!ai.baseUrl);
  const models = useQuery({
    queryKey: ["ai-models", provider, ai.baseUrl, hasKey.data],
    queryFn: async () => {
      const list = await ipc.aiModels(ai);
      const want = PREFERRED[provider];
      const first = want && list.includes(want) ? want : list[0];
      if (!ai.model && first) await saveSettings({ ai: { ...ai, model: first } });
      return list;
    },
    enabled: ready,
    staleTime: 0,
    gcTime: 0,
  });
  const saveKey = async (value: string) => {
    setSaveError(null);
    try {
      await ipc.setAiKey(provider, value);
      setKey("");
      await refresh("ai-key");
      say(value ? `Key saved in ${vault}.` : "Key removed.");
    } catch (e) {
      setSaveError(e);
    }
  };
  const saveUrl = async () => {
    setSaveError(null);
    try {
      await saveSettings({ ai: { ...ai, baseUrl: url.trim() } });
      await client.invalidateQueries({ queryKey: ["ai-models"] });
    } catch (e) {
      setSaveError(e);
    }
  };
  return (
    <div className="mt-6 grid max-w-[560px] gap-4">
      {(provider === "ollama" || provider === "compatible") && (
        <Labelled
          label="Server address"
          hint={
            provider === "ollama"
              ? "Leave empty for Ollama's usual address."
              : "Unencrypted http is only allowed on your own network."
          }
        >
          {(id) => (
            <div className="flex gap-2">
              <input
                id={id}
                className="field"
                value={url}
                placeholder={provider === "ollama" ? "http://127.0.0.1:11434" : "http://localhost:1234"}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void saveUrl()}
              />
              <Button disabled={url.trim() === ai.baseUrl} onClick={() => void saveUrl()}>
                Save
              </Button>
            </div>
          )}
        </Labelled>
      )}
      {provider !== "ollama" && (
        <Labelled
          label={needsKey ? "API key" : "API key, if the server needs one"}
          hint={`Kept in ${vault}, never in a file or a log. Your provider bills you for use.`}
        >
          {(id) => (
            <div className="flex gap-2">
              <input
                id={id}
                type="password"
                autoComplete="off"
                className="field"
                value={key}
                placeholder={hasKey.data ? "A key is saved. Paste a new one to replace it" : "Paste your key"}
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && key.trim() && void saveKey(key)}
              />
              <Button disabled={!key.trim()} onClick={() => void saveKey(key)}>
                Save
              </Button>
              {hasKey.data && (
                <Button tone="danger" onClick={() => void saveKey("")}>
                  Remove
                </Button>
              )}
            </div>
          )}
        </Labelled>
      )}
      {saveError !== null && <ErrorNote error={saveError} />}
      {hasKey.error && <ErrorNote error={hasKey.error} />}
      {ready && (
        <div className="grid gap-1">
          <span className="font-medium">Model</span>
          {models.error ? (
            <ErrorNote error={models.error} onRetry={() => void models.refetch()}>
              {provider === "ollama" && toError(models.error).code === "ai_offline" && (
                <Button onClick={() => attempt(() => ipc.open("ollama"))}>
                  Get Ollama <Outside size={13} />
                </Button>
              )}
            </ErrorNote>
          ) : models.isFetching && !models.data ? (
            <p className="text-pencil">Connecting…</p>
          ) : models.data?.length ? (
            <Select
              label="AI model"
              value={ai.model}
              onChange={(model) => attempt(() => saveSettings({ ai: { ...ai, model } }))}
              options={[...new Set([...(ai.model ? [ai.model] : []), ...models.data])].map((m) => ({
                value: m,
                label: m,
              }))}
            />
          ) : (
            <p className="text-pencil">
              {provider === "ollama"
                ? "Ollama is running but has no models. In a terminal, run “ollama pull” with a model name, then come back."
                : "The server is reachable but lists no models."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
