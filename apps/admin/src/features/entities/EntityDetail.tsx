import { agentHandle } from "@jini-ai/agentic";
import { buildAgentListHandles } from "@/lib/agent-list-handles";
import type { AdminEntityField, AdminEntityFieldKind } from "@jini-ai/admin/core";
import {
  entitiesIndexHref,
  entityHref,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
  type RelationIndex,
} from "./rules";
import { useWiredEntityDetail } from "./hooks/use-entity-detail.hooks";

/**
 * @file The generic entity editor — `/admin/entities/{entityName}/{id|new}`.
 *
 * Same shape as `CollectionEntryEditor`'s `FIELD_CONTROLS`: one control per declared kind, as a
 * `Record` keyed by the closed union rather than a switch chain, so adding a kind to
 * `AdminEntityFieldKind` fails this file's compile until a control exists for it. Two of the seven
 * need more than a value:
 *
 * - `relation` renders a picker of the TARGET entity's rows, labelled by that entity's own
 *   `titleField`. This is the one control that needs the registry rather than just the descriptor,
 *   and it is why the registry is a map rather than an array.
 * - `json` renders a textarea over raw text, because a value being edited is text and only
 *   sometimes parseable. See the hook for why the parse result and the text are separate state.
 *
 * Every piece of state lives in `hooks/use-entity-detail.hooks.ts`.
 */

/** Everything any one control might need. Deliberately one shape so `FIELD_CONTROLS` can stay a
 *  flat exhaustive `Record` — the alternative is a per-kind props union and a cast at the call
 *  site, which trades a wide interface for a hole. */
interface EntityFieldControlProps {
  inputId: string;
  field: AdminEntityField;
  value: unknown;
  onChange: (value: unknown) => void;
  /** `json` only: the raw textarea contents and its parse state. */
  text: string;
  onTextChange: (text: string) => void;
  parseError: string | null;
  relations: RelationIndex;
  agentHandleProps: ReturnType<typeof agentHandle>;
}

function TextFieldControl({ inputId, value, onChange, agentHandleProps }: EntityFieldControlProps) {
  return (
    <input
      id={inputId}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
      {...agentHandleProps}
    />
  );
}

function IntegerFieldControl({ inputId, value, onChange, agentHandleProps }: EntityFieldControlProps) {
  return (
    <input
      id={inputId}
      type="number"
      step="1"
      value={typeof value === "number" ? value : ""}
      onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
      {...agentHandleProps}
    />
  );
}

function RealFieldControl({ inputId, value, onChange, agentHandleProps }: EntityFieldControlProps) {
  return (
    <input
      id={inputId}
      type="number"
      value={typeof value === "number" ? value : ""}
      onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
      {...agentHandleProps}
    />
  );
}

function BooleanFieldControl({ inputId, value, onChange, agentHandleProps }: EntityFieldControlProps) {
  return (
    <input
      id={inputId}
      type="checkbox"
      checked={value === true}
      onChange={(e) => onChange(e.target.checked)}
      {...agentHandleProps}
    />
  );
}

function DatetimeFieldControl({ inputId, value, onChange, agentHandleProps }: EntityFieldControlProps) {
  return (
    <input
      id={inputId}
      type="datetime-local"
      // `step="1"` shows seconds. Without it the control is minute-precision, and the round trip
      // through it rewrites a stored `10:30:45Z` as `10:30:00Z` on the next Save of a row nobody
      // meant to change the time of — invisible in the dummy app, whose every timestamp is
      // midnight. The conversion helpers live in `rules.ts` so both halves can be asserted
      // directly; both read and write UTC, which is what the `(UTC)` on the label is promising.
      step="1"
      value={toDatetimeLocalValue(value)}
      onChange={(e) => onChange(fromDatetimeLocalValue(e.target.value))}
      {...agentHandleProps}
    />
  );
}

function RelationFieldControl({
  inputId,
  field,
  value,
  onChange,
  relations,
  agentHandleProps,
}: EntityFieldControlProps) {
  const target = field.kind === "relation" ? relations[field.target] : undefined;
  const current = typeof value === "string" ? value : "";
  const options = target?.options ?? [];
  // A stored id whose target is missing from the loaded options — either deleted, or beyond the
  // bounded load. Kept as a selectable entry so opening an editor and pressing Save does not
  // silently rewrite the row's relation to whichever option happened to be first.
  const unresolved = current !== "" && !options.some((option) => option.id === current);
  return (
    <select
      id={inputId}
      value={current}
      onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
      {...agentHandleProps}
    >
      <option value="">—</option>
      {unresolved ? <option value={current}>{current} (unresolved)</option> : null}
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.title}
        </option>
      ))}
    </select>
  );
}

function JsonFieldControl({
  inputId,
  text,
  onTextChange,
  parseError,
  agentHandleProps,
}: EntityFieldControlProps) {
  return (
    <>
      <textarea id={inputId} rows={6} value={text} onChange={(e) => onTextChange(e.target.value)} {...agentHandleProps} />
      {parseError === null ? null : <p className="notice error">Not valid JSON: {parseError}</p>}
    </>
  );
}

/** One control per kind. The `Record` is the exhaustiveness check — do not replace it with a
 *  switch, and do not give it a default arm. */
const FIELD_CONTROLS: Record<AdminEntityFieldKind, (props: EntityFieldControlProps) => React.JSX.Element> = {
  text: TextFieldControl,
  integer: IntegerFieldControl,
  real: RealFieldControl,
  boolean: BooleanFieldControl,
  datetime: DatetimeFieldControl,
  relation: RelationFieldControl,
  json: JsonFieldControl,
};

export interface EntityDetailProps {
  entityName: string;
  /** `null` means "creating" — the `/new` segment, same convention `menus` and `collections` use. */
  id: string | null;
  /** Dependency injection seam for tests. */
  useEntityDetailHook?: typeof useWiredEntityDetail;
}

export function EntityDetail({
  entityName,
  id,
  useEntityDetailHook = useWiredEntityDetail,
}: EntityDetailProps) {
  const detail = useEntityDetailHook({ entityName, id });

  if (detail.descriptor === null) {
    return <div className="notice error">Unknown entity "{entityName}".</div>;
  }
  const { descriptor } = detail;
  if (detail.notFound) {
    return <div className="notice error">No {descriptor.labelSingular.toLowerCase()} with id "{id}".</div>;
  }
  if (detail.loading) return <div className="notice">Loading…</div>;

  const fieldHandles = buildAgentListHandles(
    "entity-field",
    descriptor.fields.map((field) => field.name),
  );

  return (
    <div className="page">
      <p className="muted-cell">
        <a href={entitiesIndexHref()}>Data</a> /{" "}
        <a href={entityHref(descriptor.name)}>{descriptor.labelPlural}</a> /{" "}
        {detail.isNew ? `New ${descriptor.labelSingular.toLowerCase()}` : id}
      </p>
      <div className="page-header">
        <div className="page-header-text">
          <p className="page-kicker">{descriptor.labelSingular}</p>
          <h1 className="page-title">
            {detail.isNew ? `New ${descriptor.labelSingular.toLowerCase()}` : descriptor.labelSingular}
          </h1>
        </div>
      </div>

      {detail.error ? <div className="notice error">{detail.error}</div> : null}

      <div className="collections-dynamic-fields">
        {descriptor.fields.map((field, index) => {
          // The DOM id may be whatever the app named the field; the AGENT handle may not. Handles
          // are lowercase words joined by single hyphens and `agentHandle` THROWS on anything else,
          // so a descriptor declaring `authorId` — which this port deliberately permits, because an
          // app should not have to rename its own fields to get an admin — takes the whole editor
          // down at render. `buildAgentListHandles` is the existing slug-and-deduplicate helper for
          // exactly this, and it also settles the collision two differently-spelled field names
          // would otherwise slug into.
          const inputId = `entity-field-${field.name}`;
          const Control = FIELD_CONTROLS[field.kind];
          return (
            <div key={field.name} className="field">
              <label className="field-label" htmlFor={inputId}>
                {field.label ?? field.name}
                {field.required === true ? " *" : ""}
                {field.kind === "datetime" ? " (UTC)" : ""}
              </label>
              <Control
                inputId={inputId}
                field={field}
                value={detail.draft[field.name]}
                onChange={(value) => detail.setField(field.name, value)}
                text={detail.jsonText[field.name] ?? ""}
                onTextChange={(text) => detail.setJsonText(field.name, text)}
                parseError={detail.jsonErrors[field.name] ?? null}
                relations={detail.relations}
                agentHandleProps={agentHandle(fieldHandles[index], {
                  role: field.kind === "boolean" ? "checkbox" : "field",
                  label: `This ${descriptor.labelSingular}'s "${field.label ?? field.name}" field${
                    field.required === true ? " (required)" : ""
                  }`,
                })}
              />
            </div>
          );
        })}
      </div>

      {detail.missingRequired.length > 0 ? (
        <p className="muted-cell">Required and still empty: {detail.missingRequired.join(", ")}.</p>
      ) : null}

      {/* A value the declared kind rejects — `1.5` in an `integer`, `1e400` in a `real`, both of
          which a `<input type="number">` produces without complaint because `step` constrains the
          spinner and not the parsed value. Said out loud and Save blocked, rather than written and
          then reported as an adapter violation by the port's own conformance walk. */}
      {detail.invalidFields.length > 0 ? (
        <p className="notice error">
          Cannot save:{" "}
          {detail.invalidFields.map((problem) => `${problem.field} ${problem.detail}`).join("; ")}.
        </p>
      ) : null}

      <div className="editor-actions">
        <button
          type="button"
          disabled={!detail.canSave}
          onClick={detail.save}
          {...agentHandle("entity-detail-save", { role: "button", label: "Save this row" })}
        >
          {detail.saving ? "Saving…" : "Save"}
        </button>
        {detail.canDelete ? (
          <button
            type="button"
            className="btn-danger"
            disabled={detail.deleting}
            onClick={detail.remove}
            {...agentHandle("entity-detail-delete", { role: "button", label: "Delete this row" })}
          >
            {detail.deleting ? "Deleting…" : "Delete"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
