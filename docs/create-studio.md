# Create studio

## Authoring flow

1. **Open Create.** The navbar opens the studio. Show creation options from the [Create hub manifest](create-contract.md) and a list of the user's drafts. A direct draft link restores the last saved revision after checking workspace access.
2. **Scaffold.** The author selects a kind and fills in its required fields. The handler generates an editable draft through the shared engine's artifact APIs. Save revisions with the selected kind and schema version. If scaffolding fails, preserve the author's inputs and show the error beside the failing field or step.
3. **Preview.** Render an immutable draft revision with fixture data. Show the revision being previewed and refresh explicitly when the draft changes. For artifacts without a visual surface, preview the inputs, outputs, and declared effects.
4. **Sandbox test.** Run the current revision through the shared engine's validator and isolated test runner. Show fixture results, declared effects, and actionable errors. Route external effects to fixtures during tests. A passing result belongs to the tested revision and becomes stale when the draft changes. Preview and test cannot modify installed artifacts or live workspace data.
5. **Publish.** Review the exact revision, version, destination, visibility, and check results in a confirmation screen. Show failed, stale, or missing validation and sandbox results as warnings. Submission stays available unless the user turns on the "require passing checks before publishing" setting, which is off by default. Keep the draft editable while submission is pending and preserve the submitted snapshot. Display the destination's status and provide a link when the release becomes available.

Save the current step and draft revision so authors can leave and resume. Keep the publish action disabled while a submission is pending. After a timeout, reconcile against the original submission identifier before offering a retry. Surface review feedback alongside the submitted revision and let the author submit a new revision.

Creation options ship as agent plugins. Installed plugins are on by default under the existing product policy. Any assistant-initiated deletion requires a visible approval card.

## Launch artifact kinds

The studio offers **Theme**, **Page**, and **Resource** in that order. Themes and pages give authors an immediate visual preview. Resources give authors a reusable, data-oriented artifact they can preview with sample records.

| Choice | Draft contains | Preview and test |
| --- | --- | --- |
| Theme | Design tokens and appearance settings | Render the same sample surfaces in light and dark modes and validate token references. |
| Page | Layout and component configuration | Render a sample route at narrow and wide widths and validate component and resource references. |
| Resource | A schema and sample records | Show sample records and validate them against the schema. Omit live records and credentials from the release. |

Action and Plugin Bundle follow once the shared runner can show and test action effects and validate bundles and dependencies. These are delivery priorities, so the studio omits a choice until its handler, preview, and tests are available.

Theme, Page, and Resource are studio templates. Their handlers own the mapping from the Create option to the engine artifact. Keep the existing manifest discriminators and version semantics. The existing app and design-board creation contracts remain available to their host flows.

## Authoring modes

Offer both **Guided** and **Developer** modes. Default the user's authoring preference to Guided and remember changes to that preference for new drafts. Let the author switch modes within an existing draft.

- **Guided** starts with forms or a template. AI scaffolding is optional and proposes changes for the author to review before saving. With AI unavailable, templates, manual editing, preview, and sandbox tests remain available.
- **Developer** edits code and the artifact manifest in the same draft. Show validation errors at the source field or file and use the same preview, sandbox, and publish steps.

Both modes use the same draft identifier, revision history, and engine artifact schema. Guided mode edits the fields it supports and preserves other fields and files. If a developer change makes a Guided control unsafe to edit, show it as read-only with a link to Developer mode. Test switching in both directions, preserving developer-only fields, recovering from failed scaffolds, and invalidating test results after either mode edits the draft.

## Architecture review

Route this specification and the [hosted artifact store design](create-hosted-store.md) through System Design / Software Architecture together with the companion creation contract work. Use the [Create hub manifest](create-contract.md) as the integration contract for the review.

- **Host.** Confirm navbar and draft navigation, presentation of approval cards, and the publish confirmation and status views.
- **Shared engine.** Confirm which APIs cover draft revisions, artifact validation, sandbox execution, package verification, and installation. Record any missing contracts with the engine owner before implementation.
- **Hosted store.** Confirm who owns catalog and review state, signing and revocation, release delivery, and entitlement policy.

Capture agreed contracts and ownership in the architecture decision record. Reviewers should walk a revision from scaffolding through publication and installation, including stale test results, interrupted submission, and recovery from a failed update. Record the outcome and unresolved dependencies before scheduling implementation.
