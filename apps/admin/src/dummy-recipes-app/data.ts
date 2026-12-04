/**
 * @file The "dummy app" for the ports-and-adapters spike: a tiny in-memory Recipes app, standing
 * in for something a user vibecoded in Jenzi Studio. Two entities, one relation (`Recipe.authorId`
 * -> `Author.id`) — deliberately, to test whether that relation can be expressed through any
 * `@jini-ai/admin/core` port. See `authors-port.adapter.ts`'s file header for the answer on the
 * `Author` half; `Recipe` has no adapter at all (see that same header for why).
 *
 * Not wired to any database — a vibecoded app's own state, kept as plain arrays, exactly as the
 * mission's "no database needed" instruction asked for.
 */

export interface Author {
  id: string;
  email: string;
  name: string;
  /** Author-specific field with no equivalent on `AdminMember` — kept to make the type gap between
   *  "the dummy app's own entity" and "the admin port's fixed shape" concrete rather than
   *  coincidental (a `Recipe`-app `Author` is not secretly identical to a Tovu `AdminMember`). */
   bio: string;
  joinedAt: string;
}

export interface Recipe {
  id: string;
  title: string;
  ingredients: string[];
  /** The relation under test — a foreign key to `Author.id`. Nothing in `@jini-ai/admin/core`'s
   *  ports (see `authors-port.adapter.ts`) has a slot for this: there is no `AdminRecipesPort`,
   *  and no existing port's shape can carry a recipe's ingredient list or its author reference. */
  authorId: string;
  /**
   * The three fields below exist to be RENDERED, not because a recipe app needs them.
   *
   * `AdminEntityPort` declares seven field kinds and this app used to declare four, so the
   * `integer`, `real` and `boolean` paths through the descriptor — the column cell, the control,
   * the required check, the adapter's comparator — were exercised by nothing that runs in a
   * browser. A green acceptance run said nothing about them either way, because there was no row on
   * screen that could have been wrong. Deleting these puts that blind spot back.
   *
   * `isPublished` is `required` deliberately: `false` is a checkbox's resting state, and a required
   * boolean is the one place where "unfilled" and "answered no" are the same pixels.
   */
  isPublished: boolean;
  /** Optional on purpose — `servings` absent on one row renders the `—` empty cell. */
  servings?: number;
  /** Non-integer by nature, so `integer` and `real` are not two names for the same path. */
  rating?: number;
  createdAt: string;
}

export const authors: Author[] = [
  {
    id: "author-1",
    email: "priya@dummy-recipes.test",
    name: "Priya Nair",
    bio: "Weeknight curries and one-pot everything.",
    joinedAt: "2026-01-12T00:00:00.000Z",
  },
  {
    id: "author-2",
    email: "marco@dummy-recipes.test",
    name: "Marco Belli",
    bio: "Pasta from scratch, no shortcuts.",
    joinedAt: "2026-02-03T00:00:00.000Z",
  },
  {
    id: "author-3",
    email: "aiko@dummy-recipes.test",
    name: "Aiko Tanaka",
    bio: "Pickles, ferments, and rice bowls.",
    joinedAt: "2026-03-21T00:00:00.000Z",
  },
];

export const recipes: Recipe[] = [
  {
    id: "recipe-1",
    title: "15-Minute Coconut Dal",
    ingredients: ["red lentils", "coconut milk", "turmeric", "mustard seeds"],
    authorId: "author-1",
    isPublished: true,
    servings: 4,
    rating: 4.5,
    createdAt: "2026-01-15T00:00:00.000Z",
  },
  {
    id: "recipe-2",
    title: "Weeknight Chicken Curry",
    ingredients: ["chicken thighs", "onion", "garam masala", "tomato"],
    authorId: "author-1",
    isPublished: true,
    servings: 6,
    rating: 4.2,
    createdAt: "2026-01-20T00:00:00.000Z",
  },
  {
    id: "recipe-3",
    title: "Cacio e Pepe",
    ingredients: ["spaghetti", "pecorino romano", "black pepper"],
    authorId: "author-2",
    isPublished: true,
    servings: 2,
    rating: 5,
    createdAt: "2026-02-10T00:00:00.000Z",
  },
  {
    id: "recipe-4",
    title: "Quick-Pickled Cucumbers",
    ingredients: ["cucumber", "rice vinegar", "sugar", "salt"],
    authorId: "author-3",
    isPublished: false,
    servings: 8,
    createdAt: "2026-03-25T00:00:00.000Z",
  },
];
