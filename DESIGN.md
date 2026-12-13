# Design

How modelswarm.org looks and why. [PRODUCT.md](PRODUCT.md) covers who it is for; the tokens live at the top of [`src/index.css`](src/index.css).

The site should feel like a public model hub anyone can use, not a developer tool. Titles sit open on the page. Things you work with (a run reports table, a command, a search) sit in soft blocks. Explanations stay on the page.

## Colour roles

The acid theme stays exactly as it is. No new colours: derive tints with `color-mix()` from these.

| Token | Role |
|---|---|
| `--bg` #0d0e0a | Page and title areas |
| `--console` | Blocks, search fields |
| `--panel` #14160f | A table's surface inside a block |
| `--rule` #22251a | Dividers, chips, the active segment, bar tracks |
| `--rule-strong` #353a28 | Secondary button outlines, form fields |
| `--text` #eef2e0 | Text, metric bars, Create buttons |
| `--dim` #9ea788 | Secondary text and column labels |
| `--faint` #545b44 | Link underlines and separators only, never text |
| `--accent` #c8ff2e | The primary action and checks that passed |
| `--accent-hot` #f0ffc4 | Hover on notched buttons |
| `--fault` #ff4f5e | Failed runs, bad pieces, errors |

Lime appears in two places only: the one primary action in a region, and marks for checks that passed (a signed release, a report for the same file, a verified download). Inline code reads in `--text`.

## Type

- **Oxanium** (`--font-display`): titles, section headings, the wordmark, notched button labels, column labels (`.label`: 11px capitals, +0.14em).
- **Geist** (`--font`): body text. Lede 19px, body 15px, small 13–14px.
- **Red Hat Mono** (`--font-mono`): data. Hashes, keys, CIDs, commands, app versions, the terminal and anything the CLI prints. `code` and `pre` use it by default.

Page titles are 56px at desktop, section headings 32px, subsections 28px.

## Space and shape

- Page width `--page`, gutter `--gutter`. 72px between sections, 16–20px inside one.
- Blocks: `--radius-block` (16px), no border, `--console` background.
- Inside a block: `--radius` (12px). Buttons 4px. Segmented controls 10px outside, 7px inside. Chips 6px.
- Notched corners (`--notch`, a 10px cut) only on buttons that start something.

## Buttons

| Class | Use |
|---|---|
| `.button-primary` | Lime and notched. The one main action in a region, such as Try in your browser. Never two in one region. |
| `.button-create` | `--text` and notched. Adds something: Add your run, Publish reply. |
| `.button` | Outlined in `--rule-strong`. Other real actions. Put sizes in `--dim` beside the label. |
| `.button-quiet` | Outlined in `--rule`, `--dim` text. The less common route, such as Torrent next to Download. |

`clip-path` cuts off an outside outline, so notched buttons draw their focus ring inside the shape.

## Run reports

- One compact table row per report: hardware, app, speed, prompt speed, memory, context, result. Missing values show “—”.
- Rows are sorted fastest first. Speed bars are `--text` on `--rule`, relative to the fastest report shown, never lime.
- “✓ same file” is lime because the report names the release's SHA-256 and pieces root. The file identity is listed once, under the table.
- A row expands into a details strip with the note, source, date, author key and reply CID. Keys and hashes live there, not in the page header.
- The last row always invites you to add your run, failed runs included. With no reports it is the only row.
- Under 720px each row becomes a small card: hardware with its details button, the app, the result, then the numbers in two labelled columns.

## Page rules

- A title area has no box, border or side card: breadcrumb, title, a one-sentence lede, a `.meta` line of facts (the passed check first, in lime), then the actions.
- Each section after the run reports has its own heading, 72px below the block before it, so nothing reads as part of the table. Conversation and Run it offline start under a rule, side by side, and stack on a phone.
- Reference material (files, publisher, sharing) goes in plain columns at the bottom, not in blocks.
- Use plain words: Download, Torrent, Add your run. Explain terms such as GGUF or BitTorrent v2 in a small line under the buttons.
- No side rail, tabs or inspector on public pages.
- Check every layout at desktop and at 375px with no horizontal scroll and a visible keyboard focus.
