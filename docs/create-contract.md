# Create hub manifest

The Create hub reads a common manifest to list creation options and delegates validation and creation to the selected kind. Ship each new creation option as an agent plugin. Keep the manifest as hub metadata and let each kind use the engine's existing manifest and validation when it creates an artifact.

## Base manifest, version 1

| Field | Contract |
| --- | --- |
| `schemaVersion` | Required integer. Version 1 readers support the value `1`. |
| `id` | Required stable lowercase slug, unique within the owning plugin. The hub identifies an option by the installed plugin ID and slug together. Use 1–64 lowercase ASCII letters, digits, and single hyphens between groups. |
| `kind` | Required discriminator. Version 1 proposes `app`, `design-board`, and `agent-plugin`. |
| `title` | Required display label for the creation option, trimmed to 1–100 characters. |
| `description` | Optional plain text describing the result, up to 300 characters. |
| `config` | Required object validated by the handler registered for the kind. |

```json
{
  "schemaVersion": 1,
  "id": "blank-board",
  "kind": "design-board",
  "title": "Blank design board",
  "description": "Start with an empty canvas.",
  "config": {}
}
```

## Per-kind contracts

| Kind | Manifest configuration | Create input | Result |
| --- | --- | --- | --- |
| `app` | Optional `defaultPlatform` constrained to platforms accepted by the existing app creation action. | Name and platform. | Existing app ID. |
| `design-board` | Empty object in version 1. | Existing app ID and board title. | App ID and new board ID. |
| `agent-plugin` | Empty object in version 1. | Draft `plugin.json` and package files using the existing agent plugin specification. | Draft reference and any validation warnings. |

Default the platform to the host's existing starter default when the option omits it. Treat manifest defaults as editable form values. Creation uses the validated form values submitted by the user. Return the host identifier so the hub can open the result through its normal navigation. Validate the plugin draft with the shared agent plugin validator. The plugin kind needs a draft workspace writer before its handler can be offered. Installation consumes an existing package and is a separate action.

## Validation and lifecycle

1. Discover options from enabled agent plugins and validate the base fields. An unsupported version or kind makes that option unavailable with a diagnostic. Other valid options remain visible.
2. Dispatch by the registered kind. Validate the configuration before showing the option and validate submitted inputs again before creating anything. Return field-level validation errors where available.
3. Submit through the existing host action. While the request is pending, disable repeat submission. Once a result is known, link to its identifier. After an ambiguous failure, reconcile using the original operation ID when the action supports it. Otherwise show that the result is unknown and offer to open the relevant list so the user can check before retrying.
4. Retain published manifest semantics within a schema version. Add optional fields with stable defaults. Increment the version for breaking changes and keep readers for supported versions.

A manifest describes creation only. Plugin activation follows the host default and this contract grants no permissions. Deletion initiated by the assistant still requires a visible approval card. A plugin draft stays in the draft workspace until installation or publication is explicitly requested.

## Assistant authoring protocol

A `create-<kind>` skill guides the user through authoring an artifact. The Create hub manifest describes a selectable option. The artifact retains the manifest and entry points defined by its own shared engine contract.

1. **Discover.** Find the enabled agent plugin that declares the skill and read its instructions. Identify the artifact kind, existing draft if any, and available authoring, preview, validation, and store actions.
2. **Guide and scaffold.** Confirm the intended result with the user. Reuse a compatible draft or scaffold the minimum files in an editable draft. Use the kind's manifest and include `tools.ts` when the artifact exposes tools. Preserve existing files and require a visible approval card for any deletion.
3. **Preview.** Open the draft through the kind's preview action when available. Show the user what would be created and iterate on their feedback. Report unavailable previews explicitly.
4. **Validate.** When the user says the draft is ready, run the kind's checks on the exact revision they reviewed. Report failures, warnings, and unavailable checks. After any edits, rerun the checks against the new revision. Publishing stays available whatever the result; show failed, stale, or unavailable checks as warnings. A "require passing checks before publishing" setting, off by default, turns them into a requirement.
5. **Publish to store.** Present the revision, its check results, and the destination. Keep the result as a draft until the user explicitly requests publication and completes any confirmation required by the store action. Report the resulting store identifier only after the action confirms success. If the outcome is ambiguous, reconcile with the store before retrying.

A skill declares its kind, scaffold inputs, preview and validation actions, and the store action it expects. These may be instructions that resolve actions through the existing tool catalog. The skill introduces no new permissions. If an action is unavailable, report the missing capability and keep the draft available for the user.

## Artifact validation

Resolve the validators through the shared engine or an existing host action that delegates to it. Record the draft revision, each check outcome, and actionable diagnostics. A missing required validator leaves the draft unverified. Keep these checks separate from the host's activation settings.

| Kind | Required checks |
| --- | --- |
| Theme | Run the shared theme package validator. Check the manifest, asset references and package limits. Verify required design tokens resolve in both light and dark schemes and that a preview consumes those tokens through the existing theme bindings. |
| Plugin | Run the shared plugin manifest and package validator. Verify each declared entry resolves within the package and matches the supported runtime contract. For plugins that provide `tools.ts`, typecheck the entry and exercise registration and representative calls in the supported isolated test host. Verify tool schemas, host-mediated operations, and that deletion requests surface the visible approval card before any mutation. |
| Resource | Validate the artifact against its declared schema and verify that migration reaches the current schema using representative data from supported prior versions. Check that retrying after an interrupted migration preserves data and that invalid input yields actionable errors. |

Plugin checks verify package correctness and runtime compatibility. Valid plugins are on by default under the host's existing activation behavior. The authoring contract adds no default-deny policy, capability allowlist, or per-tool opt-in.

## Distribution

Ship the first-party authoring skills in a bundled agent plugin under the shell's existing server guidance directory. The plugin contains one `plugin.json` and a `skills/<skill-name>/SKILL.md` entry for each supported kind, starting with `create-theme` and `create-plugin` after protocol approval. Keep the reusable authoring template in the documentation so it stays outside skill discovery.

Register the bundle with the existing guidance seeder when the skills are approved and their required host actions are available. Discover it through the installed agent plugin catalog and load individual skills on demand. Additional kinds can ship in their owning agent plugins using the same layout and lifecycle.
