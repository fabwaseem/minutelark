# Development

## Tools

- Node.js 24 and pnpm
- Rust 1.95 or newer
- CMake and a C++ compiler (Visual Studio Build Tools on Windows, Xcode tools on macOS)
- The [system libraries for Tauri](https://v2.tauri.app/start/prerequisites/). On Linux also `libasound2-dev`
- Python 3 for the notices and some test data

```sh
pnpm install
pnpm voices
pnpm tauri dev
```

`pnpm voices` puts about 60 MB in `src-tauri/voices`: sherpa-onnx, ONNX Runtime and two models, each with a fixed address and SHA-256. They are not in the repository.

**Development builds do not open your microphone.** They play `you.wav` and `others.wav` from the folder in `MINUTELARK_FIXTURE_DIR`, so that tests can never record a real conversation.

| Variable | Builds | Effect |
|---|---|---|
| `MINUTELARK_DATA_DIR` | all | Use another data folder |
| `MINUTELARK_LOG` | all | Log filter, such as `minutelark_lib=debug` |
| `MINUTELARK_FIXTURE_DIR` | debug | Folder with invented audio |
| `MINUTELARK_DIALOG_DIR` | debug | Answers file dialogs from this folder |
| `MINUTELARK_ALLOW_DEVICES` | debug | Set to `1` to use real devices |

## Checks

| Check | Command |
|---|---|
| Headers, types, lint, unit tests | `pnpm headers`, `pnpm typecheck`, `pnpm lint`, `pnpm test` |
| Rust | `cargo clippy --all-targets -- -D warnings` and `cargo test` in `src-tauri` |

Tests that need test data skip themselves when it is missing.

### The real app (Windows)

Make an invented meeting with the voices built into Windows:

```powershell
powershell -File scripts/make-fixtures.ps1
```

Then build the app with its page inside, and run the tests in its real window:

```powershell
pnpm build
cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
$env:EMBEDDED = 1; pnpm e2e
```

More data for more tests: `scripts/make-formats.sh` (needs ffmpeg) for media files, `scripts/make-long.py` for a two-hour meeting and big libraries. `DOWNLOAD=1` allows tests to download a 60 MB speech model. `MINUTELARK_TEST_MODEL` names a model file for the speech tests. `SHOTS=1` takes screenshots into `.fixtures/screenshots`.

`cargo test --test capture -- --ignored` tries the real Windows capture path. It plays an almost silent tone and records only its own process.

### On real speech

`cargo test --test voices` and `--test promises -- --nocapture` measure quality on published meetings, such as the [AMI corpus](https://groups.inf.ed.ac.uk/ami/corpus/) (CC BY 4.0). Name the folders in `MINUTELARK_AMI` and `MINUTELARK_TALK`. Such files stay in `.fixtures`, which git ignores. Never add a recording of real people to the repository.

## After changing dependencies

`pnpm notices` rebuilds the list of third-party licences for all systems. It stops if one does not fit AGPL-3.0.

## Installers

`pnpm tauri build` makes the installers for the system it runs on. `node scripts/measure-release.mjs` measures start time and memory of a Windows release. Release builds open real devices, so that script never starts a recording.
