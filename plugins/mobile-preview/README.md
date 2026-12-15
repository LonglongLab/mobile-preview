# Mobile Preview for Antigravity, Claude Code and Codex

[操作手册（中文）](https://longlonglab.github.io/mobile-preview/) ·
[Operating manual (English)](https://longlonglab.github.io/mobile-preview/en/)

This plugin helps Antigravity, Claude Code and Codex share previews, screenshots
and decision pages from any project. Install the CLI with `npm i -g mobile-preview-cli`
and use `mp doctor` to check its prerequisites.

For Antigravity IDE and CLI, run the bundled installer after each npm install or
update. In PowerShell, Bash or zsh, run

```sh
node "$(npm root -g)/mobile-preview-cli/scripts/install-antigravity-plugin.mjs"
```

Run `agy plugin list` to verify the version, then start a new session.
For Claude Code and Codex installation, see the [repository README](https://github.com/LonglongLab/mobile-preview#use-it-as-a-plugin).

### Preview a local dev server

```powershell
mp.cmd start --port 8080 --dev
mp.cmd capture --port 8080
mp.cmd stop --port 8080
```

PowerShell reserves `mp` as an alias for `Move-ItemProperty`; use `mp.cmd` in
PowerShell. Other shells can use `mp` directly.

When a task needs a credential from the user — an access key, a password, a
token — it is never asked for in the chat. `mp.cmd secret ask` sends the phone
a form, `mp.cmd secret wait` reports that it was filled in (names and
fingerprints only), and `mp.cmd secret run -- <command>` runs one of the
commands the user ticked with the values in its environment and the output
redacted. No command prints a value; the plugin's PreToolUse hook refuses the
obvious ways of dumping the environment through a run.

When a decision belongs to the user — three or more options to compare, several
values to set, an order to settle, a draft to review — it is not written out in
the chat either. `mp.cmd interaction ask --html <file>` checks a self-contained
HTML page, serves it on a tunnel and prints a link; `mp.cmd interaction wait`
blocks until the phone submits and prints the answers as JSON. A timeout there
is not an error: it exits 0 with `status: "waiting"` and whatever is filled in
so far, because someone thinking about a decision takes longer than a single
call may block. At the desk, `--local` serves the same page on 127.0.0.1 with no
tunnel.

`mp.cmd html on` is a switch for every session on this machine: long replies
with tables or several sections are written as a self-contained HTML page and
handed over as a link, instead of filling the chat. `mp.cmd html off` turns it
back off.

Run `mp.cmd doctor` first when anything looks wrong — it reports each
prerequisite separately, with the command that fixes it. `mp.cmd --help` lists
the commands and `mp.cmd <command> --help` the options of one.

For Vite/Webpack dev servers, use `--dev`. Preview links are issued as
`?__mp_token=<token>`; the older `?t=<token>` form is still accepted so links
already sent keep working, but is no longer issued, because Vite uses
`?t=<timestamp>` for module cache-busting. After the initial session exchange
those module URLs are forwarded normally instead of being mistaken for tokens.

`mp capture` reports failed resource URLs with their HTTP status and resource
type — including the ones the browser only mentions on the console — which
makes a blank page caused by a missing script easier to diagnose. Favicons and
source maps are listed as ignorable rather than mixed in. `--wait-for`,
`--network-idle` and `--full-page` cover SPAs that are not finished rendering
half a second after load.

## Remote sessions

Antigravity loads the top-level `hooks.json`. Its adapter uses `PreInvocation`
to handle device confirmations and `Stop` to check the link the agent hands back.
It supports local HTML artifacts in the IDE and remote previews through Happy.
For `mp start`, `mp interaction ask` and `mp secret ask`, the agent uses
`--foreground` with Antigravity’s `IsDaemon: true` to keep the command running.

Non-interactive and automated CLI runs (`agy -p`/`--print`, `codex exec`, or
processes with `MP_NONINTERACTIVE=1`, `NONINTERACTIVE=1`, or `CI=true`) skip
presentation and delivery hooks (`SessionStart` hints, device confirmation,
question redirection, and `Stop` HTML/decision prompts) while keeping
`PreToolUse` secret protection active. Happy-driven remote sessions remain
interactive; use `MP_NONINTERACTIVE=0` to force interactive hooks on or
`MP_HTML=off` to override global HTML replies for one process.

### Claude Code and Codex

Hook runs are not context injections: successful checks print nothing. Session
hints total at most 2,000 characters (remote + HTML mode), and ordinary resumes
do not repeat unchanged hints. Compaction, clear and fork restore them; changed
settings, project directory or hint text refresh them. The full skill is loaded
only when needed. Hints preserve the current task, stack and project UI; diagram
styling applies to mp pages (decision pages and HTML reports), not the
application's UI. SessionStart only treats a session as remote from Happy
detection or the user's manual choice; the desktop app's per-message phone flag
is read later in the turn, never at session start.

Question and Stop hooks share one presentation correction per known user turn
(host turn id, or a UserPromptSubmit marker that reuses the host turn id when
there is one). The question hook has no per-session cap. The Stop hook's
after-the-fact decision corrections keep a two-per-session cap that resume does
not reset. Two checks are never silenced by these presentation limits: secret
protection, and the remote preview guard (a localhost link for a confirmed
remote user does not open, so it is corrected in every turn).

The plugin also installs a `SessionStart` hook (`hooks/hooks.json` →
`hooks/session-start.mjs`), which Claude Code and Codex both pick up. In a
session started through Happy — where the user is on a phone and `localhost`
resolves to the phone itself — it states up front that a local address cannot be
handed over and that the app has to be exposed through `mp` first. Local
sessions get nothing.

Under Claude Code the check is a few environment variables. Under Codex nothing
in the environment says "happy", so the hook reads the process tree, where the
happy CLI is an ancestor of the session; that path costs about 0.8s and is only
taken when the environment could not answer.

Two more hooks push a decision onto a page rather than into the chat: a
`PreToolUse` on `AskUserQuestion` / `request_user_input`, which refuses a
question carrying three explained options or two substantial ones, and a `Stop`
hook that catches a long message ending in a question when no page is open. On
Codex the second matters more than the first — that host's own instructions
steer a must-answer question into prose instead of a tool call. If the device
is unknown, ordinary preference questions pass through. Never ask about devices
at session start; ask only when HTML delivery is needed and the mode is still
unknown. The exact answer `远端` or
`本机` is saved by a `UserPromptSubmit` hook. Later decision hooks use that
choice across sessions. Remote decisions use an `mp interaction` page, and
local decisions use the same page with `--local`. When switching devices, use
`mp remote on` or `mp remote off`. Add `--session <id>` for a single session.

The Claude desktop app's own remote — the phone app driving a session on this
machine — is decided per message instead, since the same session moves between
desk and phone. Nothing the session can see differs; the one signal is
`steeredByRemoteClient` in the app's metadata for the session
(`%APPDATA%\Claude\claude-code-sessions\…\<CLAUDE_CODE_HOST_SESSION_ID>.json`),
which the app writes 6–25 seconds after the message. So it is read by the two
late hooks only, never at the start of a turn.

Codex Remote has no reliable per-message sender marker available to the
plugin. The manual choice fills that gap for substantial decisions. Preview
links only require an `mp` link when remote use is confirmed. Local and unknown
sessions may use localhost or the host's native viewer. Preview corrections
spend neither the two decision-page attempts nor the per-turn correction cap.

**Codex will not run the hook until you trust it.** New and modified hooks are
reviewed at startup in the Codex TUI; until then they are skipped silently.
Trust it once locally and Happy-driven Codex sessions inherit that trust.

The repository-local marketplace entry is in `.agents/plugins/marketplace.json`.
