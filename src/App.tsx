// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import { Tooltip } from "@base-ui/react/tooltip";
import { Component, type ReactNode, useEffect, useLayoutEffect } from "react";
import { Button, complain, ErrorNote, Splitter } from "./components/ui/core";
import { AccountPage } from "./features/account/AccountPage";
import { MeetingList } from "./features/library/MeetingList";
import { Sidebar } from "./features/library/Sidebar";
import { MeetingPage } from "./features/meeting/MeetingPage";
import { StartSheet } from "./features/recording/StartSheet";
import { SettingsPage } from "./features/settings/SettingsPage";
import { CloseWarning } from "./features/shell/CloseWarning";
import { Palette } from "./features/shell/Palette";
import { Shortcuts } from "./features/shell/Shortcuts";
import { TitleBar } from "./features/shell/TitleBar";
import { handle } from "./lib/events";
import { ipc } from "./lib/ipc";
import { onKey } from "./lib/keys";
import { useSettings } from "./lib/queries";
import { useNarrow, useUi, useView } from "./lib/ui";

function useTheme() {
  const { data } = useSettings();
  const theme = data?.theme ?? "system";
  const size = data?.textSize ?? 15.5;
  useEffect(() => {
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const on = theme === "dark" || (theme === "system" && dark.matches);
      document.documentElement.dataset.theme = on ? "dark" : "light";
    };
    apply();
    dark.addEventListener("change", apply);
    return () => dark.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.style.setProperty("--reading", `${size}px`);
  }, [size]);
}

/** Keeps a drawing fault in one pane from taking down a running recording. */
class Guard extends Component<{ children: ReactNode; name: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex-1 p-6">
        <ErrorNote
          error={{
            code: "ui",
            message: `${this.props.name} could not be shown.`,
            hint: `Your data is safe, and a running recording continues. ${this.state.error.message}`,
          }}
        >
          <Button onClick={() => this.setState({ error: null })}>Show it again</Button>
        </ErrorNote>
      </div>
    );
  }
}

export function App() {
  const settings = useUi((s) => s.settings);
  const view = useView();
  const narrow = useNarrow();
  const drawer = useUi((s) => s.drawer);
  // With nothing open there would be nothing left to look at.
  const page = view.meetingId || view.account;
  const library = narrow ? !page && !settings : view.showLibrary || !page;
  useTheme();
  // Before the first paint, so no early key press is lost.
  useLayoutEffect(() => {
    ipc.connect(handle).catch(complain);
    window.addEventListener("keydown", onKey);
    // The browser's own menu has Reload in it.
    const noMenu = (e: MouseEvent) => {
      if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement))
        e.preventDefault();
    };
    window.addEventListener("contextmenu", noMenu);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("contextmenu", noMenu);
    };
  }, []);
  return (
    <Tooltip.Provider delay={500}>
      <div className="flex h-full flex-col">
        <TitleBar />
        <div className="relative flex min-h-0 flex-1">
          {narrow && drawer && !library && (
            <>
              <button
                type="button"
                aria-label="Close the meeting list"
                tabIndex={-1}
                onClick={() => useUi.setState({ drawer: false })}
                className="absolute inset-0 z-30 bg-[rgb(10_16_24/0.35)]"
              />
              <div className="arrive absolute inset-y-0 left-0 z-30 flex shadow-float">
                <Guard name="The sidebar">
                  <Sidebar />
                </Guard>
                <Guard name="The meeting list">
                  <MeetingList />
                </Guard>
              </div>
            </>
          )}
          {library && (
            <>
              <Guard name="The sidebar">
                <Sidebar />
              </Guard>
              <Splitter
                label="Sidebar width"
                side="left"
                value={view.sidebar}
                min={160}
                max={320}
                onChange={(sidebar) => useView.setState({ sidebar })}
              />
            </>
          )}
          {settings ? (
            <Guard name="Settings">
              <SettingsPage page={settings} />
            </Guard>
          ) : (
            <>
              {library && (
                <>
                  <Guard name="The meeting list">
                    <MeetingList />
                  </Guard>
                  <Splitter
                    label="Meeting list width"
                    side="left"
                    value={view.list}
                    min={220}
                    max={460}
                    onChange={(list) => useView.setState({ list })}
                  />
                </>
              )}
              {view.account ? (
                <Guard name="This account" key={JSON.stringify(view.account)}>
                  <AccountPage of={view.account} />
                </Guard>
              ) : (
                <Guard name="This meeting" key={view.meetingId}>
                  <MeetingPage />
                </Guard>
              )}
            </>
          )}
        </div>
      </div>
      <StartSheet />
      <Palette />
      <Shortcuts />
      <CloseWarning />
    </Tooltip.Provider>
  );
}
