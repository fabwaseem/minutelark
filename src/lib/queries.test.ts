// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { QueryObserver } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { client, refresh } from "./queries";

it("a change during the first load is not lost", async () => {
  let answer = "before";
  const release: (() => void)[] = [];
  const watch = new QueryObserver(client, {
    queryKey: ["race"],
    queryFn: () => {
      const seen = answer;
      return new Promise<string>((r) => release.push(() => r(seen)));
    },
  });
  const stop = watch.subscribe(() => {});
  await Promise.resolve();
  expect(release).toHaveLength(1);
  answer = "after";
  const done = refresh("race");
  while (release.length < 2) await new Promise((r) => setTimeout(r, 1));
  for (const r of release) r();
  await done;
  expect(watch.getCurrentResult().data).toBe("after");
  stop();
});
