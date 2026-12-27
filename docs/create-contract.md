# Create hub manifest

The Create hub reads a common manifest to list creation options and delegates validation and creation to the selected kind. Ship each new creation option as an agent plugin. Keep the manifest as hub metadata and let each kind use the engine's existing manifest and validation when it creates an artifact.

## Base manifest, version 1

| Field | Contract |
| --- | --- |
| `schemaVersion` | Required integer. Version 1 readers support the value `1`. |
| `id` | Required stable lowercase slug, unique within the owning plugin. The hub identifies an option by plugin identity and slug together. |
| `kind` | Required discriminator. Version 1 proposes `app`, `design-board`, and `agent-plugin`. |
| `title` | Required display label for the creation option. |
| `description` | Optional plain text describing the result. |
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
| `agent-plugin` | Empty object in version 1. | Draft manifest and files in the format accepted by the agent plugin tools. | Draft reference and any validation warnings. |

Default the platform to the host's existing starter default when the option omits it. Treat manifest defaults as editable form values. Creation uses the validated form values submitted by the user. Return the existing host identifier so the hub can open the result through its normal navigation.

## Validation and lifecycle

1. Discover options from enabled agent plugins and validate the base fields. An unsupported version or kind makes that option unavailable with a diagnostic. Other valid options remain visible.
2. Dispatch by the registered kind. Validate the configuration before showing the option and validate submitted inputs again before creating anything. Return field-level validation errors where available.
3. Submit through the existing host action. While the request is pending, disable repeat submission. Once a result is known, link to its identifier. After an ambiguous failure, check for an existing result before offering to create again.
4. Retain published manifest semantics within a schema version. Add optional fields with stable defaults. Increment the version for breaking changes and keep readers for supported versions.

A manifest describes creation only. Plugin activation follows the host default and this contract grants no permissions. Deletion initiated by the assistant still requires a visible approval card. Creating a plugin draft leaves installation and publication to their existing actions.
