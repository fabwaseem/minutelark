# Minutelark design

A stenographer's notebook for people who are trusted with what they hear.

## Where it comes from

A ruled notebook kept beside the telephone: warm paper, pale blue lines, a red margin rule, blue-black ink. The blue lines matter most. They are what makes the page a notebook and not simply a cream background, and they are the only place that blue-grey is used.

## Palette

| Token | Light (Pad) | Dark (Carbon) | Use |
|---|---|---|---|
| `desk` | `#EBE0C9` | `#10161D` | Window chrome, sidebar |
| `sheet` | `#F5ECD9` | `#161D26` | Lists, panels |
| `paper` | `#FDF7E9` | `#1B232D` | The page you read |
| `feint` | `#CFDBE0` | `#26313C` | Ruled lines on the page |
| `edge` | `#D2C4A5` | `#34414E` | Borders, empty tracks of meters and progress bars |
| `ink` | `#17243A` | `#EDE6D6` | Text |
| `pencil` | `#5E5442` | `#AFA796` | Secondary text, drafts |
| `blue` | `#24508A` | `#8DB4E8` | Actions, You |
| `sepia` | `#7A4B1E` | `#DBA873` | Others |
| `margin` | `#C4473C` | `#E8776B` | The margin rule, recording, your notes on the waveform, and warnings |
| `marker` | `#F6DF74` | `#6A5B14` | Highlighter: the spoken word, search hits |

Every text colour passes WCAG AA (4.5:1) on `desk`, `sheet`, `paper`, the selected blue and the highlighter. The tightest in light is 5.0:1, in dark 4.8:1. Borders of controls pass 3:1.

A solid red shape means the machine is listening. The margin rule is the same red, and it thickens while recording. Notes live in the margin, so their marks on the waveform share it.

## Type

- **Literata** (OFL) for what people said and wrote: transcript, titles, summaries. 15.5 px on a 26 px line.
- **Karla** (OFL) for the machine: controls, labels, times. 14 px, tabular figures for times. Its letters are small for their size, so it is set 1 px larger than most interface type.

Two voices, never mixed: serif is content, sans is control.

## Page and spacing

Everything on the page sits on a **26 px ruled grid**. Each row is a whole number of rules high, so text always rests on a line, even in a virtualised list. Chrome uses a 4 px scale. Controls are 28 px, the primary action 32 px.

Radius: 3 px on controls, 6 px on floating surfaces, 0 on paper. Shadows only on things that float.

## Signature: the margin

The page is split by a red rule. To its left are times and your notes; to its right, speech. A note sits on the exact line that was being said when you started typing it. While recording, the same margin opens up and becomes the notepad.

Long meetings are read as a pad is: a **page is ten minutes**. A strip of desk with the next sheet's wire holes separates pages, two rules tall so the grid holds. The time at the top of the view stays in the margin while you scroll.

The margin also carries small blue marks where the summary rests on a line: lines for a key point, a diamond for a decision, a tick box for an action. They lead to the summary, and the summary's times lead back. The same marks sit above the waveform.

## Where things stand

The account with a client is a ledger, not a dashboard: two columns under heavy rules, "You owe" and "They owe", in the same serif as the transcript. No totals in big type, no charts, no status colours. A late promise says so in words, and red only repeats it. Every line ends in a date that plays the sentence, so the page can always be checked against the recording. When a price or date moved, the first and the later sentence stand side by side.

Windows contrast themes keep the red rule, the marks and the selected row, drawn in the system colours.

## Layout

| Window | What changes |
|---|---|
| Under 1300 px | The library slides over the page (Ctrl B). Names in the reading bar become one menu |
| 1300 to 1900 px | Library, page and summary side by side |
| Over 1900 px | The page stops at 1180 px and lies on the desk. Lines stop at about 80 characters |

## Getting a speech model

A recorder without a speech model gives sound and no words, so the choice is part of the page, not a footnote. The same panel appears on the welcome page, in New recording, beside a recording that has no live text, and on a finished recording that has none. It asks one thing, the language, and offers one recommended model and one quicker one. "Skip for now" folds it to a single line that can bring it back. It never blocks a recording that is about to start.

The panel is a whole number of rules high, so the writing after it stays on its lines.

## Motion

120 to 200 ms, ease-out, only to explain a change: a panel opening, a line arriving, the margin widening. Keyboard actions do not animate. `prefers-reduced-motion` removes all of it.

## Words

Plain and specific. "Start recording", "Stop and transcribe". Errors say what happened and what to do next.
