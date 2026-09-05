/**
 * @file THROWAWAY PROTOTYPE (2026-09-05, design pass — delete after review).
 *
 * Sole purpose: type-check the riskiest claim in `09-generic-entity-port-design.md` — that ONE
 * entity descriptor can simultaneously (a) derive the row type, (b) drive generic rendering, and
 * (c) carry a `relation` field whose target is checked against another registered entity, with no
 * `any` and no per-entity hand-written screen. Nothing here is proposed as shipping code; it is the
 * compile-time half of the design, run through `tsc --noEmit` to prove it is not hand-waving.
 */

// ---------------------------------------------------------------------------
// 1. Field kinds. The 5 existing scalars, verbatim, plus the three proposed additions.
// ---------------------------------------------------------------------------

/** Byte-identical to `@jini-ai/cms`'s and `lib/api.ts`'s existing closed enum. */
const SCALAR_FIELD_KINDS = ["text", "integer", "real", "boolean", "datetime"] as const;
type ScalarFieldKind = (typeof SCALAR_FIELD_KINDS)[number];

/** Proposed additions. `relation`/`media` are index-eligible; `json` is storage-only. */
type EntityFieldKind = ScalarFieldKind | "relation" | "media" | "json";

/** The TS type each kind's value takes at runtime. */
interface KindValueMap {
  text: string;
  datetime: string;
  integer: number;
  real: number;
  boolean: boolean;
  /** A foreign id. TEXT at rest — same storage class as `text`. */
  relation: string;
  /** A media asset id. TEXT at rest. */
  media: string;
  /** Storage-only: never indexed, never queried, never sorted. */
  json: unknown;
}

// ---------------------------------------------------------------------------
// 2. The descriptor. Discriminated on `kind` so `relation` can REQUIRE a target.
// ---------------------------------------------------------------------------

interface FieldBase {
  readonly name: string;
  readonly label?: string;
  readonly required?: boolean;
  /** Storage-only kinds reject this — see `JsonField` below. */
  readonly queryable?: boolean;
}

type ScalarField = FieldBase & { readonly kind: ScalarFieldKind };
type MediaField = FieldBase & { readonly kind: "media" };
type RelationField = FieldBase & {
  readonly kind: "relation";
  /** Entity name this points at. Registry-checked at composition time. */
  readonly target: string;
};
/** `queryable` is typed `false | undefined`, so `queryable: true` on a json field is a TYPE error,
 *  not a runtime one — the storage-only rule is enforced by the compiler. */
type JsonField = Omit<FieldBase, "queryable"> & { readonly kind: "json"; readonly queryable?: false };

type EntityField = ScalarField | MediaField | RelationField | JsonField;

interface EntityDescriptor {
  /** Identifier-grammar-gated (`^[a-z][a-z0-9_]{0,63}$`) — same gate as a content-type key. */
  readonly name: string;
  readonly labelSingular: string;
  readonly labelPlural: string;
  /** Which field renders as a row's human-readable title in lists and relation pickers. */
  readonly titleField: string;
  readonly fields: readonly EntityField[];
}

// ---------------------------------------------------------------------------
// 3. Row type derivation. `readonly [...]` + `as const` is what makes this work.
// ---------------------------------------------------------------------------

type FieldValue<F extends EntityField> = F extends { kind: infer K extends EntityFieldKind }
  ? K extends keyof KindValueMap
    ? KindValueMap[K]
    : never
  : never;

type RequiredNames<F extends EntityField> = F extends { required: true } ? F["name"] : never;

/** `{ id } & { each required field } & { each optional field }` — derived, never hand-written. */
type RowOf<D extends EntityDescriptor> = { readonly id: string } & {
  readonly [F in D["fields"][number] as F["name"] & RequiredNames<F>]: FieldValue<F>;
} & {
  readonly [F in D["fields"][number] as F["name"] & Exclude<F["name"], RequiredNames<F>>]?: FieldValue<F>;
};

// ---------------------------------------------------------------------------
// 4. The port. Generic in the descriptor, so `list` returns typed rows.
// ---------------------------------------------------------------------------

interface EntityListQuery {
  readonly limit?: number;
  /** Opaque forward cursor. Not an offset — an offset cannot be made stable under concurrent writes. */
  readonly cursor?: string;
  readonly filter?: readonly { readonly field: string; readonly op: "eq" | "neq" | "lt" | "lte" | "gt" | "gte"; readonly value: string | number | boolean }[];
  readonly sort?: { readonly field: string; readonly direction: "asc" | "desc" };
}

interface EntityPage<TRow> {
  readonly items: readonly TRow[];
  readonly nextCursor?: string;
  readonly total?: number;
}

interface EntityPort<D extends EntityDescriptor> {
  readonly descriptor: D;
  list(query?: EntityListQuery): Promise<EntityPage<RowOf<D>>>;
  get(id: string): Promise<RowOf<D> | null>;
  create(input: Omit<RowOf<D>, "id">): Promise<RowOf<D>>;
  update(id: string, patch: Partial<Omit<RowOf<D>, "id">>): Promise<RowOf<D>>;
  remove?(id: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// 5. The registry. Same shape as `createAdminClient`'s inferred factory map
//    (`Jini/packages/admin/src/core/transport/types.ts:77`).
// ---------------------------------------------------------------------------

type EntityRegistry<TPorts extends Record<string, EntityPort<EntityDescriptor>>> = {
  readonly [K in keyof TPorts]: TPorts[K];
};

function createEntityRegistry<TPorts extends Record<string, EntityPort<EntityDescriptor>>>(
  ports: TPorts,
): EntityRegistry<TPorts> {
  return ports;
}

// ---------------------------------------------------------------------------
// 6. THE ACTUAL TEST: the dummy Recipes app, both entities, with the relation.
// ---------------------------------------------------------------------------

const authorDescriptor = {
  name: "author",
  labelSingular: "Author",
  labelPlural: "Authors",
  titleField: "name",
  fields: [
    { name: "name", kind: "text", required: true, queryable: true },
    { name: "email", kind: "text", required: true, queryable: true },
    { name: "bio", kind: "text" },
    { name: "joined_at", kind: "datetime", required: true, queryable: true },
  ],
} as const satisfies EntityDescriptor;

const recipeDescriptor = {
  name: "recipe",
  labelSingular: "Recipe",
  labelPlural: "Recipes",
  titleField: "title",
  fields: [
    { name: "title", kind: "text", required: true, queryable: true },
    // The relation the whole spike exists to test.
    { name: "author_id", kind: "relation", target: "author", required: true, queryable: true },
    // `string[]` has no scalar kind — this is exactly the case `json` exists for.
    { name: "ingredients", kind: "json" },
    { name: "created_at", kind: "datetime", required: true, queryable: true },
  ],
} as const satisfies EntityDescriptor;

type AuthorRow = RowOf<typeof authorDescriptor>;
type RecipeRow = RowOf<typeof recipeDescriptor>;

// --- Assertions the compiler must accept -----------------------------------

const author: AuthorRow = {
  id: "author-1",
  name: "Priya Nair",
  email: "priya@dummy-recipes.test",
  joined_at: "2026-01-12T00:00:00.000Z",
  // `bio` omitted — optional, because `required` is absent on it.
};

const recipe: RecipeRow = {
  id: "recipe-1",
  title: "15-Minute Coconut Dal",
  author_id: "author-1",
  created_at: "2026-01-15T00:00:00.000Z",
  ingredients: ["red lentils", "coconut milk"],
};

/** The relation value is a plain `string` (a foreign id), derived — not declared. */
const authorIdIsString: string = recipe.author_id;

/** `json` is `unknown` at the type level, so nothing can consume it without narrowing — which is
 *  the design's storage-only promise, enforced rather than documented. */
const ingredients: unknown = recipe.ingredients;

// --- Adapters. This is all a vibecoded app writes per entity. ---------------

const authorsPort: EntityPort<typeof authorDescriptor> = {
  descriptor: authorDescriptor,
  async list() { return { items: [author] }; },
  async get(id) { return id === author.id ? author : null; },
  async create(input) { return { ...input, id: "author-new" }; },
  async update(id, patch) { return { ...author, ...patch, id }; },
};

const recipesPort: EntityPort<typeof recipeDescriptor> = {
  descriptor: recipeDescriptor,
  async list() { return { items: [recipe] }; },
  async get(id) { return id === recipe.id ? recipe : null; },
  async create(input) { return { ...input, id: "recipe-new" }; },
  async update(id, patch) { return { ...recipe, ...patch, id }; },
};

export const recipesAppRegistry = createEntityRegistry({
  author: authorsPort,
  recipe: recipesPort,
});

// --- The generic screen's view of it: erased to a common supertype ----------

/** What a generic screen actually holds. Note this is NOT `EntityPort<EntityDescriptor>` — see the
 *  design doc's "variance" note; a descriptor-generic port is not assignable to its own base,
 *  because `create`/`update` are contravariant in the row type. The erased shape below is what the
 *  screen consumes, and it is the reason the registry stores an explicit erase step. */
interface ErasedEntityPort {
  readonly descriptor: EntityDescriptor;
  list(query?: EntityListQuery): Promise<EntityPage<Record<string, unknown> & { id: string }>>;
  get(id: string): Promise<(Record<string, unknown> & { id: string }) | null>;
  create(input: Record<string, unknown>): Promise<Record<string, unknown> & { id: string }>;
  update(id: string, patch: Record<string, unknown>): Promise<Record<string, unknown> & { id: string }>;
  remove?(id: string): Promise<void>;
}

/** The one unavoidable cast in the whole design, isolated to exactly this function. It is sound in
 *  the direction that matters (typed row -> `Record<string, unknown>`) and unsound only if an
 *  adapter lies about its own descriptor, which is the same trust boundary every existing port has. */
function eraseEntityPort<D extends EntityDescriptor>(port: EntityPort<D>): ErasedEntityPort {
  return port as unknown as ErasedEntityPort;
}

const erased: readonly ErasedEntityPort[] = [eraseEntityPort(authorsPort), eraseEntityPort(recipesPort)];

/** Generic list columns, derived from the descriptor. No per-entity code. */
function columnsFor(port: ErasedEntityPort): readonly { key: string; header: string }[] {
  return port.descriptor.fields.map((f) => ({ key: f.name, header: f.label ?? f.name }));
}

/** Relation resolution: find the target port in the registry, read its `titleField`. */
function resolveRelationLabel(
  registry: readonly ErasedEntityPort[],
  field: EntityField,
): string | null {
  if (field.kind !== "relation") return null;
  const target = registry.find((p) => p.descriptor.name === field.target);
  return target ? target.descriptor.titleField : null;
}

export const protoSmoke = {
  authorIdIsString,
  ingredients,
  columns: erased.map(columnsFor),
  relationLabelField: resolveRelationLabel(erased, recipeDescriptor.fields[1]),
};
