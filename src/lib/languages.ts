// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import type { ModelRow } from "./ipc";

/** Spoken languages Whisper handles well enough to offer by name. */
export const LANGUAGES: [string, string][] = [
  ["en", "English"],
  ["auto", "Detect automatically"],
  ["ar", "Arabic"],
  ["zh", "Chinese"],
  ["cs", "Czech"],
  ["da", "Danish"],
  ["nl", "Dutch"],
  ["fi", "Finnish"],
  ["fr", "French"],
  ["de", "German"],
  ["el", "Greek"],
  ["he", "Hebrew"],
  ["hi", "Hindi"],
  ["hu", "Hungarian"],
  ["id", "Indonesian"],
  ["it", "Italian"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["no", "Norwegian"],
  ["pl", "Polish"],
  ["pt", "Portuguese"],
  ["ro", "Romanian"],
  ["ru", "Russian"],
  ["es", "Spanish"],
  ["sv", "Swedish"],
  ["tr", "Turkish"],
  ["uk", "Ukrainian"],
  ["ur", "Urdu"],
  ["vi", "Vietnamese"],
];

/** The two models worth offering first: accurate, and quick for slower computers. */
export function recommended(models: ModelRow[], language: string) {
  const end = language === "en" ? ".en" : "";
  const get = (id: string) => {
    const m = models.find((x) => x.id === id + end);
    if (!m) throw new Error(`No model ${id + end}`);
    return m;
  };
  return { accurate: get("small"), quick: get("base") };
}
