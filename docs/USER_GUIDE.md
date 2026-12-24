# User guide

All shortcuts are in the app: press **Ctrl /**.

## Record

1. Press **New recording** (Ctrl Shift R).
2. Give it a title and a folder if you like. One folder for each client works well.
3. Choose what to record. Usually both: your microphone (You) and the sound the computer plays (Others).
4. Tell everyone. The dialog has words you can copy into the chat. Then tick the box.
5. Press **Start recording**.

Use headphones, so that your microphone does not pick up the other side as well. Music and notification sounds are recorded too.

While recording:

- Type in the page to write a note. It stays beside the words that were being said.
- **Ctrl D** marks a moment. **Ctrl Shift P** pauses.
- The live text is a quick draft. The accurate text comes after you stop.

Red always means that Minutelark is listening.

## Speech models

| Choice | Size | For |
|---|---|---|
| Quick | 60 MB | Live text, older computers |
| Accurate | 190 MB | Most people |
| Most accurate | 574 MB | Accents and jargon. Slow, and needs about 1 GB of memory |

The first two come for English alone or for about 100 languages. You can stop a download and continue later. Recordings made before the model arrives are transcribed afterwards.

## Read and correct

- Click a word to hear it. **Space** plays and pauses.
- Double-click a line to change it, or press **Enter** on it. **Ctrl Z** undoes.
- Press **1** to **9** on a line to say who spoke.
- **Tell voices apart** splits one track into people. Say how many there are if you know.
- **Ctrl F** finds and replaces. **Ctrl G** goes to a time.
- Settings, Vocabulary corrects words that are often misheard.

## Summary, promises and decisions

Without any AI, Minutelark looks for promises, decisions, open questions and figures in English transcripts. It uses fixed rules, so check the result, delete what is wrong and add what is missing.

For a written summary, set up a provider in Settings, AI. Ollama runs on your computer. Every point must refer to real lines of the transcript, or it is left out. Settings, Templates decides which sections a summary has.

## Where things stand

Open a folder or a person and press **Where things stand**. You see:

- **You owe** and **They owe**, with due dates. Tick what is done.
- **Changed between calls**, when a price, date or length of time was said differently later.
- **Still open**, **Decided** and **Figures mentioned**.

The date at the end of a line plays the sentence. Before the next recording in that folder, Minutelark reminds you what is open.

**Write follow-up email** turns one meeting into a draft. Nothing is sent. You copy it to your own mail program.

## Import and export

- Import with **Ctrl I**, or drop a file on the window: MP3, M4A, AAC, WAV, FLAC, OGG, Opus, AIFF, CAF, MP4, MOV, MKV, WebM, WMA and WMV.
- Export one meeting with **Ctrl E**: Word, PDF, Markdown or SRT captions.
- Settings, Data exports everything as one zip file.

## Keep or delete

Deleted meetings stay in the trash for 30 days. Settings, Retention can remove audio or meetings after a time, and shows first what it would delete. To protect one meeting, choose **Keep from retention rules** in its menu.

## If something goes wrong

- **It closed during a recording.** Start it again. The recording is repaired and kept.
- **No microphone.** Check that Windows allows it: Settings, Privacy & security, Microphone, allow desktop apps.
- **"This processor…"** Speech models need AVX2, which some older processors lack.
- **Anything else.** See [the questions and answers](FAQ.md) or [open an issue](https://github.com/fabwaseem/minutelark/issues/new/choose).
