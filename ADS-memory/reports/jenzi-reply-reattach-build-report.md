# Jenzi reply reattachment build

- Base `7d3ff83`. Pinned `@jini-ai/chat@0.7.8` exposes `ChatTransport.startRun`, `reattachRun`, `fetchRunStatus` and `useRunStream`. No Jini changes.
- Red, Start — “Start must return 202 and a stable receipt before the held tool is released” (`400 !== 202`).
- Red, lost receipt — “A lost start receipt must be recoverable by scoped reply ID” (`400 !== 200`).
- Red, reload — “The dock must use a durable start so an in-flight reply can survive reload” (called legacy `agent.reply`).
- Red, Stop — “Stop needs a run owned by the shell, not by the follower connection” (`400 !== 202`).
- Green run 1 — all four named cases `ok`, `# pass 4`, `# fail 0`.
- Green run 2 — all four named cases `ok`, `# pass 4`, `# fail 0`.
- Whole startup timing file — 11 passed, 1 pre-existing inventory TODO. Dock parity — 20/20, including the watchdog and history.
- TypeScript passed. Boundaries passed with 9 reviewed findings and no allowance changes.
- Preview Repair 10/10 across React and Expo port ranges, AI Providers 8/8, Antigravity approval 1/1, engineering chat 2/2, cross-page chat 1 pass plus 1 existing TODO. Desktop history smoke skipped (no Electron binary).
