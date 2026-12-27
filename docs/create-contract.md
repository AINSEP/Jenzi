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
