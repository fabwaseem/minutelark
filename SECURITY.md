# Security

## Report a problem

Please report it privately with [GitHub's form](https://github.com/fabwaseem/minutelark/security/advisories/new), not in a public issue. Say what an attacker could do, how to repeat it, and which version and system you used. Do not include real recordings or transcripts.

Minutelark is looked after by one person in spare time, so there is no promised response time. Only the newest release gets fixes.

Especially interesting: a way to record without the user knowing, a way to get audio or text off the computer, and a file that crashes the app or runs code.

## Threats that were considered

Nobody outside the project has audited Minutelark.

| Threat | What stops it |
|---|---|
| A meeting is sent somewhere without the user knowing | No telemetry or account. Network code exists only for speech models and the AI provider you choose. The page itself may only talk to the app |
| Hostile text in a transcript, note, title or AI answer runs as code | Text is only drawn as text. The page may load scripts only from the app |
| An AI answer invents facts | Every point must refer to real lines, or it is dropped |
| A damaged or hostile media file | Read as a stream; a fault in a decoder ends as a message. Tests damage every supported format |
| A script in the page reads files or starts programs | The page has no access to files, programs or the web. File dialogs are opened by the Rust part |
| Made-up meeting ids reach other files | Ids must be 32 hexadecimal digits before they become a path |
| A changed speech model | Fixed SHA-256 for every model, checked before use |
| Another library with the same name is loaded | The voice libraries are loaded by full path from the app's own folder |
| AI keys leak from the data folder or logs | They are kept only in the system's password store |
| An AI address without encryption | Plain HTTP only to this computer or the local network. Redirects are not followed |
| An upgrade damages the library | The database is copied first, and each step is one transaction |

## What is not protected

- Recordings and text are not encrypted by Minutelark. Use the disk encryption of your system.
- A program that already runs as you can read everything the app can.
- The downloads are not signed. Compare the checksum.
- With an online AI provider, the transcript goes to that provider when you press Summarise.
