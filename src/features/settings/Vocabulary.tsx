// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { useState } from "react";
import { Button, ErrorNote, IconButton } from "@/components/ui/core";
import { Trash } from "@/components/ui/icons";
import { attempt } from "@/lib/actions";
import { ipc, type Term } from "@/lib/ipc";
import { refresh, useTerms } from "@/lib/queries";
import { Intro } from "./SettingsPage";

const save = (t: Term) =>
  attempt(async () => {
    try {
      await ipc.saveTerm(t);
    } finally {
      await refresh("terms");
    }
  });

function Line({ t }: { t: Term }) {
  return (
    <div className="grid grid-cols-[1fr_1.4fr_28px] items-center gap-2 border-edge border-b py-1.5">
      <input
        className="field"
        aria-label="Term"
        defaultValue={t.term}
        maxLength={80}
        onBlur={(e) => {
          const term = e.target.value.trim();
          if (term && term !== t.term) save({ ...t, term });
          else e.target.value = t.term;
        }}
      />
      <input
        className="field"
        aria-label={`${t.term} is misheard as`}
        defaultValue={t.hears}
        maxLength={300}
        onBlur={(e) => e.target.value.trim() !== t.hears && save({ ...t, hears: e.target.value.trim() })}
      />
      <IconButton
        label={`Delete ${t.term}`}
        onClick={() =>
          attempt(async () => {
            await ipc.deleteTerm(t.id);
            await refresh("terms");
          })
        }
      >
        <Trash />
      </IconButton>
    </div>
  );
}

export function Vocabulary() {
  const { data, error, refetch } = useTerms();
  const [term, setTerm] = useState("");
  const [hears, setHears] = useState("");
  return (
    <>
      <Intro>
        Names, products and jargon that should be spelled your way. Minutelark listens for them, and corrects
        the misheard versions you list. Applies to new transcripts.
      </Intro>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      <div className="grid grid-cols-[1fr_1.4fr_28px] gap-2 pb-1 font-medium">
        <span>Spelled like this</span>
        <span>Often misheard as (separate with commas)</span>
      </div>
      {data?.map((t) => (
        <Line key={`${t.id}${t.term}${t.hears}`} t={t} />
      ))}
      <form
        className="grid grid-cols-[1fr_1.4fr_auto] gap-2 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!term.trim()) return;
          save({ id: "", term: term.trim(), hears: hears.trim() });
          setTerm("");
          setHears("");
          e.currentTarget.querySelector("input")?.focus();
        }}
      >
        <input
          className="field"
          aria-label="New term"
          placeholder="Hartwell"
          value={term}
          maxLength={80}
          onChange={(e) => setTerm(e.target.value)}
        />
        <input
          className="field"
          aria-label="New term is misheard as"
          placeholder="heart well, hard well"
          value={hears}
          maxLength={300}
          onChange={(e) => setHears(e.target.value)}
        />
        <Button type="submit" tone="primary" disabled={!term.trim()}>
          Add term
        </Button>
      </form>
    </>
  );
}
