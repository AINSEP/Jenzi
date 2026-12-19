# Filed designed Jini behaviour as a gap (2026-12-19)
What: after CI "Missing runs" on PR #22, I read recorder.js, saw a random traceId when only parentTrace is set, and sent jini-98 a "default traceId to parentTrace" spec. jini-98 showed it is designed (recorder.ts:59 doc; runs.parent_trace_id; readTraceTimeline walks the chain).
Cost: one wrong gap spec, a peer correction.
Lesson: before filing a Jini gap, read the option's doc comment and the matching reader, not only the writer.
