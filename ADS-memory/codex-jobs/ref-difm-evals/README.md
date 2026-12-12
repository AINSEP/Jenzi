# evals

All hand-check and chat-test scripts MUST use `evals/lib/chat-check.mjs`.
No ad-hoc scratch scripts, no sleep loops, no waiting on process exit.
It owns approval-card clicks, per-turn timeouts, a hard watchdog and a browser shutdown that really exits.
Prove it works with `node evals/lib/chat-check.selftest.mjs` (no engine needed).
Use ports other than 5176 and a throwaway data folder.

In a scenario, add `"referenceDocument": "Exact document title"` to a chat turn to paste the matching Office document's `DOC:` reference into that message. Use this on each turn that needs access to the document.
