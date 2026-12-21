# Codex Cloud send never started; draft blocked the shared composer (2026-12-11)
- What: I closed the tab after the composer showed "Starting chat", but the evals task never started. The draft sat in the shared composer until the steward flagged it; other apps waited and the eval job lost about 40 minutes.
- Why: I treated the echoed prompt plus a new-thread URL as "running".
- Guard idea: wait for "Thinking" or a spinner, then confirm New chat is empty before closing (added to Jini cross-app learnings in JPL).
