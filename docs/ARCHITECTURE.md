# Architecture

Minutelark is a Tauri 2 app: a Rust program that owns the audio, the files and the database, and a React page that shows them. The page has no access to files, programs or the network. It can only call the commands in `src-tauri/src/commands`.

```
microphone ─┐                       ┌─ live draft ──► page
            ├─► recorder ─► WAV ────┤
call sound ─┘   (one clock)         └─ after stopping: Whisper ─► voices ─► promises ─► SQLite
```

## Rust, in `src-tauri/src`

| Folder | What it holds |
|---|---|
| `core/audio` | Recorder, clock alignment, resampling, WAV files, import, speech detection |
| `core/speech` | whisper.cpp, cutting speech into pieces, building lines, telling voices apart |
| `core/promises.rs` | The rules that find promises, decisions, questions, figures and due dates |
| `core/ai.rs` | Optional summaries. Points without real lines behind them are dropped |
| `core/models.rs` | The list of speech models with addresses, sizes and checksums |
| `core/export.rs` | Word, Markdown, SRT, and the page that becomes a PDF |
| `db` | SQLite: library, edits, search, the account with a client |
| `app` | What ties it together: sessions, the queue of transcriptions, housekeeping, audio for the player |
| `platform` | Everything that differs between systems |
| `commands` | What the page may ask for |

## The page, in `src`

| Folder | What it holds |
|---|---|
| `features` | One folder for each part of the window |
| `components/ui` | Buttons, dialogs, menus |
| `lib` | Typed commands (`ipc.ts`), playback, shortcuts, comparing figures between calls (`changes.ts`), system differences (`platform.ts`) |
| `styles/tokens.css` | Colours and type, explained in [DESIGN.md](../DESIGN.md) |

## Decisions worth knowing

- **One clock for both tracks.** Every block of sound carries the time it was captured. Gaps are filled and drift is corrected, so the tracks stay aligned over hours.
- **Audio goes to the disk first.** It is forced out every two seconds. At start-up, unfinished recordings are repaired and kept.
- **The libraries that tell voices apart are loaded by full path** while running. Windows has an older library of the same name, which must not be used.
- **whisper.cpp is vendored** through `whisper-rs-sys` in `src-tauri/vendor`, so that a build needs no LLVM. Its build script also turns on optimisation for Visual C++.
- **Only the processor is used.** Builds for graphics cards would differ for each maker.
- **The window is opened by hand** in `lib.rs`. After a crash, the old web view can take a few seconds to close, and Windows refuses a new one until then.

## Differences between systems

Only Windows is supported. The code for the others is a start and has never been run.

| | Windows | Linux and macOS |
|---|---|---|
| Microphone | WASAPI | cpal (ALSA, Core Audio) |
| Sound of a call | WASAPI process loopback, without Minutelark's own sound | Not yet |
| WMA and WMV | Media Foundation | Not supported |
| PDF | WebView2 | Not yet |
| Keys | Credential Manager | Secret Service, Keychain |

On Linux, WebKitGTK cannot play from the app's own address, so `player.ts` reads the whole recording first and plays it from memory.
