---
name: mobile-preview
description: 'Use for local-app previews/screenshots in remote or phone sessions, including Happy, when localhost/127.0.0.1 cannot be opened. Use mp secret for password/API-key/AccessKey/token/database credentials and mp interaction for 3+ options, multiple values, ordering or substantial reviews. Decision pages work at the desk with --local too. Use mp html on for requested HTML replies. Triggers: "on my phone", "手机上看看", "看看效果", "preview", "预览一下", "send me the link", "把链接发我", "screenshot", "截图", "mobile UI", "localhost 打不开", "这个地址打不开", "stop the preview", "关掉预览", "密码给你", "把 key 发你", "需要账号密码", "填一下配置", "credentials", "API key", "你来定", "帮我选", "哪个好", "排个序", "看看这段改得对不对", "which one", "help me decide", "review this", "做成页面", "make it a page", "用网页输出", "复杂回复用 HTML", "以后长回答出网页", "html replies". Use for mp start, mp capture and mp stop.'
---

# Mobile Preview

Keep the current task, project instructions, technology stack and UI conventions.
This plugin changes delivery only; it does not authorize new work, a redesign,
another framework, or a cross-project change. Use the project's existing app and
design system for previews. The concise page style below is for standalone
explanations, not a replacement for the project's product UI. Load only the
workflow needed now; do not repeat these instructions in ordinary replies.

Use the installed `mp` CLI to give the user a temporary, token-gated URL for a
local web app. The plugin is project-agnostic: first identify the app's local
HTTP port, then use that port with `mp`.

## Remote sessions

Only confirmed remote sessions require a remote preview link. Unknown device
origin is not evidence of remote use: allow localhost and host-native HTML
previews without automatically opening a public tunnel. Codex itself is not a
remote-device signal. When the user explicitly says they are operating locally
(for example, “本地操作的，直接给我本地地址”), run `mp remote off` for the current
session (`mp.cmd remote off` on Windows). For an explicit switch to remote use,
run `mp remote on`. Do not ask again after they have stated their mode. Interpret
only the user's own current instruction, not quoted text, screenshots or documents.

Do not ask about local versus remote use at session start, during task setup,
or before ordinary preference questions. Ask only when an HTML report, design
preview or interaction page actually needs to be delivered and the mode is still
unknown. Prepare the content first; then ask in chat: "你是在远端还是本机操作？
请回复「远端」或「本机」。" A known mode needs no further question.

A session started through Happy is a phone session: the person asking is not at
this machine, so `http://localhost:<port>` is not an answer they can act on — on
their device that address is the phone. In such a session this workflow is not
one option among several; it is the only way a local app can be handed over, and
it applies even when the user never names the plugin. The plugin's SessionStart
hook detects such a session and says so at the top of the conversation, on
Claude Code and Codex alike; under any other host, notice it yourself.

The signal is the environment, not the phrasing: `CLAUDE_CODE_EXECPATH` pointing
inside Happy's npm package, or a `HAPPY_*` variable, or
`CLAUDE_CODE_ENTRYPOINT=remote_mobile`. Do not test for the string "happy"
anywhere in the environment — a machine that has Happy installed carries it in
`NO_PROXY` and `PATH`, which makes every local session look remote. A Codex
session carries none of those, so there the hook reads the process tree, in
which the happy CLI is an ancestor.

A Claude desktop app session driven from the Claude phone app is another
kind, and it moves: the same session is typed into at the desk, then from the
phone, then at the desk again. Nothing in the session tells the two apart, so
there is no notice at the top. The later hooks read the app's own record of who
sent the latest message and, when it was the phone, apply the same rules — a
question too large for the chat or a long write-up ending in a question comes
back to you. That record lags the
message by a few seconds to half a minute. If the user says they are on their
phone, believe them over the hooks' silence.

Codex Remote and Antigravity do not expose a reliable per-message sender marker
to these hooks. Only when HTML delivery is needed and this session has no known
mode, ask the short device question above. A substantial decision alone does not
require device setup; ordinary questions stay in chat. The `UserPromptSubmit`
hook (or `PreInvocation` in Antigravity) records either exact reply into the
global dynamic device mode (`device-mode.json`), so future sessions reuse it
without asking again. Active remote turns (Happy / Claude Cloud / `bridge`) and
Claude Desktop local/remote turns also update the global state dynamically, while
subagents are exempted from HTML delivery and device prompts (secret checks stay
active). If the hook did not run, use `mp remote on` for 远端, `mp remote off`
for 本机, `mp remote status` to inspect, or `mp remote reset` to clear (on
Windows PowerShell, `mp.cmd`; add `--session <id>` only to override a single
session). Do not infer the answer from `client_id`, a paired device, or whether
the desktop app is in the foreground.

If the notice never appears in a Codex session that clearly is remote, the
likely cause is hook trust: Codex reviews new and modified hooks at startup and
skips them until they are trusted, without saying so during the session.

## Prerequisites

The user must have completed the one-time setup once, on this machine:

```powershell
npm i -g mobile-preview-cli
npx playwright install chromium
winget install --id Cloudflare.cloudflared
```

The npm package is `mobile-preview-cli`; the command it installs is `mp`. From a
checkout instead: `npm install` then `npm link`.

Run `mp.cmd doctor` — or the plugin's `scripts/check-prerequisites.mjs` when the
CLI itself may be missing — before guessing at a setup problem. It reports each
prerequisite separately with the command that fixes it, and in particular tells
"the CLI was never installed" apart from "it is installed but this shell's PATH
predates it", which look identical from the outside.

On Windows PowerShell, use `mp.cmd` instead of `mp`: PowerShell has an `mp`
alias for `Move-ItemProperty`. In Command Prompt, Git Bash, and other shells,
`mp` is fine.

## Workflow

Showing a **page** — one HTML file, or a folder of built files — needs no app
and no server of your own:

```powershell
mp.cmd start --serve .\report.html
```

mp picks a free port, serves it from inside the preview daemon, and it goes
away when the preview does. Pass a directory when the page has siblings it
loads; a single file is served alone, so `--serve .\docs\report.html` does not
put the rest of `docs` on a public url. `--serve` chooses the port itself, so
it refuses `--port`, and it serves files, so it refuses `--dev`.

For a **running app** — a dev server, a backend, anything with a port already:

1. Start the target app locally and confirm its port. Start it detached — see
   *Starting the app* below — and stop it yourself when the preview ends.
2. Run `mp.cmd start --port <port>` for a built app, or `mp.cmd start --port <port> --dev` for a Vite/Webpack development server in PowerShell.
3. Return the printed preview URL as a **bare line of its own**. Never wrap it
   in a code block, backticks, or any other markdown: many phone clients render
   code blocks unselectable and unclickable, and a link the user cannot copy is
   a link that never arrives. This has already cost one session.
4. Use `mp status` to inspect active previews.
5. Use `mp capture --port <port>` when a screenshot or browser diagnostics are needed.
6. Use `mp stop --port <port>` when the user is finished.

`mp.cmd start` narrates the stage it is waiting on and returns a link only after
cloudflared has registered an edge connection — a url on its own is not a
reachable preview and shows up as HTTP 530 on the phone. If it times out, the
message says whether the daemon is still trying; `mp.cmd status` then reports
whether it got there. Use `mp.cmd start --json` when the URL is going to be
parsed rather than read.

When diagnosing a blank dev-server preview, inspect the `FAILED REQUESTS`
section from `mp capture`: each entry includes the full URL, status code, and
resource type, and console-only resource errors are folded in with the URL they
refer to. Favicons and source maps are listed separately as ignorable. A Vite
module URL containing `?t=<timestamp>` is not a preview token when a valid
`mp_session` cookie is present, and is forwarded normally.

For a screen that only exists after an API call, use
`mp.cmd capture --network-idle` or `mp.cmd capture --wait-for "<selector>"`;
add `--full-page` to see past the first screen and `--strict` to make a page
with errors fail the command.

By default the link stays exchangeable for the preview's whole `--ttl`, so
reopening the same URL keeps working. For sensitive apps, use a short lifetime
and optionally a tighter exchange window:

```powershell
mp.cmd start --port 8080 --dev --ttl 120 --grace 20
```

## Starting the app

Step 1 is where a preview session goes wrong hours after it looked finished.
Start the user's app as a genuinely detached process:

```powershell
Start-Process -WindowStyle Hidden -FilePath cmd.exe -ArgumentList "/c", "npm run dev" -WorkingDirectory <app-dir> -RedirectStandardOutput <log>
```

Do not start it as a tracked background task. A tracked task holds the turn open
for as long as the process lives, and when the process finally dies — hours
later, on a crash nobody is watching — its exit notification wakes the
conversation back up and the original request gets answered a second time. One
session started a backend and a dev server as tracked tasks, stopped only the
dev server before handing over the link, and was resurrected five and a half
hours later when the backend hit a Windows socket error. The user saw a single
turn that had apparently "worked" for 5h28m and then re-issued its first answer.

If a tracked background task is unavoidable, stop every one of them before
returning the link. Leaving one behind is what causes the delayed replay.

`mp` itself is safe here: the daemon is spawned detached with its stdio
discarded, so the harness never tracks it and it expires quietly at the end of
its TTL.

**What you start, you stop.** `mp stop` ends mp's own daemon and its tunnel;
it knows nothing about the server you started, so that one keeps its port
forever. They pile up: seven were found listening on one machine, the oldest
three days old, and the real cost showed up when a later preview pointed at a
port one of them was still holding — the user opened a fresh link and was
shown a page from a previous task. Stop yours in the same breath as
`mp stop`, and for a plain page do not start one at all: `--serve` exists so
there is nothing to leak. `mp.cmd status` names what each preview is serving,
which is the fastest way to tell mp's own server from a leftover of yours.

## Frontend development

When a frontend dev server calls an API at `127.0.0.1`, remember that the
browser on the phone treats `127.0.0.1` as the phone itself. Prefer relative API
URLs such as `/api/...` and configure the local dev server to proxy them to the
backend.

The preview does not forward WebSocket upgrades, so HMR does not work through
it at all — this is not a flaky-connection problem to retry. After a code
change, tell the user to reload the page on the phone.

Repeat captures never overwrite each other: screenshots are numbered
`shot-1.png`, `shot-2.png`, … within a preview's gallery, so a link already
sent to the phone keeps showing what it showed when it was sent.

## Credentials

When the task needs a value only the user has — an access key, a password, a
token, a database URL — do not ask for it in the chat. In a remote session the
user cannot reach the machine, and a value typed into the chat lands in the
transcript, in your context and in every later turn. Collect it through
`mp secret` instead:

1. Declare what you need and what you intend to do with it:

   ```powershell
   mp.cmd secret ask --purpose "配置 OSS 上传" --field OSS_ACCESS_KEY_ID --field OSS_ACCESS_KEY_SECRET --field OSS_BUCKET:text --use "npm run deploy" --use "node scripts/check-oss.js"
   ```

   A field is `secret` by default (masked, redacted from output); `:text` for a
   value that is fine to see, such as a bucket name; `:multiline` for a PEM key.
   Each `--use` is a command line, quoted as one argument. Declare every command
   you will need now — each later addition costs the user another link.
   If the user saved these values for this project earlier, `ask` may print
   `used saved values — no phone needed` and no link at all: they chose "直接用"
   on the phone, the slot is already filled, go straight to step 4. Or it
   prints a *confirm* link — one tap for them, no retyping. Either way you
   asked the same way; saving is decided on the phone, never by you.
2. Return the printed link as a **bare line of its own**, exactly like a
   preview link, and tell the user in one sentence what the form asks for.
3. `mp.cmd secret wait --id <id>` blocks until the phone has submitted. It
   reports each field's length and an 8-hex SHA-256 prefix, and the uses the
   user actually ticked. There is no command that prints a value; do not go
   looking for one, and do not ask the user to confirm a value by repeating it.
4. Run the tool that needs the values:

   ```powershell
   mp.cmd secret run --id <id> -- npm run deploy
   ```

   The command must be, word for word, one the user ticked. The values arrive
   as environment variables; stdout and stderr come back with the values
   redacted; the exit code is passed through. Leave the key empty in `.env` —
   `dotenv` does not override a variable already in the environment.
5. Need another command? `mp.cmd secret ask --id <id> --use "<command>"` sends
   the phone a link to approve just that; the values are not re-entered.
   If the user turned on "AI 自动审批" on the phone, an independent AI reviewer
   checks the command against their scene first (up to two minutes) and may
   approve it with no link — `approved by the AI reviewer` — or send the link
   with its doubt. `declined by the user` means they said no on the phone:
   do not rephrase the same command to get around it, ask them in the chat.
   Never run `mp.cmd secret forget --auto` unless the user asks you to.
6. `mp.cmd secret forget --id <id>` when the task is done. `mp.cmd secret status`
   lists what is held.

Never wrap the run in a shell (`sh -c`, `cmd /c`, `powershell -Command`,
`node -e`) or pass anything that prints the environment: the hook refuses it,
and it is the wrong shape anyway — the values are for the tool, not for you.

When a tool wants the value in a config file, pick the first of these that works:

1. The tool reads environment variables (dotenv, docker compose, Spring's
   `${VAR}`, Prisma's `env()`, most CLIs): write the reference or leave the
   key empty in the file, and `mp secret run` injects it. Nothing on disk.
2. The tool has its own configure step that reads the value from the
   environment or stdin: run that step through `mp secret run`.
3. Only a real value in a file will do: write a **template** with
   placeholders, never the value — `{{mp:NAME}}` as is, `{{mp:NAME|json}}` as a
   quoted JSON/YAML/TOML string, `{{mp:NAME|url}}` inside a connection string.
   Declare it on the ask with `--render config.yml.tpl=config.yml`, then
   `mp.cmd secret run --id <id> --render config.yml.tpl=config.yml -- npm start`
   writes the file, runs the command and deletes the file when it exits. The
   output file must be in `.gitignore` or mp refuses to write it. You cannot
   read it — the hook refuses — so to change the config edit the template and
   run again, and to check what came out run `mp.cmd secret peek --id <id> config.yml`,
   which shows it redacted.

Do not read the vault under the mp state directory or try to decrypt it; to
see what is saved, `mp.cmd secret saved`. If a check command fails with an
authentication error after saved values were used, the saved value is
probably stale: ask again with `--refill`.

Tell the user, once, that a leaked value is bounded by the credential itself:
a sub-account scoped to one bucket, an STS token or a single-schema database
user limits what any mistake can cost, and this workflow does not change that.

## Decisions

When the answer you need is a **choice among three or more options, two or more
values, an ordering, or a review of more than a screen of content**, do not
write it out in the chat. That is a wall of text the user has to read, hold in
their head, and answer by typing — and what comes back is prose you then have
to interpret. Put it on a page instead: it draws the comparison, and the answer
comes back as JSON. A single yes/no, or one field, stays in the chat; this is a
help, not a toll gate on every question.

This holds at the desk as much as on a phone. When the session is known to be
at this computer (the desktop app says the latest message came from the desk,
or global/session mode is `local`), add `--local`: the page is served on
127.0.0.1 only, no tunnel, and `ask` prints just that one link. Hand it over
and open it in your browser pane if you have one. When device origin is still
unknown, do not open a public tunnel automatically; follow the global/session
device mode and ask once if neither is known.

```powershell
mp.cmd interaction ask --purpose "本周四件事的顺序" --html .\decide.html
mp.cmd interaction wait --id i-7f3a1c
```

`ask` checks the page, serves it on a fresh tunnel and prints a link — hand it
over as a **bare line of its own**, like a preview link. `wait` blocks until the
phone submits, then prints the answers as JSON.

The page only works on the links `ask` prints: the bridge that makes
`data-mp-submit` do anything is injected there and nowhere else. Never serve the
file some other way — a static server, `file://`, a browser-pane launch config —
not even to check the layout: it renders perfectly and every button on it is
dead, and a user sitting at this machine will answer there and wait for nothing.
Run `ask` first, then use the second link it prints, `http://127.0.0.1:…` (the
same page without the tunnel; with `--local`, the only one), for your own look
and for a browser pane the user can see. That one works only on this machine; the phone gets the first.

If you cannot make the page — no shell, no way to write a file, `mp` missing —
say so in one line and stop looking for a way round it. Then answer in the chat
the way the page would have: three or four lines, one per option, with what it
costs and what you would pick, and offer the detail on request. A chat wall
of sprawling tables and paragraphs is what the page was meant to avoid; not
having the page does not make it any easier to read on a phone.

### Writing the page

Decision pages and HTML reports are written the same way: one source file,
built and checked by `mp html build`. Keep straightforward answers in chat.

Open with a conclusion or decision (h1, at most 40 units). Use a short list for changes, a compact table for comparable options, or a figure for relationships. Put the decisive costs, exceptions and unknowns beside the relevant item. For a Markdown preview, read the current source and faithfully condense it; preserve numbers, negation, limits, pending decisions and the author's position. Keep the source intact and use its project-relative path as text when needed. Chat input can go directly to a temporary page.

Keep at most 80 units before the main subject and 120 units of visible text per section (CJK characters and whitespace-delimited words). Table headings, cells, list items, `<mp-side label>` titles and descriptions inside figure/mp-side share that section budget. Count visible text once. Exclude h1, figcaption, SVG and the full mp-flow, mp-bars and mp-ratio subtrees. A closed disclosure contributes its summary. Favor up to four columns, six data rows and five list items as writing guidance. Check the first screen at phone and desktop widths.

**Write `<name>.src.html` and build it.** Link the kit in `<head>` with
`<link rel="stylesheet" href="mp-kit.css" data-mp-kit>` (using any `<mp-…>`
element also pulls it in). Then:

```powershell
mp.cmd html build .\decide.src.html
```

It inlines the kit, opens the page in Chromium at 390×844 and 1280×800,
checks the rules below on what is actually rendered, and writes
`decide.html` only when no `✗` remains. Without Chromium only the structure
is checked, and it says so. Fix each `✗` with a small edit to the source and
build again — do not rewrite the page. Hand over the built file: `mp
interaction ask --html .\decide.html`, `mp start --serve .\report.html`, or
the host's viewer. `ask` and `--serve` run the same checks on their own.
In Antigravity, put `<name>.src.html` and build outputs in
`<artifactDirectoryPath>/scratch/` rather than inside the project workspace.

**Figure rules.**

1. One claim per figure: each figure is a `<figure>` whose `<figcaption>` states
   the claim in one sentence (≤ 40 字).
2. The first screen is the answer: an `<h1>` that states the conclusion (≤ 40
   字), then the figure, table or list. When the reader must decide, say so up there.
3. Draw the mechanism, not its name. Every arrow gets a verb: 放行, 转人工,
   写入档案.
4. Flows branch, comparisons align before and after, numbers become charts.
   A ratio always carries its denominator.
5. For multi-case patterns, repeat the same small figure; when a table fits
   better, keep cells short and comparable rather than full paragraphs.
6. Encode state in shape or position as well as colour, never colour alone.
7. At most 6 main nodes per figure; split or layer the rest. A node is a label
   (≤ 12 字); the reason goes on the edge or in the case note.
8. Evidence and long explanations are folded into `<mp-evidence>`, tagged
   观察, 推断 or 示例. Unfolded prose stays under 120 字 per section.
9. Add interaction only when a click changes the outcome or reveals why.

**Words & layout hierarchy (cut decision cost, not just word count).**

- **Inverted pyramid, zero repetition:** One conclusion (`<h1>`), then 1–2 primary views ordered by decision weight, then folded `<mp-evidence>`. Never repeat the same facts across a table, a comparison box and a summary.
- **Outcomes over jargon:** State user impact, cost, risk and exceptions in plain language in the main view. Keep filenames, symbol names and raw specs inside `<mp-evidence>` instead of scattering `<code>` pills across prose.
- **Highlight the delta:** In tables and comparisons, merge shared premises into one line, put the decisive row first, and emphasise only the decisive difference with `<strong>` or `<mark>`.
- **Visual hierarchy over uniform text:** Anchor each item with a bold 3–6 word phrase or prominent metric followed by muted supporting text — never let headings, labels and explanations shout at the same weight.
- **High data-ink ratio:** Do not stack a redundant `<h2>` directly over a `<figure><figcaption>` that makes the same claim, and avoid nested bordered boxes where whitespace or subtle surface contrast already separates groups.
- **One idea per sentence; one term per concept.** If a figure's claim needs three sentences, rework the figure or split the claim rather than lengthen the caption.

**Anti-patterns.** A long reply moved into a page; a first screen of title and
introduction; boxes of text joined by arrows where the geometry says nothing;
a dashboard of cards with no question; reasons crammed into node labels.

**The kit.** Use these where they fit; draw anything else as inline SVG with
the same `var(--mp-…)` colours. Tones are `ok`, `ask`, `ai`, `stop`, each with
its own border shape as well as colour.

```html
<figure>
  <figcaption>每次申请走四条路之一，只有拿不准才找你</figcaption>
  <mp-flow>
    <mp-node id="req">申请用密钥</mp-node>
    <mp-node id="rule" from="req" verb="命中规则" tone="ok">直接放行</mp-node>
    <mp-node id="ai" from="req" verb="新用法" tone="ai">AI 判断</mp-node>
    <mp-node id="you" from="ai" verb="拿不准" tone="ask">请你确认</mp-node>
    <mp-node id="stop" from="req" verb="超范围" tone="stop">拦截</mp-node>
    <mp-case path="req rule" note="已授权的上传动作">测试桶</mp-case>
    <mp-case path="req ai you" note="用途说不清，转给你">未知文件</mp-case>
  </mp-flow>
</figure>
<figure>
  <figcaption>当前职位进档案，未来计划留原话</figcaption>
  <mp-compare>
    <mp-side label="预期" tone="ok">职位：剪辑师</mp-side>
    <mp-side label="实际" tone="stop">职位：<mark>空</mark></mp-side>
  </mp-compare>
</figure>
<figure>
  <figcaption>首轮只保存了不到一半</figcaption>
  <mp-ratio n="4" of="9" label="首轮直接保存" note="小样本"></mp-ratio>
  <mp-bars><mp-bar value="12" max="12" unit="/12">同批回放</mp-bar></mp-bars>
</figure>
<mp-evidence kind="观察" title="测试数据">…</mp-evidence>
```

`<mp-cases>` lays out small multiples. `<mp-flow autoplay>` lights up its
first case on load. Put `max` on each `<mp-bar>` when bars have independent
denominators (e.g. `20/20` and `6/6` both fill 100%), or on `<mp-bars>` / omit
it when comparing bars on one shared scale.

**Review the rendered page.** A passing build is the floor, not proof of
understanding. Look at it at phone width and try its controls (a decision page on the
`127.0.0.1` link `ask` prints, a report as the built file): can
the reader identify what happened and what could change their choice, with the evidence folded?

**Written for a phone, opened just as often on a laptop.** Design for 390 px
and leave the desktop to the injected base stylesheet: it caps `<body>` at
`--mp-content-width` (46 rem) and centres it, so the same link on a monitor is
a readable column instead of a line of text as wide as the screen. There is
nothing to add and nothing to fight — a page that wants a different measure
sets `:root{--mp-content-width:56rem}`, and a deliberately full-bleed one opts
out with `<body data-mp-layout="full">`. Size everything inside it the same
way: percentages, `clamp()`, and
`grid-template-columns:repeat(auto-fit,minmax(16rem,1fr))` for a row of option
cards, rather than fixed pixel widths that only look right at one of the two
sizes.

**Hard constraints** — `ask` refuses the page and tells you which one you hit:

- One file, ≤ 300 KB, starting `<!doctype html>`, with `<html lang>` and a
  viewport meta.
- **No external resources at all**: no CDN script, stylesheet, web font or
  image, and no `https:` inside CSS. The page is served under
  `default-src 'none'` over a tunnel; anything fetched fails closed. That rules
  out React and Babel, which only load from a CDN — write plain HTML, CSS and JS.
- No file beside the page either: `<img src="./chart.png">` or CSS
  `url(bg.png)` never reaches the phone. Put an image in as a `data:` URI or
  draw it as inline SVG. `mp html build` and `ask` open the page in Chromium
  and refuse every request it makes, by its URL.
- No `<script type="module">`, no `<form action>`, no `<base href>`.
- Do not define `window.MP` or `window.MP_REQUEST`; both are injected.

**Carrying the answers** — any one of these; the injected bridge collects them:

- Give form controls a `name`. Checkbox groups become arrays, `type="number"`
  becomes a number, `required` is enforced before an answer is accepted.
- For a custom control — a sortable list, a diff with per-paragraph notes —
  call `MP.set("order", [...])`, or put JSON in `data-mp-value` on an element
  with a `name`.
- Collection is scoped to `[data-mp-form]` if you mark one, otherwise `<body>`.

**Submitting** — put `data-mp-submit` on the button. Add
`data-mp-disposition="needs_clarification"` and `data-mp-reason="<why>"` to a
second one so the user can say the question itself is wrong; that path does not
require the form to be complete. Give them a "还没想好" option per item rather
than forcing an answer. Mark an element `data-mp-receipt` and the receipt lands
there instead of in a banner at the bottom.

The bridge also saves a draft as they type — to the phone and back to this
machine — so a reload keeps their work and `wait` can report how far they got.
Restore a custom control from it on the `mp:ready` event via `MP.draft(name)`.

### Waiting

`wait` blocks for up to `--timeout` seconds (540 by default, sized for a tool
call that may not block for more than ten minutes). It **exits 0 in every
normal case** — read `status`, do not read the exit code:

- `submitted` — the answer is in `answers`, with `disposition` and any
  `reason`. Act on it.
- `waiting` — they are still reading. Run `wait` again. `draft` shows what is
  filled in so far, which is worth saying out loud: "你已经定了三条，还差排序".
- `expired_link` — the link lapsed unanswered. The draft survives; reopen with
  `mp.cmd interaction ask --id <id> --html <file>`.

There is a fourth way an answer can arrive, and it does not come through
`wait` at all. When the phone cannot submit — cloudflared dropped the edge,
the link lapsed — the page retries on its own for half a minute and then
turns the answer into text the user can paste into the chat: a block headed
`【mp interaction 回传 · <id> · 第 N 版】`, a readable list, and one
`mp-answer: {"id":…,"disposition":…,"answers":{…}}` line.

**A pasted block of that shape is the answer.** Read `answers` from the
`mp-answer:` line, treat `disposition` exactly as you would from `wait`, act
on it, and run `mp.cmd interaction close --id <id>`. Do not re-ask, and do not
send a new link: they already filled the page in, on a phone, and the only
thing that failed was the wire home. Asking them to do it again is the
failure this fallback exists to prevent.

Re-asking with `--id` keeps one thread and bumps the revision, so a tab still
showing the old page cannot answer the new question. Use it after a
`needs_clarification`: respond to their objection first, then send the new page.

Reading the same answer twice is fine and returns the same thing — if a
compaction lost it, ask again rather than treating it as gone.
`mp.cmd interaction status` lists what is open; `mp.cmd interaction close --id <id>`
ends one early.

### The hooks that trigger this

These are a safety net, not the plan — recognising the moment
yourself is cheaper than all of them:

Successful checks emit no model context. Session hints are compact and deduplicated
on resume; clear, fork and compaction restore them. Question and Stop hooks share
one presentation correction per user turn when the host supplies a turn id or
UserPromptSubmit runs. The question hook has no session cap; the Stop hook's
decision corrections keep a two-per-session limit that resume does not reset.
Secret denials and the remote preview guard are never suppressed by
presentation budgets.

- The `SessionStart` context states the rule above in a remote session.
- A `PreToolUse` hook refuses a question tool call carrying three explained
  options, or two substantial questions, or one long one, and tells you to use
  a page in a known remote session. In a known local session the bar is
  higher — options that each carry a paragraph, or a question that is a short
  essay — and it asks for an `--local` page. Unknown mode uses this higher bar
  too: ordinary preference questions pass through, and only a question that
  needs an HTML page asks for confirmation — at most twice per session across
  both hooks, then it stops asking.
- A `Stop` hook catches a long message that ends in a choice — options after
  the question, a numbered list of questions, or a "which / 哪个" question —
  when no page is open (a lone go-ahead like "要开始吗？" does not count),
  and asks for one in a confirmed remote session. Unknown mode stays quiet
  unless HTML replies are on and the reply actually needs a page; only then
  does it ask the device question. When the session is known
  to be local it does not block: it shows the user one line, and if they reply
  「做成页面」 / "make it a page", put your last choice on an `--local` page.
  It gives up after twice in a session — if the message
  really is not a decision for the user, say so in one line and stop. The same
  hook sends back any reply that hands over localhost as the only preview link
  when the session is confirmed remote; local and unknown sessions may keep it.
- The last two treat a session as remote when it started through Happy, or when
  the latest message came from the Claude phone app, or after a user-confirmed
  `mp remote on`.
- In Antigravity, `hooks.json` binds the same rules to `SessionStart`,
  `PreInvocation` (recording `远端`/`本机`), `PreToolUse` (`ask_question` and
  file/shell secret checks), and `Stop` (reading `transcript.jsonl` and
  `transcript_full.jsonl` when truncated, checking via `ANTIGRAVITY_CONVERSATION_ID`).

## HTML replies (`mp html on`)

A switch the user flips, for every session on this machine: `mp html on`,
`mp html off`, `mp html status`. Off by default. Run it when they ask for it —
"复杂的回复用网页给我", "以后长回答都出 HTML" — and never on your own.

While it is on, use a temporary page when the reader needs to compare, follow changes or weigh alternatives. Follow *Writing the page* and build the temporary `<name>.src.html` (in Antigravity, keep `.src.html` and build intermediates in `<artifactDirectoryPath>/scratch/` so the workspace stays clean). Brief answers stay in chat. A report can stand on its own. Then:

- At this computer: show it with the host's own way of rendering an HTML file
  if it has one (a send-file tool with a render display; in Antigravity, write
  the built `.html` to `<artifactDirectoryPath>/<name>.html` via `write_file`
  with `UserFacing: true` in `ArtifactMetadata`, or link it), otherwise give its
  absolute path as a link.
- Confirmed remote: `mp start --serve <built file>` and hand over the preview URL
  as a bare line. If the mode is unknown, ask the device question only now,
  before delivering the prepared page.

End the turn with one line of conclusion and the link, not the reply again.
Short answers, code the user will copy, and logs stay in the chat. A decision
the user has to make is still an `mp interaction ask` page, not a report.

The SessionStart hook says this at the top of every session while the switch
is on; the Stop hook sends back a long structured reply written in the chat
anyway. If it is not worth a page, say so in one line and stop.

## Safety

- Never expose a terminal, ChatGPT, or the preview tool itself.
- Treat the URL — now issued as `?__mp_token=<token>`, with the older `?t=`
  form still accepted for links already sent — as a bearer credential.
- Do not share the token or preview URL with anyone who should not access the app.
- Stop the preview when finished.
- Do not use this workflow to access data without authorization.
