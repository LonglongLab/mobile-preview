// Small, shared delivery hints. Full workflows belong in the skill, loaded
// only when needed. These hints never authorize new work or a stack change.
export const SCOPE = 'Follow the current task, project instructions, stack and UI conventions; mp only changes delivery.'

// Applies to every page mp hands over (decision pages and HTML reports), never
// to the application's own UI.
export const PAGE_STYLE = 'For mp pages (decisions and reports, not the app UI): big pictures and few words; let the main picture show the relationship, details folded away. Keep decision-critical limits visible.'

export function decisionReason(local = false) {
  return `Large user decision: load the mobile-preview skill if needed; use \`mp interaction ask${local ? ' --local' : ''} --purpose "<why>" --html <file>\`, share its link as a bare line (not in a code block), then \`mp interaction wait --id <id>\` and act on its JSON. `
    + `If not a decision or only a simple question, keep chat. ${SCOPE}`
}

export const PREVIEW_REASON = 'Confirmed remote user: for a page they need to open, use `mp start --port <port>` '
  + '(`--dev` for dev servers; `mp start --serve <file>` for HTML). Share its URL, preserving the subpath. '
  + 'For decisions share the remote `mp interaction ask` link. Ignore localhost in code, config values or log lines. '
  + SCOPE

export function reportReason(remote = false) {
  return 'HTML replies are on (`mp html on`): put this long structured reply in a self-contained temp HTML file (inline CSS, no external resources). '
    + `${PAGE_STYLE} `
    + (remote ? 'Share the `mp start --serve <file>` URL. ' : 'Use the host HTML viewer or an absolute file link. ')
    + `Finish with 2–3 lines and the link. If not worth a page (code/logs), keep chat. ${SCOPE}`
}
