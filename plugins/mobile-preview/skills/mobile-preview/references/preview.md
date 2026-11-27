# Preview Workflow Reference

On Windows PowerShell use `mp.cmd` (because `mp` aliases `Move-ItemProperty`); in Command Prompt, Git Bash, or POSIX shells use `mp`.

## Prerequisites

One-time setup on the host machine:

```powershell
npm i -g mobile-preview-cli
npx playwright install chromium
winget install --id Cloudflare.cloudflared
```

From a git checkout instead: `npm install` then `npm link`.
Before guessing at setup failures, run `mp.cmd doctor` (or `plugins/mobile-preview/scripts/check-prerequisites.mjs` if `mp` is not on `PATH`).

## Showing a Static Page vs Running App

- **Static HTML page or built folder (`--serve`)**: No manual HTTP server needed.
  ```powershell
  mp.cmd start --serve .\report.html
  ```
  `--serve` picks a free port and hosts inside the preview daemon (which stops automatically with the preview). Pass a directory when the page loads sibling assets; a single file is served alone. `--serve` refuses `--port` and `--dev`.

- **Running app (`--port`)**:
  1. Start the app as a **detached** background process so the conversation never hangs waiting on a child process exit:
     ```powershell
     Start-Process -WindowStyle Hidden -FilePath cmd.exe -ArgumentList "/c", "npm run dev" -WorkingDirectory <app-dir> -RedirectStandardOutput <log>
     ```
     (On POSIX: `nohup <cmd> > <log> 2>&1 &`). Never leave untracked servers running on ports after finishing.
  2. Run `mp.cmd start --port <port>` (built app) or `mp.cmd start --port <port> --dev` (Vite/Webpack dev server). Add `--ttl <min>`, `--grace <min>`, or `--json` as needed (`--grace` defaults to `--ttl`).
  3. **In Antigravity (`run_command`)**: Antigravity wraps `run_command` in a Windows Job Object (`KILL_ON_JOB_CLOSE`), so a background daemon exits as soon as `run_command` finishes. Add `--foreground` (`mp.cmd start --serve .\report.html --foreground` or `mp.cmd start --port <port> --foreground`) and run with `IsDaemon: true` (`WaitMsBeforeAsync: 10000`). Stream stdout directly instead of capturing it into `$raw = (...)` so the URL appears in the task log while the command stays alive.
  4. Return the printed URL (`?__mp_token=<token>`) as a **bare line of its own** — never wrap it in backticks or a code block, so phone clients can tap and copy it. Legacy `?t=` tokens are accepted only for older links; never issue them (`?t=` is reserved for Vite module URLs when the `mp_session` cookie is present).
  5. Inspect active slots with `mp.cmd status` and tear down with `mp.cmd stop --port <port>` (and stop any app server you started).

## Capturing & Debugging

```powershell
mp.cmd capture --port <port> --network-idle --full-page
```

Key flags:
- `--device "<name>"` (default `iPhone 13`, e.g. `"iPhone 15 Pro"`, `"Pixel 7"`)
- `--wait-for "<selector>"`, `--wait-ms <n>`, `--network-idle` (wait for SPAs/APIs)
- `--full-page`, `--strict` (exit non-zero on console/network errors)
- `--steps <file>` (ESM default-exporting `async (page) => {}`), `--video` (requires `ffmpeg`)

Inspect `FAILED REQUESTS` in `mp capture` output for failing asset URLs/status codes (favicons and source maps are listed separately as ignorable). Repeat captures number screenshots sequentially (`shot-1.png`, `shot-2.png`, ...).

## Frontend Dev Notes

- Phone browsers treat `127.0.0.1` as the phone itself: use relative `/api/...` paths proxied by the dev server instead of hardcoded `127.0.0.1` backend URLs.
- Tunneling does not forward WebSockets/HMR: ask the user to reload the phone after edits.
