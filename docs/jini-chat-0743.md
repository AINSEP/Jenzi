# Chat behavior in Jini 0.7.43

This review compared Jenzi's chat adapter with the published Jini implementation and changelogs. The three gaps below are in shared chat behavior.

## Text across a tool step

**JINI BUG:** `@jini-ai/chat` treats a tool call as a paragraph boundary in `assistantContentFromEvents`. Its changelog describes this behavior, and the live renderer also splits tool steps into separate blocks. Jenzi's `joinAssistantDelta` adds another separator in some cases. Removing that separator alone leaves the shared transcript and renderer behavior in place.

A regression should feed a text fragment, a tool call and result, and the rest of the same sentence. The reply and copied text should preserve the original whitespace. A second case should retain a blank line explicitly sent by the model.

## Quiet run notice

**JINI BUG:** `@jini-ai/daemon` emits a nonterminal `slow_running` event. Jenzi's adapter omits it, and `@jini-ai/chat/core/run-events` has no translation for that event. The shared chat event and view need to represent the notice before Jenzi can forward it. The notice should leave the turn active and should not reset the CLI inactivity watchdog.

## Progressive model discovery

**JINI BUG:** `@jini-ai/agent-runtime` yields settled rows through `detectAgentsStream`, and Jenzi already exposes those rows over SSE. `@jini-ai/chat`'s runtime picker consumes one promised list and provides no callback for partial rows during an outstanding scan. It already retries an unanswered initial load and catalogs reported as pending. A streaming picker contract should preserve ready rows and let the shared retry policy resume an interrupted scan.
