// Small, shared delivery hints. Full workflows belong in the skill, loaded
// only when needed. These hints never authorize new work or a stack change.
export const SCOPE = 'Keep the current task, stack and UI conventions; mp only changes delivery.'

export const PAGE_STYLE = 'For mp pages (decisions and reports, not the app UI): figure, compact table or short list first; keep decision-critical limits visible; check with `mp html build`.'

export function decisionReason(local = false) {
  return `Large user decision: load mobile-preview skill if needed; use \`mp interaction ask${local ? ' --local' : ''} --purpose "<why>" --html <file>\`, share its link as a bare line (not in a code block), then \`mp interaction wait --id <id>\` and act on its JSON. `
    + `If not a decision, keep chat. ${SCOPE}`
}

export const PREVIEW_REASON = 'Confirmed remote user: use `mp start --port <port>` '
  + '(`--dev` for dev servers; `mp start --serve <file>` for HTML) and share its URL with subpath. '
  + 'For decisions use remote `mp interaction ask`. Ignore localhost in code, config or logs. '
  + SCOPE

export function reportReason(remote = false) {
  return 'HTML replies are on (`mp html on`). Use a temp page for complex comparisons or trade-offs; '
    + `if not worth a page, keep chat. Load mobile-preview skill; ${PAGE_STYLE} `
    + (remote ? 'Share `mp start --serve <built file>` URL. ' : 'Use host HTML viewer or file link to built page. ')
    + `Reply with conclusion + link. ${SCOPE}`
}
