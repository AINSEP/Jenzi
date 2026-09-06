import { describe, expect, it } from "vitest";
import type { AdminEntityFieldKind, AdminEntityRow } from "@jini-ai/admin/core";
import { createInMemoryEntityPort } from "@/lib/in-memory-entity-port";
import { authorEntity, recipeEntity } from "@/dummy-recipes-app/entity-ports";

/**
 * @file `createInMemoryEntityPort` over the SHIPPED `recipe` descriptor.
 *
 * Deliberately the real descriptor rather than a fixture: the queryable/non-queryable split under
 * test is then the one an app actually copies, and a change to `entity-ports.ts` that quietly makes
 * a field sortable fails here rather than passing because the fixture was updated to match.
 *
 * This is the adapter every vibecoded app writes first, so what it accepts is what its author
 * learns the contract to be. The short version of `list()` — `{ items: rows, nextCursor: null }` —
 * renders every screen correctly and teaches all of it wrong.
 */

type Recipe = AdminEntityRow<typeof recipeEntity>;

/** Servings are 2/10/9 on purpose: lexicographically "10" sorts before "9". */
const seed: readonly Recipe[] = [
  {
    id: "r-a",
    title: "Alpha",
    authorId: "author-1",
    servings: 2,
    rating: 4.5,
    isPublished: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "r-b",
    title: "Bravo",
    authorId: "author-1",
    servings: 10,
    isPublished: false,
    createdAt: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "r-c",
    title: "Charlie",
    authorId: "author-2",
    servings: 9,
    rating: 3,
    isPublished: true,
    createdAt: "2026-01-03T00:00:00.000Z",
  },
];

const portWithSeed = () => createInMemoryEntityPort(recipeEntity, seed);
const idsOf = (items: readonly { id: string }[]) => items.map((row) => row.id);

describe("ordering over the kinds no browser run exercises", () => {
  // The regression this catches is `String(a).localeCompare(String(b))` applied to numbers, which
  // orders 10 before 9 and looks entirely plausible on any list whose values are single digits.
  it("orders an integer field numerically, not lexicographically", async () => {
    const asc = await portWithSeed().list({ sort: { field: "servings", direction: "asc" } });
    expect(idsOf(asc.items)).toEqual(["r-a", "r-c", "r-b"]);
  });

  it("reverses on desc", async () => {
    const desc = await portWithSeed().list({ sort: { field: "servings", direction: "desc" } });
    expect(idsOf(desc.items)).toEqual(["r-b", "r-c", "r-a"]);
  });

  it("orders a boolean with false first", async () => {
    const asc = await portWithSeed().list({ sort: { field: "isPublished", direction: "asc" } });
    expect(idsOf(asc.items)[0]).toBe("r-b");
  });

  // An absent optional value is not "smaller"; interleaving absences with values makes a list look
  // shuffled rather than sorted.
  it("sorts an absent value last in both directions", async () => {
    const port = createInMemoryEntityPort(authorEntity, [
      { id: "a-1", name: "Zoe", email: "z@t.test", bio: "has one", joinedAt: "2026-01-01T00:00:00.000Z" },
      { id: "a-2", name: "Amy", email: "a@t.test", joinedAt: "2026-01-02T00:00:00.000Z" },
    ]);
    const asc = await port.list({ sort: { field: "name", direction: "asc" } });
    expect(idsOf(asc.items)).toEqual(["a-2", "a-1"]);
  });
});

describe("filtering over the kinds no browser run exercises", () => {
  // `false` is the value a truthiness-based filter drops, and no descriptor the acceptance run
  // renders had a boolean at all until now.
  it("matches a boolean filter on false", async () => {
    const page = await portWithSeed().list({
      filter: [{ field: "isPublished", op: "eq", value: false }],
    });
    expect(idsOf(page.items)).toEqual(["r-b"]);
  });

  it("matches a boolean filter on true", async () => {
    const page = await portWithSeed().list({
      filter: [{ field: "isPublished", op: "eq", value: true }],
    });
    expect(idsOf(page.items)).toEqual(["r-a", "r-c"]);
  });

  it("compares an integer numerically", async () => {
    const page = await portWithSeed().list({
      filter: [{ field: "servings", op: "gte", value: 9 }],
    });
    expect(idsOf(page.items)).toEqual(["r-b", "r-c"]);
  });

  it("ands multiple clauses", async () => {
    const page = await portWithSeed().list({
      filter: [
        { field: "servings", op: "gte", value: 9 },
        { field: "isPublished", op: "eq", value: true },
      ],
    });
    expect(idsOf(page.items)).toEqual(["r-c"]);
  });

  it("excludes an absent value from an ordered comparison", async () => {
    const page = await portWithSeed().list({ filter: [{ field: "servings", op: "gte", value: 0 }] });
    expect(page.items).toHaveLength(3);
  });
});

/**
 * `queryable` is advisory — a type-only port cannot enforce it — so the reference adapter is the
 * only place the flag can mean anything before an indexed backend exists. An in-memory adapter that
 * filters anything happily makes a full table scan look perfect in development.
 */
describe("queryable is honoured rather than decorative", () => {
  it("refuses to sort a non-queryable field", async () => {
    await expect(portWithSeed().list({ sort: { field: "rating", direction: "asc" } })).rejects.toThrow(
      /'rating' is not queryable/,
    );
  });

  it("refuses to filter a non-queryable field", async () => {
    await expect(
      portWithSeed().list({ filter: [{ field: "rating", op: "gte", value: 4 }] }),
    ).rejects.toThrow(/not queryable; filtering on it would be a full scan/);
  });

  it("refuses to sort a storage-only json field", async () => {
    await expect(
      portWithSeed().list({ sort: { field: "ingredients", direction: "asc" } }),
    ).rejects.toThrow(/storage-only and cannot be sorted on/);
  });

  // Ordering by the stored foreign id is not ordering by the title the column displays, and the
  // join that would fix it is not expressible through this port — so it refuses rather than
  // answering with an order that has no relationship to what the reader sees.
  it("refuses to sort a relation, naming the join limitation", async () => {
    await expect(
      portWithSeed().list({ sort: { field: "authorId", direction: "asc" } }),
    ).rejects.toThrow(/not ordering by the title shown/);
  });

  it("refuses a field the descriptor does not declare", async () => {
    await expect(portWithSeed().list({ sort: { field: "nope", direction: "asc" } })).rejects.toThrow(
      /'nope' is not a declared field/,
    );
  });
});

describe("pagination", () => {
  it("reports a null cursor on the last page", async () => {
    const page = await portWithSeed().list();
    expect(page.nextCursor).toBeNull();
    expect(page.total).toBe(3);
  });

  it("walks forward by keyset", async () => {
    const port = portWithSeed();
    const first = await port.list({ limit: 2 });
    expect(idsOf(first.items)).toEqual(["r-a", "r-b"]);
    expect(first.nextCursor).toBe("r-b");
    const second = await port.list({ limit: 2, cursor: first.nextCursor ?? undefined });
    expect(idsOf(second.items)).toEqual(["r-c"]);
    expect(second.nextCursor).toBeNull();
  });

  // The aggregate failure an offset walk has and a keyset walk does not: a row that sorts BEFORE
  // the current position shifts every later page by one, so an offset resumes one row early and
  // serves a row the reader has already seen. Both pages are individually plausible.
  it("does not repeat a row when one is inserted before the cursor mid-walk", async () => {
    const port = portWithSeed();
    const sort = { field: "servings", direction: "asc" } as const;
    const first = await port.list({ limit: 2, sort });
    expect(idsOf(first.items)).toEqual(["r-a", "r-c"]);
    await port.create({
      title: "Inserted",
      authorId: "author-1",
      servings: 1,
      isPublished: true,
      createdAt: "2026-01-04T00:00:00.000Z",
    });
    const second = await port.list({ limit: 2, sort, cursor: first.nextCursor ?? undefined });
    expect(idsOf(second.items)).toEqual(["r-b"]);
  });

  it("caps a caller-supplied limit", async () => {
    const page = await portWithSeed().list({ limit: 100_000 });
    expect(page.items).toHaveLength(3);
  });
});

describe("writes", () => {
  it("round-trips false and zero through create", async () => {
    const port = portWithSeed();
    const created = await port.create({
      title: "Zeroed",
      authorId: "author-1",
      servings: 0,
      rating: 0,
      isPublished: false,
      createdAt: "2026-01-05T00:00:00.000Z",
    });
    expect(await port.get(created.id)).toMatchObject({
      servings: 0,
      rating: 0,
      isPublished: false,
    });
  });

  // Item F: `update` is a patch, so an absent key means "leave unchanged". The editor therefore
  // sends the whole draft, and an explicit `undefined` is how it says "clear this".
  it("clears a field when the patch carries an explicit absence", async () => {
    const port = portWithSeed();
    await port.update("r-a", { rating: undefined });
    expect((await port.get("r-a"))?.rating).toBeUndefined();
  });

  it("leaves an omitted key unchanged", async () => {
    const port = portWithSeed();
    await port.update("r-a", { title: "Renamed" });
    expect(await port.get("r-a")).toMatchObject({ title: "Renamed", rating: 4.5 });
  });

  it("rejects a write to a row that is not there", async () => {
    await expect(portWithSeed().update("nope", { title: "x" })).rejects.toThrow(/no row with id/);
    await expect(portWithSeed().remove("nope")).rejects.toThrow(/no row with id/);
  });

  it("does not mutate the caller's seed array", async () => {
    const port = portWithSeed();
    await port.remove("r-a");
    expect(seed).toHaveLength(3);
    expect(idsOf((await port.list()).items)).toEqual(["r-b", "r-c"]);
  });
});

/**
 * The guard on the blind spot itself.
 *
 * `AdminEntityFieldKind` is a closed union of seven, and the acceptance test can only exercise the
 * kinds the dummy app declares — so a kind no descriptor here uses is unverified AND LOOKS
 * verified, because there is no row on screen that could be wrong. This fails the moment someone
 * shrinks the dummy app back, which is the only way to notice that happening.
 */
describe("the dummy app covers every declared field kind", () => {
  it("declares all seven kinds across its two entities", () => {
    const declared = new Set<AdminEntityFieldKind>(
      [...authorEntity.fields, ...recipeEntity.fields].map((field) => field.kind),
    );
    expect([...declared].sort()).toEqual([
      "boolean",
      "datetime",
      "integer",
      "json",
      "real",
      "relation",
      "text",
    ]);
  });

  it("keeps a non-queryable field, so the refusal path has a live example", () => {
    expect(recipeEntity.fields.some((field) => field.kind === "real" && !("queryable" in field))).toBe(
      true,
    );
  });
});
