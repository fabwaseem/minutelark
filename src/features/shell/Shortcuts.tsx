// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { Dialog, Keys } from "@/components/ui/core";
import { SHORTCUTS } from "@/lib/keys";
import { useUi } from "@/lib/ui";

export function Shortcuts() {
  const open = useUi((s) => s.dialog === "shortcuts");
  return (
    <Dialog
      open={open}
      onClose={() => useUi.setState({ dialog: null })}
      title="Keyboard shortcuts"
      width={680}
    >
      <div className="columns-2 gap-8">
        {SHORTCUTS.map((g) => (
          <section key={g.group} className="mb-4 break-inside-avoid">
            <h3 className="mb-1 font-medium text-pencil">{g.group}</h3>
            {g.items.map((s) => (
              <div key={s.keys} className="flex h-7 items-center justify-between border-edge border-b">
                {s.does}
                <Keys of={s.keys} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
