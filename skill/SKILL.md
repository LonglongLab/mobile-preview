---
name: mobile-preview
description: 'Use when previewing or screenshotting a local app on a phone or remote session (including Happy) where localhost/127.0.0.1 cannot open, collecting credentials via mp secret, creating decision pages via mp interaction, or toggling HTML replies via mp html. Triggers: "on my phone", "手机上看看", "preview", "预览", "screenshot", "截图", "localhost 打不开", "stop the preview", "关掉预览", "mp secret", "mp interaction", "做成页面", "make it a page", "用网页输出", "html replies".'
---

# mobile-preview

Delivery-only helper: keep the current task, project instructions, tech stack, and UI conventions unchanged. In Windows PowerShell, call `mp.cmd` instead of `mp` (PowerShell aliases `mp` to `Move-ItemProperty`).

## Device Mode

- Only confirmed remote sessions require a tunnel link. Unknown or local mode allows localhost and host HTML previews without opening a public tunnel automatically.
- Never ask local vs remote at session start or before ordinary questions. Ask only when HTML delivery is actually needed and device mode is still unknown (`你是在远端还是本机操作？请回复「远端」或「本机」。`).
- Mode persists globally via `mp remote on`, `mp remote off`, `mp remote status`, `mp remote reset` (pass `--session <id>` only for a single session override).

## App & Static Page Previews

- **Static page/folder**: `mp start --serve <path>` (self-hosted daemon, closes with preview; refuses `--port` and `--dev`).
- **Running app**: Start detached (`Start-Process -WindowStyle Hidden` on Windows / `nohup ... &` on POSIX), then run `mp start --port <port>` (`--dev` for Vite/Webpack dev servers, `--ttl <min>`, `--grace <min>` defaulting to `--ttl`). Stop your app process alongside `mp stop`.
- **Foreground mode (`--foreground`)**: In hosts whose command runner terminates child processes on exit (e.g. Antigravity `run_command` on Windows), pass `--foreground` to `mp start`, `mp interaction ask`, or `mp secret ask` and launch it as a daemon tool call (`IsDaemon: true`, `WaitMsBeforeAsync: 10000`) without capturing stdout into a shell variable.
- **Inspect & capture**: `mp capture --port <port>` (`--network-idle`, `--wait-for "<selector>"`, `--full-page`, `--strict`, `--video` if `ffmpeg` is installed); `mp status`, `mp doctor`.
- **Rules**: Always print preview URLs (`?__mp_token=<token>`) on a **bare line of their own** (no code blocks or backticks). Use relative `/api/...` proxy URLs (phones treat `127.0.0.1` as the phone); HMR WebSockets do not forward through tunnels.

## Credentials (`mp secret`)

When the task needs passwords, API keys, tokens, or database URLs:
1. Run `mp secret ask --purpose "<why>" --field NAME[:secret|:text|:multiline] --use "<cmd>"` and return the printed link on a bare line.
2. Run `mp secret wait --id <id>` (reports length & SHA-256 prefix only), then `mp secret run --id <id> -- <cmd>` (exact approved command).
3. Clean up with `mp secret forget --id <id>`.

Never request or print secrets in chat, wrap runs in `sh -c`/`cmd /c`/`powershell -Command`/`node -e`, print env vars, or read rendered config files or the vault (`mp secret peek` / `mp secret saved` inspect safely). For config files that require literal values, use `{{mp:NAME}}` templates with `--render TPL=OUT` (output must be in `.gitignore`).

## Decision Pages & HTML Replies

Use `mp interaction` for 3+ explained options, 2+ values, ordering, or >1 screen of review (keep simple yes/no in chat). Toggle complex HTML replies globally via `mp html on|off|status` only when requested.

- **Build & validate**: Write `<name>.src.html` with native HTML/CSS (`<h1>` conclusion first, `<table>`/`<ul>`/`<details>`, optional pure-CSS `<link rel="stylesheet" href="mp-kit.css" data-mp-kit>`, inline `<svg>`) and run `mp html build <name>.src.html` (`--out`, `--no-browser`, `--json`). Enforce single file ≤ 300 KB, zero external/sibling fetches, no `<script type="module">`/`<form action>`/`<base href>`, no `window.MP`/`MP_REQUEST`, and zero horizontal overflow at 390 px. Scale bars against their true denominator, label ratios with denominators, and encode status with shape/label + color.
- **Ask & wait**: `mp interaction ask --purpose "<why>" --html <built.html>` (add `--local` at this machine) → `mp interaction wait --id <id>`. Never serve decision pages via static server or `file://` (buttons only work on `ask` links; use the printed `127.0.0.1` URL for local viewing). Handle `waiting` (wait again), `expired_link` (re-ask with `--id`), and pasted `【mp interaction 回传 ...】`/`mp-answer:` chat blocks directly then run `mp interaction close --id <id>`.

## Safety

- Never expose a terminal, ChatGPT, or `mp` itself; treat tokenized preview URLs as bearer credentials and run `mp stop` when finished.
