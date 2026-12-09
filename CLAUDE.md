@AI-Dev-Shop/AGENTS.md

If the line above was not auto-expanded by your tool, read `AI-Dev-Shop/AGENTS.md` now for full operating instructions. Treat `AI-Dev-Shop/` as `<AI_DEV_SHOP_ROOT>`.

## Shared gotchas (TEMPORARY cross-product link, owner 2026-12-05; remove later)
Before debugging a CI, Codex, Jini-package, packaging or database problem, search the shared gotchas file for the symptom (don't read it whole): `rg -n "<error text>" /Users/la/Programming/Tovu/docs/gotchas.md`. When you hit something other apps' agents will likely hit, add an entry there in its format. This local path links products together on purpose for now; it is scheduled to be replaced, so don't build on it.

## Bug root cause: the 5 Whys (owner rule 2026-12-08)
Before fixing any AI-test failure, repeat or same-class bug, or bug seen in more than one app, ask "why?" from the symptom down to a structural Root + Layer (app/Jini/template), with evidence for each why; "the model erred" is never a root. Record the chain in the Tovu bug-inbox **5 Whys** field and put one `Root: …` line in the fix commit; full rule: /Users/la/Programming/Tovu/docs/ai-app-template.md §12b.
