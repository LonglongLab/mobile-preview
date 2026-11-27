# Decision Pages & HTML Replies Reference

Decision pages (`mp interaction`) and HTML replies (`mp html`) share the same build pipeline and structural/layout contract.

## Writing & Building Pages

1. Author a single source file `<name>.src.html` (in Antigravity, put `.src.html` and build outputs in `<artifactDirectoryPath>/scratch/`, never inside the workspace).
2. Optionally link the pure-CSS base stylesheet in `<head>` for light/dark color tokens (`--mp-*`), clean typography, tables, figures, and `<details>` (zero JS, zero custom tags):
   ```html
   <link rel="stylesheet" href="mp-kit.css" data-mp-kit>
   ```
   The page wraps cleanly for desktop (`--mp-content-width`, default `46rem`; override via `:root` or opt out with `<body data-mp-layout="full">`). Size inner containers fluidly (`%`, `clamp()`, CSS grid `auto-fit`).
3. Build and validate:
   ```powershell
   mp.cmd html build .\decide.src.html
   ```
   Optional flags: `--out <file>`, `--no-browser`, `--json`.

### Page Writing Guidelines (No Templates)

- **Native HTML/CSS + inline `<svg>`**: Use `<h1>` (conclusion first), `<table>` for comparable options, `<ul>`/`<ol>` for short change lists, `<details><summary>` for folded evidence/code/logs, CSS grid/flex for comparisons/bars, and inline `<svg>` for branching flows or charts.
- **Accuracy & status**: Scale bars against their true denominator, label ratios with both numerator and denominator, and encode status with shape/text labels as well as color.
- **Hierarchy & scanning**: Inverted pyramid with zero repetition — conclusion first, 1–2 primary views ordered by decision weight, details folded into `<details>`. Merge shared premises and highlight decisive deltas with `<strong>` or `<mark>`. Favor short captions (`<figcaption>`) and concise unfolded sections.

### Hard Constraints (Enforced by `build` / `ask`)

- Single self-contained HTML file, ≤ 300 KB, starting with `<!doctype html>`, `<html lang>`, and `<meta name="viewport" content="width=device-width, initial-scale=1">`.
- **Zero external or sibling fetches** (`default-src 'none'`): no CDN scripts/fonts/images (including React/Babel), no `https:` inside CSS, no relative assets (`./chart.png`, `<svg><use href="other.svg#id">`). Inline images as `data:` URIs or use inline `<svg>`.
- No `<script type="module">`, `<form action>`, `<base href>`, and do not define `window.MP` or `window.MP_REQUEST` (both are injected).
- Visible first-screen `<h1>`, visible first-screen primary subject (`figure`, `svg`, `table`, `ul`, `ol`), and zero horizontal overflow on 390 px mobile and 1280 px desktop.

## Interaction Pages (`mp interaction`)

Use for **3+ explained options, 2+ values, ordering, or >1 screen of review content** (keep simple yes/no in chat).

- **Form contract**: Give inputs a `name` (checkbox groups → array, `type="number"` → number, `required` enforced), or use `MP.set(name, value)` / `data-mp-value` + `name` (restore custom UI on `mp:ready` using `MP.draft(name)`). Scope controls with `[data-mp-form]` if desired. Put `data-mp-submit` on the submit button, and optionally add a clarification button (`data-mp-disposition="needs_clarification"` and `data-mp-reason="..."`). Mark a receipt container with `data-mp-receipt`.
- **Ask & wait**:
  ```powershell
  mp.cmd interaction ask --local --purpose "本周四件事的顺序" --html .\decide.html
  mp.cmd interaction wait --id <id>
  ```
  Omit `--local` when the session is confirmed remote (only share the bare public URL on remote). In Antigravity (`run_command` kills background children on exit), add `--foreground` (`mp.cmd interaction ask --local --purpose "..." --html .\decide.html --foreground`) and run `ask` with `IsDaemon: true` (`WaitMsBeforeAsync: 10000`, without capturing stdout into a shell variable), then run `wait` normally. Never serve decision pages via static server or `file://` — `data-mp-submit` only works on the link printed by `ask` (for local browser-pane viewing, use the `127.0.0.1` URL printed by `ask`).
- **`wait` statuses**: `wait` exits 0 for `submitted` (act on `answers`/`disposition`), `waiting` (run `wait` again), and `expired_link` (re-ask with `mp.cmd interaction ask --id <id> --html <file>`).
- **Chat paste fallback**: If tunnel drops, the page formats a paste block starting `【mp interaction 回传 · <id>…】` with `mp-answer: {...}`. Treat that pasted block as the authoritative answer, act on it, and run `mp.cmd interaction close --id <id>` instead of re-asking.

## HTML Replies (`mp html`)

Toggle machine-wide via `mp.cmd html on`, `mp.cmd html off`, `mp.cmd html status` only when the user requests HTML replies. When on, deliver complex comparisons/reports on a built page and keep short replies, code, and logs in chat:
- **Local / desk**: Present via the host HTML viewer (in Antigravity: write built `.html` to `<artifactDirectoryPath>/<name>.html` via `write_file` with `ArtifactMetadata` `UserFacing: true` and share a `file:///` link).
- **Confirmed remote**: Serve with `mp.cmd start --serve <built.html>` and share the bare URL. Reply in chat with one line of conclusion + link.
