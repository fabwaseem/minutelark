# Contributing

Small, focused changes are the easiest to accept.

- For a bug, open an issue with the steps, or send a fix with a test that failed before it.
- For a new feature, open an issue first, so that nobody does work that will not be used.
- For a security problem, follow [SECURITY.md](SECURITY.md).

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) has the tools and commands. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows where things are, and [DESIGN.md](DESIGN.md) why it looks as it does.

## Rules that do not bend

1. Nothing is recorded without the consent tick, and red always shows while it listens.
2. A recording that reached the disk is never lost, whatever happens next.
3. No telemetry, and no network request that the user did not ask for.
4. Tests never open a real microphone or record system sound. They play invented audio.
5. No real recordings, transcripts or names in code, tests, issues or pictures.
6. If a system cannot do something, the app says so. No dead buttons.

## Pull requests

- Run the checks in the pull request template.
- Say which systems you tried it on, and which you did not.
- New source files need the licence header: `pnpm headers --fix` adds it.
- After changing a dependency, run `pnpm notices`. New parts must fit AGPL-3.0.
- Write texts for the window in plain words: what happened, and what to do next.

Your contribution is licensed under [AGPL-3.0-only](LICENSE), like the rest. You keep your copyright. Please follow the [code of conduct](CODE_OF_CONDUCT.md).
