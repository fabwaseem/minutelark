<p align="center">
  <img src="assets/logo.png" alt="" width="112">
</p>

<h1 align="center">Minutelark</h1>

<p align="center">A private meeting recorder that writes the transcript on your own computer and keeps track of what each side promised.</p>

<p align="center">
  <a href="https://github.com/fabwaseem/minutelark/actions/workflows/ci.yml"><img src="https://github.com/fabwaseem/minutelark/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/fabwaseem/minutelark/releases"><img src="https://img.shields.io/github/v/release/fabwaseem/minutelark?include_prereleases&label=release" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0--only-24508a" alt="Licence: AGPL-3.0-only"></a>
</p>

![A sample meeting: the transcript on ruled paper, notes in the margin, and the summary beside it](docs/screenshots/meeting.png)

## Why it exists

Most meeting recorders send a bot to the call or your audio to a server. Then they give you a summary of one call, when the question is usually about several: what did we agree in March, and did they change the price since?

Minutelark records on your computer, turns the speech into text there, and keeps a running account with each client or person. Every line in it plays the moment it was said.

## What it does

**Records without a bot.** Your microphone and the sound of the call become two separate tracks. Audio is saved every two seconds, so a crash costs you seconds. Nothing starts until you confirm that everyone knows.

![Recording a meeting, with live text and a place for notes](docs/screenshots/recording.png)

**Writes the transcript on your computer.** It uses Whisper speech models, which you download once. Click a word to hear it. Correct it, search it, and see who spoke.

**Shows where things stand.** What you owe, what they owe, what is still open, and which figures or dates changed between calls.

![The account with one client over two calls](docs/screenshots/account.png)

**Drafts the follow-up email** from what was promised, ready for you to change and copy.

![A follow-up email made from the meeting](docs/screenshots/follow-up.png)

It also imports audio and video, collects action items from all meetings, exports to Word, PDF, Markdown and SRT, and deletes old recordings by your own rules. AI summaries are optional, through Ollama on your computer or a provider you choose.

## Download

This is version 0.1.0, the first release. Nobody outside the project has tried it yet. Files are on the [releases page](https://github.com/fabwaseem/minutelark/releases).

| System | File | Needs |
|---|---|---|
| Windows | `Minutelark_0.1.0_x64-setup.exe` | Windows 10 22H2 or 11, 64-bit |

The processor needs AVX2, as most made since 2013 to 2015 have. The file is **not signed**, so Windows shows a warning. [docs/INSTALL.md](docs/INSTALL.md) says what to press and how to check your download.

## First steps

1. Press **Open the sample meeting** to look around. It holds two invented calls with one client.
2. Choose a speech model. For English, the accurate one is 190 MB.
3. Press **New recording**, tell everyone, tick the box and start.
4. Press **Stop and transcribe**. The text follows in the background.
5. Put meetings with the same client in one folder, then open **Where things stand**.

The [user guide](docs/USER_GUIDE.md) covers the rest.

## Supported systems

**Windows 10 22H2 and Windows 11, 64-bit.** Linux and macOS are not supported yet; contributions are welcome. Some of the code for them exists, but it has never been run. The largest missing part is recording the other side of a call.

The tests play invented audio and never record a real conversation. Recording from real devices has had very little use so far, so make a short trial recording first.

## What it gets wrong

- **Who spoke.** On four real recordings with four people each, 61% to 93% of words went to the right person. It helps to say how many people there are.
- **Promises.** They are found by rules, in English only. In a test on eight real transcripts, about half of what it listed was worth keeping. Check the list and delete what is wrong.
- **Speech.** Names and jargon are often misheard. You can add them to the vocabulary.

## Privacy

There is no account and no telemetry. The network is used only when you download a speech model or use an AI provider that you set up. Recordings are not encrypted, so protect your disk. [docs/PRIVACY.md](docs/PRIVACY.md) has the details.

In many places it is illegal to record people without their consent. Ask first.

## Build it yourself

You need Node.js 24, pnpm, Rust 1.95 or newer, CMake, a C++ compiler and the [system libraries for Tauri](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/fabwaseem/minutelark.git
cd minutelark
pnpm install
pnpm voices
pnpm tauri build
```

`pnpm voices` downloads the parts that tell voices apart and checks them. More in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Help and contributing

Questions: [docs/FAQ.md](docs/FAQ.md) and [SUPPORT.md](SUPPORT.md). Security problems: [SECURITY.md](SECURITY.md). Plans: [ROADMAP.md](ROADMAP.md). Changes are welcome, and [CONTRIBUTING.md](CONTRIBUTING.md) says how.

## Licence and author

Copyright (C) 2026 [Waseem Anjum](https://fabwaseem.com/).

Minutelark is free software under the GNU Affero General Public License, version 3 only ([AGPL-3.0-only](LICENSE)). It comes without any warranty. The parts it is built from keep their own licences, listed in [THIRD-PARTY-NOTICES.txt](src-tauri/notices/THIRD-PARTY-NOTICES.txt) and shown in the app under Settings, About.
