# Create studio

## Authoring flow

1. **Open Create.** The navbar opens the studio. Show creation options from the [Create hub manifest](create-contract.md) and a list of the user's drafts. A direct draft link restores the last saved revision after checking workspace access.
2. **Scaffold.** The author selects a kind and fills in its required fields. The handler generates an editable draft through the shared engine's artifact APIs. Save revisions with the selected kind and schema version. If scaffolding fails, preserve the author's inputs and show the error beside the failing field or step.
3. **Preview.** Render an immutable draft revision with fixture data. Show the revision being previewed and refresh explicitly when the draft changes. For artifacts without a visual surface, preview the inputs, outputs, and declared effects.
4. **Sandbox test.** Run the current revision through the shared engine's validator and isolated test runner. Show fixture results, declared effects, and actionable errors. Route external effects to fixtures during tests. A passing result belongs to the tested revision and becomes stale when the draft changes. Preview and test cannot modify installed artifacts or live workspace data.
5. **Publish.** Review the exact revision, version, destination, and visibility in a confirmation screen. Require passing validation and sandbox checks for that revision before submitting it. Keep the draft editable while submission is pending and preserve the submitted snapshot. Display the destination's status and provide a link when the release becomes available.

Save the current step and draft revision so authors can leave and resume. Keep the publish action disabled while a submission is pending. After a timeout, reconcile against the original submission identifier before offering a retry. Surface review feedback alongside the submitted revision and let the author submit a new revision.

Creation options ship as agent plugins. Installed plugins are on by default under the existing product policy. Any assistant-initiated deletion requires a visible approval card.
