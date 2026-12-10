@AI-Dev-Shop/AGENTS.md

If the line above was not auto-expanded by your tool, read `AI-Dev-Shop/AGENTS.md` now for full operating instructions. Treat `AI-Dev-Shop/` as `<AI_DEV_SHOP_ROOT>`.

## Shared lessons (owner 2026-12-10: Jini problems go to Jini)
Before debugging a CI, Codex, Jini-package, packaging or database problem, search the shared lessons for the symptom (don't read them whole): `rg -n "<error text>" /Users/la/Programming/Jini/ADS-memory/shared-lessons/`.
- When you hit something other apps' agents will likely hit, add it to `gotchas.md` there.
- Put Jini, AI or cross-app bugs at the END of `inbox.md`, in the format from `README.md`.
- Put workarounds or silenced errors in `ignored-errors.md`.
The Jini session triages these. Message it only for a release blocker.

## Bug root cause: the 5 Whys (owner rule 2026-12-08)
Before fixing any AI-test failure, repeat or same-class bug, or bug seen in more than one app, ask "why?" from the symptom down to a structural Root + Layer (app/Jini/template), with evidence for each why; "the model erred" is never a root. Record the chain in the shared-lessons inbox **5 Whys** field and put one `Root: …` line in the fix commit; full rule: /Users/la/Programming/Jini/ADS-memory/shared-lessons/ai-app-template.md §12b.
