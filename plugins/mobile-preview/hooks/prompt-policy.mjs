// Small, shared delivery hints. Full workflows belong in the skill, loaded
// only when needed. These hints never authorize new work or a stack change.
export const SCOPE = 'Follow the current task, project instructions, stack and UI conventions; mp only changes delivery.'

// Applies to every page mp hands over (decision pages and HTML reports), never
// to the application's own UI.
// The figure rules themselves live in the skill; this only says they exist
// and that `mp html build` checks them, so the hint stays one line.
export const PAGE_STYLE = 'For mp pages (decisions and reports, not the app UI): answer first with a figure, compact table or short list; keep decision-critical limits visible; check with `mp html build`.'

export function decisionReason(local = false) {
  return `Large user decision: load the mobile-preview skill if needed; use \`mp interaction ask${local ? ' --local' : ''} --purpose "<why>" --html <file>\`, share its link as a bare line (not in a code block), then \`mp interaction wait --id <id>\` and act on its JSON. `
    + `If not a decision or only a simple question, keep chat. ${SCOPE}`
}

export const PREVIEW_REASON = 'Confirmed remote user: for a page they need to open, use `mp start --port <port>` '
  + '(`--dev` for dev servers; `mp start --serve <file>` for HTML). Share its URL, preserving the subpath. '
  + 'For decisions share the remote `mp interaction ask` link. Ignore localhost in code, config values or log lines. '
  + SCOPE

export function reportReason(remote = false) {
  return 'HTML replies are on (`mp html on`). Use a temp page for changes, comparisons or trade-offs that are hard to follow in chat; '
    + 'if not worth a page, keep chat. Never move the text into a page; load the mobile-preview skill. '
    + `${PAGE_STYLE} `
    + (remote ? 'Share the `mp start --serve <built file>` URL. ' : 'Use the host HTML viewer or a file link to the built page. ')
    + `In chat: one line of conclusion and the link. ${SCOPE}`
}
