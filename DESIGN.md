# Design

How modelswarm.org looks and why. [PRODUCT.md](PRODUCT.md) covers who it is for; the tokens live at the top of [`src/index.css`](src/index.css).

The site should feel like a social app about models that anyone can use, not a developer tool. It opens on what people posted. Titles sit open on the page. Things you work with (a run reports table, a command, a search) sit in soft blocks. Explanations stay on the page.

## Colour roles

The acid theme stays exactly as it is. No new colours: derive tints with `color-mix()` from these. The one exception is inside avatars, which take their colours from a key (see [People](#people)).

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

Lime appears in two places only: the one primary action in a region, and marks for checks that passed (a signed release, a report for the same file, a verified download). A seeder count is data, so it stays in text colours. Inline code reads in `--text`.

## Type

- **Oxanium** (`--font-display`): titles, section headings, the wordmark, notched button labels, column labels (`.label`: 11px capitals, +0.14em).
- **Geist** (`--font`): body text. Lede 19px, body 15px, small 13–14px.
- **Red Hat Mono** (`--font-mono`): data. Hashes, keys, CIDs, commands, app versions, the terminal and anything the CLI prints. `code` and `pre` use it by default.

Each kind of heading has one size, set as `--type-*` in `src/index.css`: a title that names one thing (a release, a file) 56px at desktop, a page you work in 48px, a band on How it works 44px, a section 32px, a subsection 24px, a model name in a list 19px, a minor heading beside or inside a section 18px. Use a token, never a new size. A section heading is its own link (`SectionLink`). Never put a small label above it.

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

## People

Every release, run and reply comes from someone. Show who before showing what.

- **Avatar** (`KeyAvatar`): the logo's four pieces, turned and coloured from a key. Hues run from teal through blue, violet and red to amber and never reach lime, which means a passed check. It is decoration, not a fingerprint to compare by eye.
- **No signature, no colour.** Imported listings, unsigned tests and private runs get the same mark as an empty outline, with “Not signed” or the reason beside it.
- **Name** (`PersonName`): the name, then the last six characters of the key in mono, because anyone can pick the same name. Only `src/lib/people.ts` gives a key a name. A post's own text never does, so other authors read “Unnamed” with their key.
- **Signer line** (`Signer`): avatar, name and what they did, above the title of any release or model. “✓ Signed this copy” in lime means the signature is valid for these files. It does not mean the signer made the model, so name the maker separately (“Made by Qwen”).
- A person's name links to their profile. Never put a person in a breadcrumb, where they read as a folder.
- **Posts** (`Post`) share one layout in the feed, a release, a hub and a profile: avatar, then name, what they did and the date on one line, then the content. A shared run (`RunCard`) or a release shows its details in a `--console` block. The row of actions sits under it.
- **Upvotes** order nothing. Show the button only where the hub accepts votes, and never a downvote.

## App shell

`Shell` wraps every page.

| Window | Navigation |
|---|---|
| Over 68rem | A 14.5rem rail: logo, search, Home, Models, Run reports, Communities, You, then Share a run. How it works sits at the bottom. |
| 40rem to 68rem | The same rail as icons, each with a title. |
| Under 40rem | Logo and search on top, and a bottom bar: Home, Models, a lime plus for Share a run, Communities, You. |

- Share a run is the rail's one primary action, so a page keeps lime for its own.
- “You” shows a count of new replies. Nothing else in the rail carries a badge.
- Lay pages out with `@container page (…)` queries, never window widths. The rail takes part of the window, so a page is narrower than it.

## Home and the feed

- Home opens on the feed. A short introduction sits above it until the reader closes it, then a composer row. The side column holds the reader's machine, their communities and models that could use a seeder.
- Signed posts come first, newest first. If the reader chose their hardware, runs from similar machines lead. Below, under their own headings, come runs tested by ModelSwarm and listings that nobody has signed.
- Never fill a quiet feed with invented people, counts or activity. An empty tab says what would appear there and links to the way to post it.
- Say when posts were last checked and offer Check now. The first time, a notice says that peers and public services can see the reader's IP address, with a switch to turn live posts off.

## Run reports

- One compact table row per report: who ran it, hardware with the app under it, speed, prompt speed, memory, context, result. Missing values show “—”.
- Rows are sorted fastest first. Speed bars are `--text` on `--rule`, relative to the fastest report shown, never lime.
- “✓ same file” is lime because the report names the release's SHA-256 and pieces root. The file identity is listed once, under the table.
- A row expands into a details strip with the note, source, date, author key and reply CID. Full keys and hashes live there, not in the row.
- The last row always invites you to add your run, failed runs included. With no reports it is the only row.
- When the page is under 1040px wide and the columns stop fitting, each row becomes a small card: the person with the details button, hardware and app, then the numbers in four labelled columns (two under 720px) and the result.

## Page rules

- A title area has no box, border or side card: a link back, the signer line, title, maker, a one-sentence lede, a `.meta` line of facts, then the actions.
- A release page has a row of links to its sections. It leads with the conversation as its main column, beside a narrow “Who signed this copy?”. Then run reports, Try it and Run it offline, each with its own heading 72px below the block before it. The two columns stack under 992px.
- A public thread checks for new replies by itself when it opens, unless the reader turned live posts off. Then “Check live replies” does it, and says that peers can see the reader's IP address. Anyone can write a reply meanwhile. Publishing waits for the hub to answer.
- Reference material (files, sharing) goes in plain columns at the bottom, not in blocks.
- Use plain words: Download, Torrent, Add your run. Explain terms such as GGUF or BitTorrent v2 in a small line under the buttons.
- Tabs only filter a list of posts in place (`Tabs`). Sections of a page are headings the reader can scroll to and link to.
- Check every layout at desktop and at 375px with no horizontal scroll and a visible keyboard focus.
