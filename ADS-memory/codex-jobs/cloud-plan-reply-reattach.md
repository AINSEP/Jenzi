<<SUBAGENT_DISPATCH>> Codex Cloud task plan-reply-reattach. This is a plan only, with no product code. Kept-red case: "The reply stream cannot reattach after client timeout". Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL). agent.reply returns SSE headers but no durable run ID before the client deadline, and restored in-flight messages show as canceled (apps/shell/server/api.ts, features/chat/src/react/hooks.ts).

Use the Open Marketing fix if the cloud checkout contains it. Ask the Coordinator for cross-app context from JPL when needed. Then check what Jini chat already offers for start/follow/run ids and cite Jini/CAPABILITIES.md.

Write ADS-memory/reports/plans/reply-reattach.md, 30 lines or fewer:
- the split between starting a run and following it;
- the idempotency key;
- where the run ID is persisted;
- how a client reattaches after a timeout without resending;
- what a restored in-flight message shows;
- the files that change and estimated lines;
- whether Jini needs a change first;
- the named red cases.

Push only that file.
