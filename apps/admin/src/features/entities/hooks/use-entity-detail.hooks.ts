import { useState } from "react";
import type { AdminEntityDescriptor, AdminEntityRowData } from "@jini-ai/admin/core";
import { describeApiError } from "@/lib/api";
import { useFetchMutation, useFetchQuery } from "@/lib/fetch-query";
import { navigate } from "@/lib/router";
import {
  KEYS,
  draftForRow,
  entityRoutePath,
  invalidDraftFields,
  loadRelationIndex,
  missingRequiredFields,
  type DraftFieldProblem,
  type RelationIndex,
} from "../rules";
import { defaultEntitiesRegistryPort } from "./entities-dependencies.hooks";
import type { EntitiesRegistryPort } from "./entities-port.hooks";

/**
 * @file Everything the generic entity DETAIL/EDIT screen does, so `EntityDetail.tsx` is only
 * markup — including the two field kinds that need more than a value: `relation` (which needs the
 * TARGET entity's rows to offer a picker) and `json` (which needs a text buffer that can hold
 * something unparseable while the operator is mid-edit).
 *
 * ## Why `json` needs its own text state
 *
 * A json field's draft value is the parsed value, but the textarea's content is text, and the two
 * diverge exactly while the operator is typing. Deriving the textarea from the parsed value would
 * reformat what they are typing under their cursor; deriving the value from the text on every
 * keystroke means the draft holds garbage half the time. So the text is held separately, parsed on
 * change, and a parse failure blocks saving rather than silently persisting the last value that
 * happened to parse — which would save something the operator is not looking at.
 */

interface FormState {
  /** `<entity>:<id|new>` — what this draft belongs to. */
  readonly token: string;
  readonly draft: Record<string, unknown>;
  /** Raw textarea contents per `json` field. */
  readonly jsonText: Readonly<Record<string, string>>;
  readonly jsonErrors: Readonly<Record<string, string | null>>;
}

export interface EntityDetailController {
  readonly descriptor: AdminEntityDescriptor | null;
  readonly isNew: boolean;
  /** True once the id resolved to nothing — a deleted row or a bad URL. */
  readonly notFound: boolean;
  readonly draft: Record<string, unknown>;
  readonly jsonText: Readonly<Record<string, string>>;
  readonly jsonErrors: Readonly<Record<string, string | null>>;
  readonly relations: RelationIndex;
  readonly loading: boolean;
  readonly error: string | null;
  readonly saving: boolean;
  readonly deleting: boolean;
  /** Declared-required fields with no value yet. Named so the form can mark them rather than
   *  disabling Save with no explanation. */
  readonly missingRequired: readonly string[];
  /** Fields holding a value their declared kind rejects — see `invalidDraftFields`. Same
   *  treatment as `missingRequired`: Save is blocked and the reason is on screen, never a silent
   *  write of a value the port will report as an adapter violation. */
  readonly invalidFields: readonly DraftFieldProblem[];
  readonly canSave: boolean;
  readonly canDelete: boolean;
  readonly setField: (name: string, value: unknown) => void;
  readonly setJsonText: (name: string, text: string) => void;
  readonly save: () => void;
  readonly remove: () => void;
}

export interface EntityDetailDependencies {
  port: EntitiesRegistryPort;
}

/** The draft a form opens with: an existing row's values, or every field empty. */
function initialForm(
  token: string,
  descriptor: AdminEntityDescriptor,
  row: AdminEntityRowData | null,
): FormState {
  // `draftForRow` rather than `{ ...row }`: a row that predates a newly declared `required` field
  // does not carry it, and a draft built from the row alone inherits that gap — which for a
  // required boolean means an unticked box that already says "no" while Save stays blocked on
  // "required and still empty". See that function's own note.
  const draft = draftForRow(descriptor, row);
  const jsonText: Record<string, string> = {};
  for (const field of descriptor.fields) {
    if (field.kind !== "json") continue;
    const value = draft[field.name];
    jsonText[field.name] = value === undefined ? "" : JSON.stringify(value, null, 2);
  }
  return { token, draft, jsonText, jsonErrors: {} };
}

/**
 * Drops keys the operator never filled in, so a CREATE sends absence rather than `undefined`.
 *
 * Applied to creates only. An update sends the draft whole, including its absent values — see
 * `save` below for why the two payloads differ.
 */
function withoutEmptyValues(draft: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== undefined));
}

export function useEntityDetail(
  props: { entityName: string; id: string | null },
  deps: EntityDetailDependencies,
): EntityDetailController {
  const entity = deps.port.getEntity(props.entityName);
  const descriptor = entity?.descriptor ?? null;
  const isNew = props.id === null;

  const row = useFetchQuery({
    key: KEYS.row(props.entityName, props.id ?? ""),
    enabled: entity !== null && !isNew,
    fetch: async () => {
      if (entity === null || props.id === null) throw new Error("no row to load");
      return entity.get(props.id);
    },
  });

  // Shares a cache entry with the list screen's own relation load, so opening an editor from a list
  // does not re-fetch the pickers' contents.
  const relations = useFetchQuery({
    key: KEYS.relationTitles(props.entityName),
    enabled: entity !== null,
    fetch: async () => {
      if (entity === null) return {};
      return loadRelationIndex(entity.descriptor, (name) => deps.port.getEntity(name));
    },
  });

  const formToken = `${props.entityName}:${props.id ?? "new"}`;
  const [form, setForm] = useState<FormState | null>(null);
  const loadedRow = isNew ? null : (row.data ?? null);
  const hydrated = isNew || row.data !== undefined;
  // Hydrate once per row, during render rather than in an effect: an effect would paint one frame
  // of empty inputs over data that is already in hand. Re-fires only when `formToken` changes, so a
  // background refetch of the same row never overwrites in-progress edits.
  if (descriptor !== null && hydrated && (form === null || form.token !== formToken)) {
    setForm(initialForm(formToken, descriptor, loadedRow));
  }
  const current = form?.token === formToken ? form : null;
  const draft = current?.draft ?? {};

  const saveMutation = useFetchMutation({
    run: async (input: Record<string, unknown>) => {
      if (entity === null) throw new Error(`No entity registered as '${props.entityName}'`);
      if (props.id === null) return entity.create(input);
      return entity.update(props.id, input);
    },
    invalidates: [KEYS.all],
  });

  const deleteMutation = useFetchMutation({
    run: async (id: string) => {
      if (entity?.remove === undefined) throw new Error("this entity cannot be deleted");
      await entity.remove(id);
    },
    invalidates: [KEYS.all],
  });

  const jsonErrors = current?.jsonErrors ?? {};
  const hasJsonError = Object.values(jsonErrors).some((message) => message !== null);
  const missingRequired = descriptor === null ? [] : missingRequiredFields(descriptor, draft);
  const invalidFields = descriptor === null ? [] : invalidDraftFields(descriptor, draft);
  const failure = row.error ?? saveMutation.error ?? deleteMutation.error;

  return {
    descriptor,
    isNew,
    notFound: !isNew && row.status === "success" && row.data === null,
    draft,
    jsonText: current?.jsonText ?? {},
    jsonErrors,
    relations: relations.data ?? {},
    loading: !isNew && row.status === "loading",
    error: failure ? describeApiError(failure, "Something went wrong") : null,
    saving: saveMutation.status === "pending",
    deleting: deleteMutation.status === "pending",
    missingRequired,
    invalidFields,
    canSave:
      current !== null &&
      !hasJsonError &&
      missingRequired.length === 0 &&
      invalidFields.length === 0 &&
      saveMutation.status !== "pending",
    canDelete: !isNew && entity?.remove !== undefined,
    setField: (name, value) => {
      setForm((state) =>
        state === null ? state : { ...state, draft: { ...state.draft, [name]: value } },
      );
    },
    setJsonText: (name, text) => {
      setForm((state) => {
        if (state === null) return state;
        const jsonText = { ...state.jsonText, [name]: text };
        if (text.trim() === "") {
          return {
            ...state,
            jsonText,
            draft: { ...state.draft, [name]: undefined },
            jsonErrors: { ...state.jsonErrors, [name]: null },
          };
        }
        try {
          const parsed: unknown = JSON.parse(text);
          return {
            ...state,
            jsonText,
            draft: { ...state.draft, [name]: parsed },
            jsonErrors: { ...state.jsonErrors, [name]: null },
          };
        } catch (parseError) {
          // The draft keeps its last parseable value, and `canSave` is false while this is set —
          // so what is saved is never something other than what is on screen.
          return {
            ...state,
            jsonText,
            jsonErrors: { ...state.jsonErrors, [name]: (parseError as Error).message },
          };
        }
      });
    },
    save: () => {
      // Create sends only what was filled in; update sends every declared field, absent ones
      // included. `AdminEntityPort.update` takes a `Partial` patch, in which an absent key means
      // "leave unchanged" — so filtering absences out of an update makes clearing an optional field
      // impossible: the operator empties the box, presses Save, and the old value is still there.
      // Sending the whole draft removes the ambiguity: the draft IS the intended state of the row.
      const payload = props.id === null ? withoutEmptyValues(draft) : draft;
      // `.catch` rather than a bare `void`: chaining `.then` builds a NEW promise, and that one has
      // no rejection handler of its own even though `mutate`'s does. The failure is already on
      // screen via `saveMutation.error`; this only stops it also surfacing as an unhandled
      // rejection.
      void saveMutation
        .mutate(payload)
        .then((saved) => {
          if (props.id === null) navigate(entityRoutePath(props.entityName, saved.id));
        })
        .catch(() => undefined);
    },
    remove: () => {
      if (props.id === null) return;
      void deleteMutation
        .mutate(props.id)
        .then(() => navigate(entityRoutePath(props.entityName)))
        .catch(() => undefined);
    },
  };
}

export function useWiredEntityDetail(props: {
  entityName: string;
  id: string | null;
}): EntityDetailController {
  return useEntityDetail(props, { port: defaultEntitiesRegistryPort });
}
