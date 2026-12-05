# Why comments keep lying here, and the one question that catches it

Derived 2026-09-05 from **seven** false or misleading comments found in a single day
across Jini, Tovu and Zana. Every one of them cost someone real time; four of them
misled an agent or a session into a wrong conclusion.

## The seven

| Where | Said | Truth |
|---|---|---|
| `ui/.../RemixIcon.tsx:26-29` | "Vite/Rollup/webpack all rewrite this correctly at build time" | None of them do. **Four** separate hosts each hit it, each invented the same private workaround, none reported it — because the comment said their setup must be the problem |
| `cms/README.md` | "Status: placeholder. No implementation yet." | 21,718 lines of source. Misled an agent into reporting the package empty |
| `tovu-learnings.md` item 7 | "chat-react ships zero CSS" | True for two components, false for `<ChatPane>`, which injects a full theme. Misled one session twice |
| `admin/core/ports/menus.ts` header | Headline implied "a second host" is the trigger | Actual trigger is *a second host needing a fifth kind*. Nearly resolved a deferred design decision that hadn't fired |
| `tokens.css:103-107` (ours) | "Nothing regresses: tabbed-dialog.css declares its own value later in the cascade, so it still wins" | Exactly backwards. Written as a reassurance, never measured. 18 of 27 tokens changed |
| `cms/content-types/agent-tools.ts:75` | "One of the five supported storage kinds" | Three lines under a self-updating imported enum that now has seven |
| `cms/content-types/index-provisioning.ts` header | "a fixed, hardcoded 5-entry table" — the security rationale of the highest-severity module in the pipeline | **True, and still misleading.** See below |

## The two failure modes are not the same

**Stale fact.** "Five kinds" beside a six-member enum. It leaves behind a **checkable
proposition** — anyone who wonders can count, and the discrepancy announces itself the
moment attention lands on it. Stale facts decay into falsehood and get caught.

**Misnamed invariant.** "A fixed, hardcoded 5-entry table" was accurate the day it was
written and accurate the day it was read. **You can verify it forever and never discover
that the property it describes isn't the one keeping you safe.** It aimed maintainers'
caution at the harmless edit (adding a row) while the actual rule went unnamed, so nobody
could recognise the dangerous edit if they saw it. Misnamed invariants stay true and never
get caught.

Six of the seven were stale facts. The seventh was a misnamed invariant, and it sat on the
security rationale of the most dangerous file in the system.

## The fix is a REVIEW QUESTION, not a writing rule

A writing rule doesn't fire when the sentence is correct. So ask, of any comment that
exists to protect something:

> **Given this comment, which edit would a maintainer refuse?**

If the honest answer is *"none — it describes a state, not a constraint,"* the comment is
decorative and the real rule is still unwritten.

That question is what exposed the *first* correction attempt on `index-provisioning.ts`.
The rewrite said "6 keys and 4 distinct values; the security property is the second
number." That passes any accuracy check — and still answers the question with "none." It
had only swapped which count to worship.

## The format that falls out

1. **State the invariant** — the rule, not the shape.
2. **Name the edit that would violate it.** ← everyone skips this one
3. **Pin that edit with a test.**

Worked example, `index-provisioning.ts`:

1. *Invariant:* this function returns a **value from the table** and never returns,
   echoes, or interpolates its **argument**. One `return`, and it is a table lookup.
   Therefore the set of strings reaching a `CAST(... AS {type})` position is exactly the
   literals in `KIND_TO_CAST_LITERAL` — compile-time constants, whatever an operator, an
   agent, or an attacker supplies. *A 50-entry table would be exactly as safe as a 5-entry one.*
2. *The edit to refuse:* returning, concatenating, or template-interpolating `kind` —
   including a fallback like `?? kind`.
3. *The pin:* `HISTORICAL_DDL_ALPHABET` asserts the reachable value set, and fails loudly
   if a future kind introduces a new literal.

Step 3 was mechanical **once step 2 was stated**. That's the ordering: the test is
downstream of naming the violating edit, which is downstream of the review question.

## Two smaller rules that catch the other six

- **Don't write down what the code already knows.** `agent-tools.ts:75` typed "five" three
  lines below a self-updating imported enum. Read the enum.
- **Don't let a comment predict the world.** "This resolves relative to the module URL"
  describes the code and stays true. "All bundlers rewrite this correctly" is a prediction
  about other people's software, and it rotted into a four-team investigation.
- **When you correct a false comment, say it was false.** The RemixIcon fix now quotes the
  old claim and retracts it by name, so the next reader learns the trap rather than just
  the fact.

**Smell words**, every one of which appeared in a wrong comment today: *always, never, all
bundlers, correctly, handles this, exactly N.*
