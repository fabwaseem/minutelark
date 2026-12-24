# Privacy

Minutelark has no account, no telemetry and no server of its own.

## When it uses the network

| Where | When | What is sent |
|---|---|---|
| huggingface.co, and the download hosts it redirects to | You download a speech model | An ordinary download request |
| Ollama on your computer, Anthropic, OpenAI, or a server you name | You list AI models or press Summarise | Your key, and for a summary the transcript of that meeting |
| Your browser | You press a link in the app | Whatever your browser sends |

Nothing else. Turning speech into text, telling voices apart and finding promises happen on your computer.

An online AI provider receives the transcript and handles it under its own terms. With Ollama it stays with you.

## What is stored

Everything is in `%LOCALAPPDATA%\app.minutelark.desktop`.

You can move it in Settings, Data. It holds:

- `library.db`: titles, transcripts, notes, summaries, people and settings
- `audio`: one folder for each meeting, with `track0.wav` (you) and `track1.wav` (others), about 0.25 GB an hour for both
- `models`: the speech models you downloaded
- `logs`: seven days of technical messages. They hold no transcript or audio, but can hold file names
- `library-before-v2.db`: a copy made before an old library was upgraded

AI keys are kept apart, in Windows Credential Manager.

**The recordings and the library are not encrypted.** Anyone who can use your account or read your disk can open them. Use BitLocker.

## Deleting

A deleted meeting goes to Minutelark's trash for 30 days, or until you empty it. Then its files and text are removed. Settings, Retention can delete audio or whole meetings after a number of days. Deleting is ordinary deletion, so special tools may still find traces on the disk.

## The people you record

You are responsible for asking them. Minutelark asks you to confirm it before every recording and offers words to use. It cannot check that you did.
