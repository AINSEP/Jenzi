# Codex build quit because the machine was busy

- **What:** the build brief said "only run when load < 16" but not what to do otherwise. With load at 70–77 from other sessions, Codex stopped after step 1 and called the build partial. That cost a relaunch.
- **Fix:** every build brief now carries a WAITING RULE: poll every 60 seconds for up to 3 hours, keep coding meanwhile, never end the job because of load.
- **Guard idea:** add the waiting rule to RULES-every-job.md, if the owner agrees.
