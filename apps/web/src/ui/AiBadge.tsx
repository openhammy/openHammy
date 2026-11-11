/**
 * The small "AI" label on a workout or a plan entry that an AI app created through the AI connection, so the
 * rider can tell what came from the AI from what they made. Screen readers hear "made by an AI".
 */
export function AiBadge() {
  return (
    <span className="ai-badge" title="Made by an AI app">
      <span aria-hidden="true">AI</span>
      <span className="sr-only">made by an AI</span>
    </span>
  )
}
