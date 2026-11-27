# Credentials Workflow Reference

Never ask for passwords, API keys, tokens, or database URLs in chat, and never try to print or read secret values back into context.

## Standard Flow

1. **Request values and declare intended commands**:
   ```powershell
   mp.cmd secret ask --purpose "配置 OSS 上传" --field OSS_ACCESS_KEY_ID --field OSS_ACCESS_KEY_SECRET --field OSS_BUCKET:text --use "npm run deploy" --use "node scripts/check-oss.js"
   ```
   - Field kinds: `:secret` (default, masked & redacted), `:text` (visible, e.g. bucket name), `:multiline` (textarea, e.g. PEM key).
   - Declare all `--use` commands upfront. If credentials were saved for this project earlier, `ask` may return immediately (`used saved values — no phone needed`) or print a one-tap confirm link (`--refill` forces re-entry).
   - In Antigravity (`run_command` kills background children on exit), add `--foreground` (`mp.cmd secret ask --purpose "..." --field NAME --use "..." --foreground`) and run `ask` with `IsDaemon: true` (`WaitMsBeforeAsync: 10000`, without capturing stdout into a shell variable).
2. **Send the printed link** on a **bare line of its own** with one sentence describing the purpose.
3. **Wait for submission**:
   ```powershell
   mp.cmd secret wait --id <id>
   ```
   Reports field lengths and 8-hex SHA-256 prefixes — never secret values.
4. **Run approved commands**:
   ```powershell
   mp.cmd secret run --id <id> -- npm run deploy
   ```
   Command must match an approved `--use` word-for-word. Secrets are injected via env vars and stdout/stderr are redacted (leave keys empty in `.env` so dotenv does not clobber them).
5. **Need more commands later?**: `mp.cmd secret ask --id <id> --use "<command>"` (if "AI 自动审批" is enabled on the phone, an independent reviewer may approve automatically or ask the user; if `declined by the user`, do not rephrase to bypass — ask in chat). Never run `mp.cmd secret forget --auto` unless the user asks.
6. **Clean up**: `mp.cmd secret forget --id <id>` (`mp.cmd secret status` / `mp.cmd secret saved` inspect active/saved slots safely).

## Strict Guardrails

- **Never wrap runs** in `sh -c`, `cmd /c`, `powershell -Command`, `node -e`, or commands that print env vars (blocked by hooks).
- **Never read rendered files or the vault**: hooks block access to the vault directory and rendered config files.

## Config Files (Pick First That Works)

1. Tool reads env vars natively (`${VAR}`, `dotenv`, `env()`) → omit the value in the file and inject via `mp secret run`.
2. Tool has a configure step reading env/stdin → run that step through `mp secret run`.
3. Tool requires a literal file → author a template using `{{mp:NAME}}`, `{{mp:NAME|json}}`, or `{{mp:NAME|url}}` placeholders, declare `--render TPL=OUT` (or `--render-keep TPL=OUT` — output file must be in `.gitignore`), run via `mp.cmd secret run --id <id> --render TPL=OUT -- <cmd>`, and inspect safely with `mp.cmd secret peek --id <id> <file>`.

Remind the user once that scoped credentials (sub-account, STS token, single-schema user) bound blast radius.
