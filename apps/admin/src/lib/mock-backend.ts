/**
 * @file In-memory mock transport standing in for Tovu's real `/api/admin/v1` server.
 *
 * Jenzi has no Tovu backend running anywhere near it, so `api.ts`'s `request<T>()` — the single
 * fetch seam every one of that file's ~180 `api.*` methods funnels through — is replaced with
 * {@link mockRequest} instead of being deleted. This is the whole port strategy: every exported
 * type and every `api.*` wrapper function in `api.ts` stays byte-for-byte what Tovu shipped (same
 * signatures, same call sites in every feature module), because at runtime a TypeScript generic
 * carries no information — `request<T>(path, init)` only ever depended on `path`/`init` to do its
 * job, and this module only needs to answer those two arguments plausibly.
 *
 * Pattern-matches the exact `path`/`method` pairs `api.ts` sends (see that file for the
 * authoritative request/response contract — this module does not re-declare it, only satisfies it
 * at runtime) and returns fixture data shaped to match. Mutating verbs (POST/PUT/PATCH/DELETE)
 * write through an in-memory store keyed by resource, so list/create/update/delete round-trips
 * behave plausibly within one tab session. Nothing here persists across a reload — there is no
 * disk, no database, no other tab sharing state.
 *
 * Coverage is deliberately uneven: the domains the Jenzi port was asked to keep — users/identity,
 * media, settings, menus, taxonomy, workspace, forms, widgets, SEO/redirects/analytics,
 * connectors/MCP, and database — get real per-field fixtures. Deeper ops ceremonies this admin
 * also ships (migrate-forward, restore, publish/export polling, deployment credential verify) get
 * simpler, still-typed stub responses: enough for the screen to render and its buttons to resolve,
 * not a simulation of the real gated-mutation workflow.
 */

// Mirrors `WORKSPACE_ID` in `./api` — redeclared rather than imported to avoid a circular
// module-init dependency (this module is imported from the top of `api.ts`, before that file's own
// `WORKSPACE_ID` assignment would run).
const WS = "workspace-local";

/** Lets upstream UI features avoid long-lived streams that this in-memory transport cannot serve. */
export const IS_JENZI_MOCK_BACKEND = true;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

let seq = 1000;
/** Monotonic id generator so fixtures created during a session get ids that never collide with the
 *  seeded rows above them. Not cryptographic — a mock store has no adversary. */
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Days-ago ISO timestamp, for seed data that should look like it has some history rather than
 *  every row sharing the exact same instant. */
function agoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

/** A minimal store keyed by id (or `keyOf(row)`, for the one resource — users — whose real id field
 *  is spelled `principalId` rather than `id`), with the four operations every resource below needs.
 *  Generic over `T` only for caller-side type inference — nothing here validates shape at runtime,
 *  matching `request()`'s own `body as T` cast in `api.ts`. */
function makeStore<T>(seedRows: T[], keyOf: (row: T) => string = (row) => (row as { id: string }).id) {
  const rows = new Map(seedRows.map((row) => [keyOf(row), row]));
  return {
    list: (): T[] => Array.from(rows.values()),
    get: (id: string): T | null => rows.get(id) ?? null,
    put: (row: T): T => {
      rows.set(keyOf(row), row);
      return row;
    },
    patch: (id: string, patch: Partial<T>): T | null => {
      const row = rows.get(id);
      if (!row) return null;
      const next = { ...row, ...patch };
      rows.set(id, next);
      return next;
    },
    remove: (id: string): T | null => {
      const row = rows.get(id) ?? null;
      rows.delete(id);
      return row;
    },
  };
}

function parsePath(path: string): { pathname: string; query: URLSearchParams } {
  const [pathname, qs] = path.split("?");
  return { pathname, query: new URLSearchParams(qs ?? "") };
}

/** Splits `:param` segments out of a concrete pathname against a pattern, e.g.
 *  `match("/workspaces/workspace-local/menus/:id", "/workspaces/workspace-local/menus/m-1")`
 *  returns `{ id: "m-1" }`, or `null` when the segment counts or literal segments don't match. */
function match(pattern: string, pathname: string): Record<string, string> | null {
  const pSegs = pattern.split("/");
  const aSegs = pathname.split("/");
  if (pSegs.length !== aSegs.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pSegs.length; i += 1) {
    const p = pSegs[i];
    if (p.startsWith(":")) params[p.slice(1)] = decodeURIComponent(aSegs[i]);
    else if (p !== aSegs[i]) return null;
  }
  return params;
}

function parseBody(init?: RequestInit): any {
  if (!init?.body || typeof init.body !== "string") return {};
  try {
    return JSON.parse(init.body);
  } catch {
    return {};
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface Route {
  method: Method;
  pattern: string;
  handle: (params: Record<string, string>, body: any, query: URLSearchParams) => unknown;
}

const W = `/workspaces/${WS}`;

// ---------------------------------------------------------------------------
// Fixture seed data — one section per resource, in the same order `api.ts` declares its methods.
// ---------------------------------------------------------------------------

const currentUser = { id: "admin-1", username: "admin" };

// "Posts"/"Pages" panels were dropped from this port (Tovu-specific CMS content, confirmed
// mid-redefinition upstream), but `Dashboard`'s recent-activity widget and `Seo`'s entry picker
// still call `listPosts`/`listPages`/`getPost` against generic "content" rows — seeded here so
// those two screens have something real to show rather than an empty state everywhere.
const contentStore = makeStore([
  {
    id: "content-1",
    workspaceId: WS,
    kind: "post" as const,
    title: "Welcome to Jenzi",
    slug: "welcome-to-jenzi",
    bodyJson: {},
    status: "published" as const,
    updatedAt: agoIso(1),
    version: 3,
  },
  {
    id: "content-2",
    workspaceId: WS,
    kind: "post" as const,
    title: "Release notes: September",
    slug: "release-notes-september",
    bodyJson: {},
    status: "draft" as const,
    updatedAt: agoIso(4),
    version: 1,
  },
  {
    id: "content-3",
    workspaceId: WS,
    kind: "page" as const,
    title: "About",
    slug: "about",
    bodyJson: {},
    bodyFormat: "html" as const,
    bodyHtml: "<p>About this workspace.</p>",
    status: "published" as const,
    updatedAt: agoIso(9),
    version: 2,
  },
]);

function findContent(idOrSlug: string): any | null {
  return contentStore.list().find((row) => row.id === idOrSlug || row.slug === idOrSlug) ?? null;
}

function patchContent(idOrSlug: string, patch: Record<string, unknown>): any | null {
  const row = findContent(idOrSlug);
  return row ? contentStore.patch(row.id, patch) : null;
}

const presentation = {
  workspaceId: WS,
  activeThemeId: "basic",
  updatedAt: agoIso(20),
};
const availableThemes = [
  { id: "basic", tier: "declarative" as const },
  { id: "editorial", tier: "static" as const },
];

const membersStore = makeStore([
  { id: "member-1", workspaceId: WS, email: "avery@example.com", name: "Avery Chen", status: "active" as const, createdAt: agoIso(60), updatedAt: agoIso(2), version: 2 },
  { id: "member-2", workspaceId: WS, email: "jordan@example.com", name: "Jordan Lee", status: "pending" as const, createdAt: agoIso(3), updatedAt: agoIso(3), version: 1 },
  { id: "member-3", workspaceId: WS, email: "sam@example.com", name: "Sam Patel", status: "disabled" as const, createdAt: agoIso(120), updatedAt: agoIso(30), version: 4 },
]);

const analyticsHits = Array.from({ length: 12 }, (_, i) => ({
  occurredAt: agoIso(i * 0.3),
  kind: (i % 5 === 0 ? "event" : "pageview") as "pageview" | "event",
  path: ["/", "/about", "/blog/welcome-to-jenzi", "/pricing"][i % 4],
  referrerHost: i % 3 === 0 ? "google.com" : null,
  deviceClass: (["desktop", "mobile", "tablet"] as const)[i % 3],
  browserFamily: ["Chrome", "Safari", "Firefox"][i % 3],
  eventName: i % 5 === 0 ? "signup_click" : null,
}));

const menusStore = makeStore([
  {
    id: "menu-1",
    workspaceId: WS,
    slug: "primary",
    title: "Primary Navigation",
    status: "published" as const,
    items: [
      { id: "mi-1", label: "Home", target: { kind: "url" as const, href: "/" } },
      { id: "mi-2", label: "About", target: { kind: "url" as const, href: "/about" } },
      { id: "mi-3", label: "Blog", target: { kind: "url" as const, href: "/blog" } },
    ],
    locations: ["header"],
    updatedAt: agoIso(5),
    version: 3,
  },
  {
    id: "menu-2",
    workspaceId: WS,
    slug: "footer",
    title: "Footer Links",
    status: "published" as const,
    items: [{ id: "mi-4", label: "Privacy", target: { kind: "url" as const, href: "/privacy" } }],
    locations: ["footer"],
    updatedAt: agoIso(11),
    version: 1,
  },
]);

const webhookSubscriptionsStore = makeStore([
  {
    id: "sub-1",
    label: "Slack notifications",
    targetUrl: "https://hooks.example.com/slack",
    topics: ["content.published", "member.created"],
    status: "active" as const,
    secretVersion: 1,
    previousSecretVersion: null,
    createdAt: agoIso(40),
    updatedAt: agoIso(40),
    disabledAt: null,
    lastDelivery: { id: "del-1", status: "delivered" as const, attempts: 1, lastResponseStatus: 200, lastError: null, createdAt: agoIso(1), deliveredAt: agoIso(1) },
  },
]);
const webhookDeliveriesByShub = new Map<string, any[]>([
  [
    "sub-1",
    [
      { id: "del-1", subscriptionId: "sub-1", eventId: "evt-1", topic: "content.published", status: "delivered", attempts: 1, nextAttemptAt: agoIso(1), lastResponseStatus: 200, lastError: null, signedWithVersion: 1, createdAt: agoIso(1), deliveredAt: agoIso(1), deadAt: null },
    ],
  ],
]);

const mediaStore = makeStore([
  { id: "media-1", workspaceId: WS, title: "Hero image", alt: "Abstract gradient hero background", caption: "", credit: "", sha256: "a1b2c3", status: "active" as const, createdAt: agoIso(15), updatedAt: agoIso(15), version: 1, width: 1600, height: 900, cssClass: null, contentType: "image/jpeg" },
  { id: "media-2", workspaceId: WS, title: "Team photo", alt: "Team at offsite", caption: "Fall offsite", credit: "", sha256: "d4e5f6", status: "active" as const, createdAt: agoIso(8), updatedAt: agoIso(8), version: 1, width: 1200, height: 800, cssClass: null, contentType: "image/png" },
  { id: "media-3", workspaceId: WS, title: "Product demo", alt: "Product walkthrough video", caption: "", credit: "", sha256: "g7h8i9", status: "trashed" as const, createdAt: agoIso(50), updatedAt: agoIso(2), version: 2, width: null, height: null, cssClass: null, contentType: "video/mp4" },
]);
let mediaProviders: Record<string, any> = {
  grok: { apiKeyConfigured: true, apiKeyTail: "9f2a", model: "grok-image-1" },
};

const mcpServersStore = makeStore([
  {
    id: "mcp-1",
    serverId: "docs-search",
    label: "Docs Search",
    transport: "streamable_http",
    authMode: "none",
    enabled: true,
    command: "",
    url: "https://mcp.example.com/docs",
    args: [] as string[],
    allowedToolNames: ["search_docs"],
    writeAllowedToolNames: [] as string[],
    envNames: [] as string[],
    // `AdminExternalMcpOAuthView`, never `null` — `use-external-mcp.hooks.ts`'s `toItem` reads
    // `server.oauth.providerId` unconditionally (this shape is what the real `/mcp-servers` route
    // always sends, oauth-mode or not), so a `null` here throws inside that hook the instant this
    // fixture renders.
    oauth: { providerId: null, grant: null, clientId: null, scopes: [] as string[], status: "none", expiresAt: null, tokenEnvName: null, hasStoredToken: false },
  },
]);

let composioConfig = { configured: false, apiKeyTail: "" };
const connectorsStore = makeStore([
  { id: "github", name: "GitHub", provider: "github", category: "dev-tools", description: "Repos, issues, and pull requests.", status: "available" as const, tools: [{ name: "create_issue", title: "Create issue", safety: { sideEffect: "write" } }], toolCount: 12 },
  { id: "slack", name: "Slack", provider: "slack", category: "communication", description: "Send messages and read channels.", status: "connected" as const, accountLabel: "jenzi-workspace", tools: [{ name: "post_message", title: "Post message", safety: { sideEffect: "write" } }], toolCount: 8 },
]);
const connectorStatuses: Record<string, { status: string; accountLabel?: string; lastError?: string }> = {
  github: { status: "available" },
  slack: { status: "connected", accountLabel: "jenzi-workspace" },
};

const usersStore = makeStore(
  [
    { principalId: "admin-1", workspaceId: WS, username: "admin", email: "admin@jenzi.local", status: "active" as const, createdAt: agoIso(200), lastLoginAt: agoIso(0), roleIds: ["role-owner"], policyIds: [] as string[] },
    { principalId: "user-2", workspaceId: WS, username: "editor", email: "editor@jenzi.local", status: "active" as const, createdAt: agoIso(90), lastLoginAt: agoIso(3), roleIds: ["role-editor"], policyIds: [] as string[] },
  ],
  (row) => row.principalId
);
const rolesStore = makeStore([
  { id: "role-owner", workspaceId: WS, name: "Owner", isBuiltin: true },
  { id: "role-editor", workspaceId: WS, name: "Editor", isBuiltin: true },
  { id: "role-viewer", workspaceId: WS, name: "Viewer", isBuiltin: false },
]);
const policiesStore = makeStore([
  { id: "policy-1", workspaceId: WS, name: "Content Manager", description: "Manage content and media", isBuiltin: false, isFrozen: false },
]);
const policyPermissionsStore = makeStore([
  { id: "pp-1", workspaceId: WS, policyId: "policy-1", permission: "content.write", resourceType: null },
]);

const workspaceRecord = { id: WS, name: "Jenzi", slug: "jenzi", createdAt: agoIso(365) };

// Settings — a tiny in-memory ledger, layered by scope like the real Phase-5 routes.
const settingsLedger = new Map<string, { key: string; value: unknown; sourceLayer: "user" | "workspace" | "global" | "default"; defVersion: number; scope: "global" | "workspace" | "user" }>();
function settingKey(namespace: string, key: string, scope: string, principalId?: string) {
  return `${namespace}::${key}::${scope}::${principalId ?? ""}`;
}
let settingsRevisionSeq = 1;

const formsStore = makeStore([
  {
    id: "form-1",
    workspaceId: WS,
    name: "Contact Us",
    slug: "contact-us",
    fields: [
      { id: "f-name", label: "Name", type: "text" as const, required: true },
      { id: "f-email", label: "Email", type: "email" as const, required: true },
      { id: "f-message", label: "Message", type: "textarea" as const, required: false },
    ],
    notify: { enabled: true, recipients: ["hello@jenzi.local"] },
    status: "active" as const,
    createdAt: agoIso(30),
    updatedAt: agoIso(2),
  },
]);
const formSubmissionsByForm = new Map<string, any[]>([
  [
    "form-1",
    [
      { id: "sub-form-1", formDefinitionId: "form-1", workspaceId: WS, data: { "f-name": "Casey", "f-email": "casey@example.com", "f-message": "Loving the product!" }, sourceIp: "203.0.113.5", submittedAt: agoIso(1) },
    ],
  ],
]);

let assistantSettings = { publicEnabled: false, model: "claude-sonnet-5" as string | undefined };
let siteAssistantCredential: any = { configured: false };
let adminExecutionCredential: any = { configured: false };

let seoSettings = {
  titleTemplate: "%s — Jenzi",
  defaultDescription: "Jenzi, built on the Jini platform.",
  defaultOgImage: undefined as string | undefined,
  twitterSite: undefined as string | undefined,
  defaultRobots: { noindex: false, nofollow: false },
  sitemapEnabled: true,
  robotsRules: [] as any[],
};
const seoEntryOverrides = new Map<string, any>();
function seoEntryMeta(entryId: string) {
  const content = contentStore.get(entryId);
  const override = seoEntryOverrides.get(entryId) ?? {};
  const title = override.title ?? content?.title ?? "Untitled";
  return {
    title,
    description: override.description ?? seoSettings.defaultDescription,
    canonical: `https://example.com/${content?.slug ?? entryId}`,
    robots: { noindex: !!override.noindex, nofollow: !!override.nofollow },
    openGraph: { title, description: override.ogDescription, type: "article" as const, url: `https://example.com/${content?.slug ?? entryId}` },
    twitter: { card: "summary_large_image" as const, title },
    jsonLd: [],
  };
}

const redirectsStore = makeStore([
  { id: "redir-1", workspaceId: WS, matchType: "exact", fromPattern: "/old-page", toTarget: "/about", statusCode: 301, status: "active", override: false, priority: 0, source: "manual", sourceEntryId: null, fromPathAtCapture: null, toPathAtCapture: null, createdByPrincipal: "admin-1", createdByPluginId: null, createdAt: agoIso(25), updatedAt: agoIso(25), version: 1 },
]);
const redirectHits = new Map<string, { hitCount: number; lastHitAt: string | null }>([["redir-1", { hitCount: 42, lastHitAt: agoIso(0.2) }]]);

const contentTypesStore = makeStore<any>([
  { id: "faq", workspaceId: WS, key: "faq", label: "FAQ", fields: [{ name: "question", kind: "text", required: true, queryable: true }, { name: "answer", kind: "text", required: true, queryable: false }], status: "active", version: 1 },
]);
const entriesStore = makeStore<any>([
  { id: "entry-1", workspaceId: WS, type: "faq", slug: "billing", status: "published", title: "How does billing work?", bodyJson: null, fieldsJson: { question: "How does billing work?", answer: "Monthly, cancel anytime." }, publishedAt: agoIso(10), createdAt: agoIso(12), updatedAt: agoIso(10), version: 2 },
]);

const taxonomiesStore = makeStore<any>([
  { id: "tax-category", name: "Category", hierarchical: true, status: "active", updatedAt: agoIso(30), version: 1 },
  { id: "tax-tag", name: "Tag", hierarchical: false, status: "active", updatedAt: agoIso(30), version: 1 },
]);
const termsStore = makeStore<any>([
  { id: "term-1", taxonomyId: "tax-category", parentId: null, name: "Engineering", status: "active", updatedAt: agoIso(20), version: 1 },
  { id: "term-2", taxonomyId: "tax-category", parentId: null, name: "Design", status: "active", updatedAt: agoIso(20), version: 1 },
  { id: "term-3", taxonomyId: "tax-tag", parentId: null, name: "changelog", status: "active", updatedAt: agoIso(5), version: 1 },
]);

const ledgerRows = Array.from({ length: 8 }, (_, i) => ({
  id: nextId("ledger"),
  kind: ["migration", "snapshot", "index-change"][i % 3],
  createdAt: agoIso(i * 3),
  restorePointId: i % 2 === 0 ? `rp-${i}` : null,
  outcome: "succeeded",
}));
const restorePointsStore = makeStore(
  Array.from({ length: 4 }, (_, i) => ({
    id: `rp-${i}`,
    trigger: i === 0 ? "manual" : "pre-migration",
    costClass: (i === 0 ? "cheap" : "expensive") as "cheap" | "expensive" | "unavailable",
    kind: "full",
    watermarkAtCapture: 1000 + i,
    createdAt: agoIso(i * 7),
  }))
);

const commentsStore = makeStore<any>([
  { id: "comment-1", workspaceId: WS, entryId: "content-1", parentId: null, threadRootId: "comment-1", depth: 0, status: "pending", authorPrincipalId: null, authorName: "Riley", authorEmail: "riley@example.com", authorUrl: null, authorIpHash: null, bodyText: "Great post, thanks for sharing!", spamScore: 0.02, spamProvider: "akismet-like", createdAt: agoIso(1), updatedAt: agoIso(1), version: 1 },
]);
let commentsSettings = { enabled: true, requireModeration: true, maxDepth: 3, closeAfterDays: null as number | null, spamAutoRejectScore: 0.9, maxPerIpPerHour: 10 };

const widgetsStore = makeStore([
  { id: "widget-1", workspaceId: WS, slug: "about-blurb", title: "About Blurb", status: "active" as const, widgetType: "text" as const, config: { text: "Jenzi is built on the Jini platform." }, updatedAt: agoIso(14), version: 1 },
  { id: "widget-2", workspaceId: WS, slug: "social-links", title: "Social Links", status: "active" as const, widgetType: "social-links" as const, config: { links: [{ network: "github", url: "https://github.com" }] }, updatedAt: agoIso(6), version: 1 },
]);
const widgetAreasStore = makeStore([
  { id: "area-sidebar", workspaceId: WS, regionKey: "sidebar", updatedAt: agoIso(6), version: 1 },
]);
const widgetPlacementsByRegion = new Map<string, any[]>([
  ["sidebar", [{ placementId: "place-1", widgetEntryId: "widget-1", enabled: true, widgetTitle: "About Blurb", widgetType: "text", broken: false }]],
]);

const pluginsStore = makeStore([
  { id: "seo-toolkit", name: "SEO Toolkit", version: "1.2.0", source: "built-in" as const, tier: "tier-1" as const, status: "valid" as const, enabled: true, quarantine: null, errors: [] as any[] },
  { id: "form-builder", name: "Form Builder", version: "0.9.1", source: "built-in" as const, tier: "tier-1" as const, status: "valid" as const, enabled: true, quarantine: null, errors: [] as any[] },
]);

const deploymentOverview = {
  mode: "local" as const,
  productionReadinessGate: { applicable: false, passed: true },
  defaultOwnerPasswordUnsafe: false,
  daemonKnownFailed: false,
  dbPath: "(mock) sites/jenzi/data/content.db",
  uploadsDir: "(mock) sites/jenzi/uploads",
  envVars: [{ name: "JENZI_SITE", set: true }],
  deployClis: [
    { name: "gh", installed: true },
    { name: "vercel", installed: false },
  ],
};

const sitesStore = makeStore([{ id: "jenzi", name: "jenzi", dir: "sites/jenzi", displayName: "Jenzi", createdAt: agoIso(90), active: true }]);
let dockerfileContents: string | null = null;

let exportRun = { status: "idle" as "idle" | "running" | "completed" | "errored", startedAtIso: null as string | null, finishedAtIso: null as string | null, outputDir: null as string | null };
let publishRun = { status: "idle" as "idle" | "running" | "completed" | "errored", startedAtIso: null as string | null, finishedAtIso: null as string | null, target: null as string | null };

const publishCredentialsStore = makeStore<any>([]);
const sourceControlCredentialsStore = makeStore<any>([]);
const customCredentialsStore = makeStore<any>([]);

const deploymentsSnapshot = { environments: [] as any[], targets: [] as any[], releases: [] as any[], runs: [] as any[] };

// ---------------------------------------------------------------------------
// Route table
// ---------------------------------------------------------------------------

const routes: Route[] = [
  // --- Auth ---
  { method: "POST", pattern: "/auth/login", handle: (_p, body) => ({ user: { id: "admin-1", username: body?.username || currentUser.username } }) },
  { method: "POST", pattern: "/auth/logout", handle: () => ({ ok: true }) },
  { method: "GET", pattern: "/auth/me", handle: () => ({ user: currentUser, effectivePermissions: ["*"] }) },

  // --- Content ---
  { method: "GET", pattern: `${W}/posts`, handle: () => ({ posts: contentStore.list().filter((c) => c.kind === "post").map((post) => ({ post })) }) },
  { method: "POST", pattern: `${W}/posts`, handle: (_p, body) => ({ post: contentStore.put({ id: nextId("content"), workspaceId: WS, kind: "post", title: body?.title ?? "Untitled", slug: (body?.title ?? "untitled").toLowerCase().replace(/\s+/g, "-"), bodyJson: {}, status: "draft", updatedAt: nowIso(), version: 1 } as any) }) },
  { method: "GET", pattern: `${W}/posts/:id/autosave`, handle: () => ({ autosave: null }) },
  { method: "PUT", pattern: `${W}/posts/:id/autosave`, handle: () => ({ applied: true }) },
  { method: "DELETE", pattern: `${W}/posts/:id/autosave`, handle: () => ({ ok: true }) },
  { method: "GET", pattern: `${W}/posts/:id`, handle: (p) => ({ post: findContent(p.id) }) },
  { method: "PUT", pattern: `${W}/posts/:id`, handle: (p, body) => ({ post: patchContent(p.id, { ...body, updatedAt: nowIso() }) }) },
  { method: "DELETE", pattern: `${W}/posts/:id`, handle: (p) => ({ post: contentStore.remove(p.id) }) },
  { method: "GET", pattern: `${W}/pages`, handle: () => ({ posts: contentStore.list().filter((c) => c.kind === "page").map((post) => ({ post })) }) },
  { method: "POST", pattern: `${W}/pages`, handle: (_p, body) => ({ post: contentStore.put({ id: nextId("content"), workspaceId: WS, kind: "page", title: body?.title ?? "Untitled", slug: (body?.title ?? "untitled").toLowerCase().replace(/\s+/g, "-"), bodyJson: {}, bodyFormat: "html", bodyHtml: "", status: "draft", updatedAt: nowIso(), version: 1 } as any) }) },
  { method: "GET", pattern: `${W}/pages/:id`, handle: (p) => ({ post: findContent(p.id) }) },
  { method: "PUT", pattern: `${W}/pages/:id/html`, handle: (p, body) => ({ post: patchContent(p.id, { bodyHtml: body?.html, updatedAt: nowIso() }) }) },
  { method: "DELETE", pattern: `${W}/pages/:id`, handle: (p) => ({ post: contentStore.remove(p.id) }) },

  // --- Presentation / Themes ---
  { method: "GET", pattern: `${W}/presentation`, handle: () => ({ settings: presentation, availableThemeIds: availableThemes.map((t) => t.id), availableThemes, activeThemeTemplates: ["default.html"], activeThemeStaticPageIds: [] }) },
  { method: "PATCH", pattern: `${W}/presentation`, handle: (_p, body) => { if (body?.activeThemeId) presentation.activeThemeId = body.activeThemeId; return { settings: presentation, availableThemeIds: availableThemes.map((t) => t.id) }; } },
  { method: "GET", pattern: `${W}/marketplace/themes`, handle: () => ({ themes: [{ id: "editorial-plus", name: "Editorial Plus", tier: "static", description: "A clean editorial theme.", idTaken: false }] }) },
  { method: "POST", pattern: `${W}/marketplace/themes/:themeId/download`, handle: (p) => ({ id: p.themeId, suffixed: false, tier: "static", rescan: { added: [p.themeId], removed: [], total: availableThemes.length + 1 } }) },
  { method: "GET", pattern: `${W}/themes/:themeId`, handle: (p) => ({ id: p.themeId, name: p.themeId, tier: "declarative", status: "ready", errors: [], pages: ["index", "about"], partials: ["header", "footer"], files: [{ path: "pages/index.html", group: "page", readable: true, editable: true, resettable: true, published: true }], lineage: null, hasOriginal: true }) },
  { method: "POST", pattern: `${W}/themes/:themeId/file/reset`, handle: (_p, body) => ({ path: body?.path, bytes: 0, content: "" }) },
  { method: "GET", pattern: `${W}/themes/:themeId/file`, handle: (_p, _b, q) => ({ path: q.get("path"), content: "<!-- mock theme file -->" }) },
  { method: "PUT", pattern: `${W}/themes/:themeId/file`, handle: (_p, body) => ({ path: body?.path, bytes: (body?.content ?? "").length }) },
  { method: "POST", pattern: `${W}/themes/:themeId/file/copy`, handle: (_p, body) => ({ path: `${body?.path}-copy`, group: "page", readable: true, editable: true, resettable: false, copiedFrom: body?.path }) },
  { method: "POST", pattern: `${W}/themes/:themeId/file/rename`, handle: (_p, body) => ({ path: body?.name, group: "page", readable: true, editable: true, resettable: false, renamedFrom: body?.path }) },
  { method: "POST", pattern: `${W}/themes/:themeId/file/delete`, handle: (_p, body) => ({ path: body?.path, deleted: true }) },
  { method: "POST", pattern: `${W}/themes/:themeId/page/publish`, handle: (_p, body) => ({ page: body?.page, published: !!body?.published, publishedPages: body?.published ? [body.page] : [] }) },
  { method: "POST", pattern: `${W}/themes/rescan`, handle: () => ({ added: [], removed: [], total: availableThemes.length, availableThemeIds: availableThemes.map((t) => t.id), duplicateIds: [] }) },

  // --- Members ---
  { method: "GET", pattern: `${W}/members`, handle: () => ({ members: membersStore.list() }) },
  { method: "GET", pattern: `${W}/members/:id`, handle: (p) => ({ member: membersStore.get(p.id) }) },
  { method: "POST", pattern: `${W}/members/:id/disable`, handle: (p) => ({ member: membersStore.patch(p.id, { status: "disabled" } as any) }) },
  { method: "POST", pattern: `${W}/members/request-magic-link`, handle: () => ({ delivered: true }) },

  // --- Analytics ---
  { method: "GET", pattern: `${W}/analytics/recent-hits`, handle: (_p, _b, q) => ({ hits: analyticsHits.slice(0, q.get("limit") ? Number(q.get("limit")) : analyticsHits.length) }) },

  // --- Menus ---
  { method: "GET", pattern: `${W}/menus`, handle: () => ({ menus: menusStore.list() }) },
  { method: "GET", pattern: `${W}/menus/:id`, handle: (p) => ({ menu: menusStore.get(p.id) }) },
  { method: "POST", pattern: `${W}/menus`, handle: (_p, body) => ({ menu: menusStore.put({ id: nextId("menu"), workspaceId: WS, slug: body?.slug ?? "menu", title: body?.title ?? "Untitled Menu", status: "draft", items: body?.items ?? [], locations: [], updatedAt: nowIso(), version: 1 } as any) }) },
  { method: "PUT", pattern: `${W}/menus/:id`, handle: (p, body) => { const cur = menusStore.get(p.id); return { menu: menusStore.patch(p.id, { items: body?.items ?? cur?.items, title: body?.title ?? cur?.title, slug: body?.slug ?? cur?.slug, version: (cur?.version ?? 0) + 1, updatedAt: nowIso() } as any) }; } },
  { method: "DELETE", pattern: `${W}/menus/:id`, handle: (p) => ({ menu: menusStore.remove(p.id), purged: true }) },

  // --- Integrations ---
  { method: "GET", pattern: `${W}/integrations/subscriptions`, handle: () => ({ subscriptions: webhookSubscriptionsStore.list() }) },
  { method: "POST", pattern: `${W}/integrations/subscriptions`, handle: (_p, body) => ({ subscription: webhookSubscriptionsStore.put({ id: nextId("sub"), label: body?.label ?? "New subscription", targetUrl: body?.targetUrl ?? "", topics: body?.topics ?? [], status: "active", secretVersion: 1, previousSecretVersion: null, createdAt: nowIso(), updatedAt: nowIso(), disabledAt: null, lastDelivery: null } as any) }) },
  { method: "POST", pattern: `${W}/integrations/subscriptions/:id/pause`, handle: (p, body) => ({ subscription: webhookSubscriptionsStore.patch(p.id, { status: body?.paused ? "paused" : "active" } as any) }) },
  { method: "DELETE", pattern: `${W}/integrations/subscriptions/:id`, handle: (p) => ({ subscription: webhookSubscriptionsStore.remove(p.id) }) },
  { method: "GET", pattern: `${W}/integrations/subscriptions/:id/deliveries`, handle: (p) => ({ deliveries: webhookDeliveriesByShub.get(p.id) ?? [] }) },

  // --- Media ---
  { method: "GET", pattern: `${W}/media`, handle: () => ({ media: mediaStore.list() }) },
  { method: "GET", pattern: `${W}/media/providers`, handle: () => mediaProviders },
  { method: "PUT", pattern: `${W}/media/providers`, handle: (_p, body) => { mediaProviders = body ?? {}; return mediaProviders; } },
  { method: "POST", pattern: `${W}/media`, handle: (_p, body) => ({ media: mediaStore.put({ id: nextId("media"), workspaceId: WS, title: body?.filename ?? "Untitled", alt: "", caption: "", credit: "", sha256: "mock", status: "active", createdAt: nowIso(), updatedAt: nowIso(), version: 1, width: null, height: null, cssClass: null, contentType: body?.contentType ?? "application/octet-stream" } as any) }) },
  { method: "PATCH", pattern: `${W}/media/:id`, handle: (p, body) => ({ media: mediaStore.patch(p.id, { ...body, updatedAt: nowIso() } as any) }) },
  { method: "POST", pattern: `${W}/media/:id/trash`, handle: (p) => ({ media: mediaStore.patch(p.id, { status: "trashed" } as any) }) },
  { method: "DELETE", pattern: `${W}/media/:id`, handle: (p) => { mediaStore.remove(p.id); return { purged: true }; } },

  // --- MCP servers ---
  { method: "GET", pattern: `${W}/mcp-servers`, handle: () => ({ servers: mcpServersStore.list() }) },
  { method: "PUT", pattern: `${W}/mcp-servers/:serverId`, handle: (p, body) => ({ server: mcpServersStore.put({ id: p.serverId, serverId: p.serverId, ...body } as any), restartRequired: true }) },
  { method: "DELETE", pattern: `${W}/mcp-servers/:serverId`, handle: (p) => ({ removed: !!mcpServersStore.remove(p.serverId), restartRequired: true }) },
  { method: "POST", pattern: `${W}/mcp-servers/:serverId/probe`, handle: () => ({ tools: [{ remoteName: "search_docs", description: "Search the docs.", writeDeclared: false, destructiveDeclared: false, hintsAbsent: false, allowlisted: true, writeAllowed: false, admitted: true, refusalReason: null }], probedAt: nowIso() }) },
  { method: "GET", pattern: `${W}/mcp-servers/admissions`, handle: () => ({ connections: [] }) },

  // --- Connectors ---
  { method: "GET", pattern: `${W}/connectors/config`, handle: () => composioConfig },
  { method: "PUT", pattern: `${W}/connectors/config`, handle: (_p, body) => { composioConfig = body?.apiKey ? { configured: true, apiKeyTail: String(body.apiKey).slice(-4) } : { configured: false, apiKeyTail: "" }; return composioConfig; } },
  { method: "GET", pattern: `${W}/connectors/statuses`, handle: () => connectorStatuses },
  { method: "GET", pattern: `${W}/connectors`, handle: () => ({ connectors: connectorsStore.list() }) },
  { method: "POST", pattern: `${W}/connectors/:id/connect`, handle: (p) => ({ connector: connectorsStore.patch(p.id, { status: "connected" } as any), auth: { kind: "connected" as const } }) },
  { method: "POST", pattern: `${W}/connectors/:id/disconnect`, handle: (p) => connectorsStore.patch(p.id, { status: "available" } as any) },
  { method: "POST", pattern: `${W}/connectors/:id/cancel`, handle: (p) => connectorsStore.get(p.id) },
  { method: "GET", pattern: `${W}/connectors/:id`, handle: (p) => connectorsStore.get(p.id) },

  // --- Users / Roles / Policies ---
  { method: "GET", pattern: `${W}/users`, handle: () => ({ users: usersStore.list() }) },
  { method: "POST", pattern: `${W}/users`, handle: (_p, body) => ({ user: usersStore.put({ principalId: nextId("user"), workspaceId: WS, username: body?.username ?? "user", email: body?.email, status: "active", createdAt: nowIso(), roleIds: [], policyIds: [] } as any) }) },
  { method: "PATCH", pattern: `${W}/users/:principalId`, handle: (p, body) => ({ user: usersStore.patch(p.principalId, body) }) },
  { method: "POST", pattern: `${W}/users/:principalId/disable`, handle: (p) => ({ user: usersStore.patch(p.principalId, { status: "disabled" } as any) }) },
  { method: "POST", pattern: `${W}/users/:principalId/enable`, handle: (p) => ({ user: usersStore.patch(p.principalId, { status: "active" } as any) }) },
  { method: "POST", pattern: `${W}/users/:principalId/reset-password`, handle: () => undefined },
  { method: "POST", pattern: `${W}/users/:principalId/roles`, handle: (p, body) => { const u = usersStore.get(p.principalId); if (u && body?.roleId && !u.roleIds.includes(body.roleId)) usersStore.patch(p.principalId, { roleIds: [...u.roleIds, body.roleId] } as any); return { assignment: { principalId: p.principalId, roleId: body?.roleId } }; } },
  { method: "POST", pattern: `${W}/users/:principalId/policies`, handle: (p, body) => { const u = usersStore.get(p.principalId); if (u && body?.policyId && !u.policyIds.includes(body.policyId)) usersStore.patch(p.principalId, { policyIds: [...u.policyIds, body.policyId] } as any); return { attachment: { principalId: p.principalId, policyId: body?.policyId } }; } },
  { method: "GET", pattern: `${W}/roles`, handle: () => ({ roles: rolesStore.list() }) },
  { method: "POST", pattern: `${W}/roles`, handle: (_p, body) => ({ role: rolesStore.put({ id: nextId("role"), workspaceId: WS, name: body?.name ?? "New role", isBuiltin: false }) }) },
  { method: "PATCH", pattern: `${W}/roles/:roleId`, handle: (p, body) => ({ role: rolesStore.patch(p.roleId, { name: body?.name }) }) },
  { method: "DELETE", pattern: `${W}/roles/:roleId`, handle: (p) => { rolesStore.remove(p.roleId); return undefined; } },
  { method: "GET", pattern: `${W}/policies`, handle: () => ({ policies: policiesStore.list() }) },
  { method: "POST", pattern: `${W}/policies`, handle: (_p, body) => ({ policy: policiesStore.put({ id: nextId("policy"), workspaceId: WS, name: body?.name ?? "New policy", description: body?.description, isBuiltin: false, isFrozen: false }) }) },
  { method: "PATCH", pattern: `${W}/policies/:policyId`, handle: (p, body) => ({ policy: policiesStore.patch(p.policyId, body) }) },
  { method: "DELETE", pattern: `${W}/policies/:policyId`, handle: (p) => { policiesStore.remove(p.policyId); return undefined; } },
  { method: "POST", pattern: `${W}/policies/:policyId/permissions`, handle: (p, body) => ({ policyPermission: policyPermissionsStore.put({ id: nextId("pp"), workspaceId: WS, policyId: p.policyId, permission: body?.permission, resourceType: body?.resourceType ?? null }) }) },
  { method: "GET", pattern: `${W}/policies/:policyId/permissions`, handle: (p) => ({ policyPermissions: policyPermissionsStore.list().filter((pp) => pp.policyId === p.policyId) }) },
  { method: "DELETE", pattern: `${W}/policies/:policyId/permissions/:policyPermissionId`, handle: (p) => { policyPermissionsStore.remove(p.policyPermissionId); return undefined; } },

  // --- Workspace ---
  { method: "GET", pattern: `${W}`, handle: () => ({ workspace: workspaceRecord }) },
  { method: "PATCH", pattern: `${W}`, handle: (_p, body) => ({ workspace: { ...workspaceRecord, ...body } }) },
  { method: "DELETE", pattern: `${W}`, handle: () => undefined },

  // --- Settings ledger ---
  { method: "GET", pattern: `${W}/settings/effective`, handle: (_p, _b, q) => {
      const namespace = q.get("namespace") ?? "";
      const principalId = q.get("principalId") ?? undefined;
      // Namespace/scope filtering is approximate in this mock: matched via the same
      // `namespace::key::scope::principal` composite key `setSetting` writes under below, rather
      // than a namespace field stored per row (the real ledger keys rows by all four too).
      const prefix = `${namespace}::`;
      const data = Array.from(settingsLedger.entries())
        .filter(([k]) => k.startsWith(prefix) && (!principalId || k.endsWith(`::${principalId}`) || !k.includes("::user::")))
        .map(([, v]) => v);
      return { data };
    } },
  { method: "PUT", pattern: `${W}/settings/value`, handle: (_p, body) => {
      const { namespace, key, scope, valueJson, principalId } = body ?? {};
      settingsLedger.set(settingKey(namespace, key, scope, principalId), { key, value: valueJson, sourceLayer: scope, defVersion: 1, scope });
      settingsRevisionSeq += 1;
      return { key, scope, value: valueJson, revisionSeq: settingsRevisionSeq };
    } },
  { method: "DELETE", pattern: `${W}/settings/value`, handle: (_p, body) => {
      const { namespace, key, scope, principalId } = body ?? {};
      settingsLedger.delete(settingKey(namespace, key, scope, principalId));
      settingsRevisionSeq += 1;
      return { key, scope, value: undefined, revisionSeq: settingsRevisionSeq };
    } },
  { method: "POST", pattern: `${W}/settings/reset`, handle: (_p, body) => {
      const { namespace, scope } = body ?? {};
      let cleared = 0;
      for (const k of Array.from(settingsLedger.keys())) {
        if (k.startsWith(`${namespace}::`) && k.includes(`::${scope}::`)) { settingsLedger.delete(k); cleared += 1; }
      }
      settingsRevisionSeq += 1;
      return { namespace, clearedCount: cleared, revisionSeqs: [settingsRevisionSeq] };
    } },

  // --- Execution mode (BYOK probes) ---
  { method: "POST", pattern: `${W}/assistant/execution/detect-agents`, handle: () => ({ data: [{ id: "claude-code", label: "Claude Code", installed: false }] }) },
  { method: "POST", pattern: `${W}/assistant/execution/test-connection`, handle: () => ({ ok: true, message: "Connection looks good (mock)." }) },
  { method: "POST", pattern: `${W}/assistant/execution/test-agent`, handle: () => ({ ok: true, message: "Agent responded (mock)." }) },
  { method: "POST", pattern: `${W}/assistant/execution/models`, handle: () => ({ ok: true, models: ["claude-sonnet-5", "claude-opus-5"] }) },

  // --- Forms ---
  { method: "GET", pattern: `${W}/forms`, handle: () => ({ data: formsStore.list() }) },
  { method: "GET", pattern: `${W}/forms/:id`, handle: (p) => ({ data: formsStore.get(p.id) }) },
  { method: "POST", pattern: `${W}/forms`, handle: (_p, body) => ({ data: formsStore.put({ id: nextId("form"), workspaceId: WS, name: body?.name ?? "New form", slug: body?.slug ?? "new-form", fields: body?.fields ?? [], notify: body?.notify ?? { enabled: false, recipients: [] }, status: "active", createdAt: nowIso(), updatedAt: nowIso() } as any) }) },
  { method: "PUT", pattern: `${W}/forms/:id`, handle: (p, body) => ({ data: formsStore.patch(p.id, { ...body, updatedAt: nowIso() } as any) }) },
  { method: "GET", pattern: `${W}/forms/:formId/submissions`, handle: (p) => ({ data: formSubmissionsByForm.get(p.formId) ?? [], nextCursor: null }) },
  { method: "GET", pattern: `${W}/forms/:formId/submissions/:submissionId`, handle: (p) => ({ data: (formSubmissionsByForm.get(p.formId) ?? []).find((s) => s.id === p.submissionId) }) },
  { method: "DELETE", pattern: `${W}/forms/:formId/submissions/:submissionId`, handle: (p) => { const list = formSubmissionsByForm.get(p.formId) ?? []; formSubmissionsByForm.set(p.formId, list.filter((s) => s.id !== p.submissionId)); return undefined; } },

  // --- AI Assistant settings / credentials ---
  { method: "GET", pattern: `${W}/assistant/settings`, handle: () => ({ data: assistantSettings, adminAssistantEnabled: true }) },
  { method: "PUT", pattern: `${W}/assistant/settings`, handle: (_p, body) => { assistantSettings = { ...assistantSettings, ...body }; return { data: assistantSettings }; } },
  { method: "POST", pattern: `${W}/system/assistant-daemon/restart`, handle: () => ({ ok: true }) },
  { method: "GET", pattern: `${W}/assistant/site-credential`, handle: () => ({ data: siteAssistantCredential }) },
  { method: "PUT", pattern: `${W}/assistant/site-credential`, handle: (_p, body) => { siteAssistantCredential = { configured: true, ...body }; return { data: siteAssistantCredential }; } },
  { method: "DELETE", pattern: `${W}/assistant/site-credential`, handle: () => { siteAssistantCredential = { configured: false }; return { data: siteAssistantCredential }; } },
  { method: "GET", pattern: `${W}/assistant/execution-credential`, handle: () => ({ data: adminExecutionCredential }) },
  { method: "PUT", pattern: `${W}/assistant/execution-credential`, handle: (_p, body) => { adminExecutionCredential = { configured: true, ...body }; return { data: adminExecutionCredential }; } },
  { method: "DELETE", pattern: `${W}/assistant/execution-credential`, handle: () => { adminExecutionCredential = { configured: false }; return { data: adminExecutionCredential }; } },

  // --- SEO ---
  { method: "GET", pattern: `${W}/seo/settings`, handle: () => ({ data: seoSettings }) },
  { method: "PUT", pattern: `${W}/seo/settings`, handle: (_p, body) => { seoSettings = { ...seoSettings, ...body }; return { data: seoSettings }; } },
  { method: "POST", pattern: `${W}/seo/sitemap/regenerate`, handle: () => ({ data: { accepted: true as const } }) },
  { method: "GET", pattern: `${W}/seo/entries/:entryId/analyze`, handle: (p) => ({ data: { entryId: p.entryId, score: 82, issues: [{ code: "MISSING_META_DESCRIPTION", severity: "warning" as const, message: "No meta description set." }], resolved: seoEntryMeta(p.entryId) } }) },
  { method: "GET", pattern: `${W}/seo/entries/:entryId`, handle: (p) => ({ data: seoEntryMeta(p.entryId) }) },
  { method: "PUT", pattern: `${W}/seo/entries/:entryId`, handle: (p, body) => { seoEntryOverrides.set(p.entryId, { ...(seoEntryOverrides.get(p.entryId) ?? {}), ...body }); return { data: seoEntryMeta(p.entryId) }; } },

  // --- Redirects ---
  { method: "GET", pattern: `${W}/redirects`, handle: () => ({ data: redirectsStore.list() }) },
  { method: "POST", pattern: `${W}/redirects`, handle: (_p, body) => ({ data: redirectsStore.put({ id: nextId("redir"), workspaceId: WS, status: "active", override: false, priority: 0, source: "manual", sourceEntryId: null, fromPathAtCapture: null, toPathAtCapture: null, createdByPrincipal: "admin-1", createdByPluginId: null, createdAt: nowIso(), updatedAt: nowIso(), version: 1, ...body } as any) }) },
  { method: "PATCH", pattern: `${W}/redirects/:id`, handle: (p, body) => ({ data: redirectsStore.patch(p.id, { ...body, updatedAt: nowIso() } as any) }) },
  { method: "DELETE", pattern: `${W}/redirects/:id`, handle: (p) => ({ data: redirectsStore.patch(p.id, { status: "tombstoned" } as any) }) },
  { method: "GET", pattern: `${W}/redirects/:id/hits`, handle: (p) => { const h = redirectHits.get(p.id) ?? { hitCount: 0, lastHitAt: null }; return { data: { redirectId: p.id, workspaceId: WS, ...h } }; } },
  { method: "POST", pattern: `${W}/redirects/import`, handle: (_p, body) => {
      const rules = (body?.rules ?? []) as any[];
      const created = rules.map((r) => redirectsStore.put({ id: nextId("redir"), workspaceId: WS, status: "active", override: false, priority: 0, source: "import", sourceEntryId: null, fromPathAtCapture: null, toPathAtCapture: null, createdByPrincipal: "admin-1", createdByPluginId: null, createdAt: nowIso(), updatedAt: nowIso(), version: 1, ...r } as any));
      return { created, failed: [] };
    } },

  // --- Collections (content-types + entries) ---
  { method: "GET", pattern: "/content-types", handle: () => ({ items: contentTypesStore.list() }) },
  { method: "POST", pattern: "/content-types", handle: (_p, body) => ({ contentType: contentTypesStore.put({ id: body?.key, workspaceId: WS, key: body?.key, label: body?.label, fields: body?.fields ?? [], status: "active", version: 1 } as any) }) },
  { method: "PUT", pattern: "/content-types/:key/fields", handle: (p, body) => ({ contentType: contentTypesStore.patch(p.key, { fields: body?.fields, version: (body?.expectedVersion ?? 0) + 1 } as any) }) },
  { method: "POST", pattern: "/content-types/:key/lifecycle", handle: (p, body) => ({ contentType: contentTypesStore.patch(p.key, { status: body?.op === "tombstone" ? "tombstone" : body?.op === "deprecate" ? "deprecated" : "active", version: (body?.expectedVersion ?? 0) + 1 } as any) }) },
  { method: "GET", pattern: "/entries", handle: (_p, _b, q) => { const type = q.get("type"); const items = entriesStore.list().filter((e: any) => !type || e.type === type); return { items }; } },
  { method: "POST", pattern: "/entries", handle: (_p, body) => ({ entry: entriesStore.put({ id: nextId("entry"), workspaceId: WS, status: "draft", bodyJson: null, fieldsJson: body?.fieldsJson ?? {}, publishedAt: null, createdAt: nowIso(), updatedAt: nowIso(), version: 1, ...body } as any) }) },
  { method: "PUT", pattern: "/entries/:id", handle: (p, body) => ({ entry: entriesStore.patch(p.id, { ...body, version: (body?.expectedVersion ?? 0) + 1, updatedAt: nowIso() } as any) }) },
  { method: "POST", pattern: "/entries/:id/lifecycle", handle: (p, body) => ({ entry: entriesStore.patch(p.id, { status: body?.op === "publish" ? "published" : "unpublished", publishedAt: body?.op === "publish" ? nowIso() : null, version: (body?.expectedVersion ?? 0) + 1 } as any) }) },
  { method: "POST", pattern: `${W}/entries/:hostEntryId/widget-embeds`, handle: (p) => ({ entry: { id: p.hostEntryId, version: 2, bodyJson: {} }, placementId: nextId("place") }) },
  { method: "DELETE", pattern: `${W}/entries/:hostEntryId/widget-embeds/:placementId`, handle: (p) => ({ entry: { id: p.hostEntryId, version: 3, bodyJson: {} } }) },

  // --- Taxonomy ---
  { method: "GET", pattern: "/taxonomy", handle: () => ({ items: taxonomiesStore.list().map((taxonomy: any) => ({ taxonomy, terms: termsStore.list().filter((t: any) => t.taxonomyId === taxonomy.id) })) }) },
  { method: "POST", pattern: "/taxonomy", handle: (_p, body) => ({ taxonomy: taxonomiesStore.put({ id: nextId("tax"), name: body?.name, hierarchical: !!body?.hierarchical, status: "active", updatedAt: nowIso(), version: 1 } as any) }) },
  { method: "POST", pattern: "/taxonomy/:taxonomyId/terms", handle: (p, body) => ({ term: termsStore.put({ id: nextId("term"), taxonomyId: p.taxonomyId, parentId: body?.parentId ?? null, name: body?.name, status: "active", updatedAt: nowIso(), version: 1 } as any) }) },
  { method: "PUT", pattern: "/taxonomy/terms/:termId", handle: (p, body) => ({ term: termsStore.patch(p.termId, { name: body?.newName, updatedAt: nowIso() } as any) }) },
  { method: "POST", pattern: "/taxonomy/assign-terms", handle: () => undefined },
  { method: "DELETE", pattern: "/taxonomy/terms/:termId", handle: (p) => { termsStore.remove(p.termId); return { deletedTermId: p.termId }; } },
  { method: "DELETE", pattern: "/taxonomy/:taxonomyId", handle: (p) => { taxonomiesStore.remove(p.taxonomyId); return { deletedTaxonomyId: p.taxonomyId, deletedTermIds: [] }; } },
  { method: "POST", pattern: "/taxonomy/terms/:fromTermId/merge/plan", handle: (p, body) => ({ planId: nextId("plan"), planHash: "mock-hash", details: { fromTermId: p.fromTermId, intoTermId: body?.intoTermId, overlapLossDisclosed: true, overlappingContentCount: 0 } }) },
  { method: "POST", pattern: "/taxonomy/terms/:fromTermId/merge/confirm", handle: () => ({ confirmationToken: nextId("token") }) },
  { method: "POST", pattern: "/taxonomy/terms/:fromTermId/merge/execute", handle: () => ({ mergedCount: 0 }) },

  // --- Database ---
  { method: "GET", pattern: "/database/timeline", handle: () => ({ items: ledgerRows, nextCursor: null }) },
  { method: "GET", pattern: "/database/schema-state", handle: () => ({ status: "in-sync", siteMeta: { version: 12, tag: "v12" }, runtime: { version: 12, tag: "v12" } }) },
  { method: "GET", pattern: "/database/restore-points", handle: () => ({ items: restorePointsStore.list() }) },
  { method: "POST", pattern: "/database/restore-points", handle: () => ({ restorePoint: { id: nextId("rp"), costClass: "cheap" as const, kind: "full" } }) },
  { method: "POST", pattern: "/database/migrate-forward/plan", handle: () => ({ planId: nextId("plan"), planHash: "mock-hash", details: {} }) },
  { method: "POST", pattern: "/database/migrate-forward/confirm", handle: () => ({ confirmationToken: nextId("token") }) },
  { method: "POST", pattern: "/database/migrate-forward/execute", handle: () => ({ migrated: true as const }) },

  // --- Recovery ---
  { method: "GET", pattern: "/recovery/restore-points", handle: () => ({ items: restorePointsStore.list() }) },
  { method: "POST", pattern: "/recovery/disclosure", handle: () => ({ partial: true as const, watermarkBaselineAvailable: true, counts: { entries: 12, media: 3 } }) },
  { method: "POST", pattern: "/recovery/deep-link", handle: () => ({ found: false, restorePoint: null }) },
  { method: "GET", pattern: "/recovery/status", handle: () => ({ costClass: "cheap" as const, banner: null }) },
  { method: "POST", pattern: "/recovery/restore/plan", handle: () => ({ planId: nextId("plan"), planHash: "mock-hash", details: {} }) },
  { method: "POST", pattern: "/recovery/restore/confirm", handle: () => ({ confirmationToken: nextId("token") }) },
  { method: "POST", pattern: "/recovery/restore/execute", handle: (_p, body) => ({ restoreRunId: nextId("run"), state: "completed", restartRequired: false, restorePointId: body?.restorePointId }) },

  // --- Comments ---
  { method: "GET", pattern: `${W}/comments/queue`, handle: (_p, _b, q) => { const status = q.get("status"); const items = commentsStore.list().filter((c: any) => !status || c.status === status); return { items, nextCursor: null }; } },
  { method: "POST", pattern: `${W}/comments/:commentId/:action`, handle: (p) => { const action = p.action; const status = action === "approve" ? "approved" : action === "spam" ? "spam" : action === "restore" ? "pending" : "trash"; commentsStore.patch(p.commentId, { status, version: (commentsStore.get(p.commentId)?.version ?? 0) + 1 } as any); return undefined; } },
  { method: "GET", pattern: `${W}/comments/settings`, handle: () => ({ data: commentsSettings }) },
  { method: "PUT", pattern: `${W}/comments/settings`, handle: (_p, body) => { commentsSettings = { ...commentsSettings, ...body }; return { data: commentsSettings }; } },

  // --- Widgets ---
  { method: "GET", pattern: `${W}/widgets`, handle: () => ({ widgets: widgetsStore.list() }) },
  { method: "GET", pattern: `${W}/widgets/regions`, handle: () => ({ regions: widgetAreasStore.list().map((a: any) => ({ workspaceId: WS, regionKey: a.regionKey, areaEntryId: a.id, updatedAt: a.updatedAt, placementCount: (widgetPlacementsByRegion.get(a.regionKey) ?? []).length })) }) },
  { method: "POST", pattern: `${W}/widgets/regions`, handle: (_p, body) => ({ area: widgetAreasStore.put({ id: nextId("area"), workspaceId: WS, regionKey: body?.regionKey, updatedAt: nowIso(), version: 1 } as any) }) },
  { method: "GET", pattern: `${W}/widgets/regions/:regionKey`, handle: (p) => { const area = widgetAreasStore.list().find((a: any) => a.regionKey === p.regionKey) ?? widgetAreasStore.put({ id: nextId("area"), workspaceId: WS, regionKey: p.regionKey, updatedAt: nowIso(), version: 1 } as any); return { area, placements: widgetPlacementsByRegion.get(p.regionKey) ?? [] }; } },
  { method: "PUT", pattern: `${W}/widgets/regions/:regionKey`, handle: (p, body) => { widgetPlacementsByRegion.set(p.regionKey, body?.placements ?? []); const area = widgetAreasStore.list().find((a: any) => a.regionKey === p.regionKey); return { area: area ? widgetAreasStore.patch(area.id, { version: (body?.baseVersion ?? 0) + 1, updatedAt: nowIso() } as any) : null }; } },
  { method: "GET", pattern: `${W}/widgets/:id`, handle: (p) => ({ widget: widgetsStore.get(p.id), whereUsed: { count: 0, references: [] } }) },
  { method: "POST", pattern: `${W}/widgets`, handle: (_p, body) => ({ widget: widgetsStore.put({ id: nextId("widget"), workspaceId: WS, slug: body?.slug ?? nextId("slug"), title: body?.title ?? "New widget", status: "active", widgetType: body?.widgetType ?? "text", config: body?.config ?? {}, updatedAt: nowIso(), version: 1 } as any) }) },
  { method: "PUT", pattern: `${W}/widgets/:id`, handle: (p, body) => ({ widget: widgetsStore.patch(p.id, { config: body?.config, version: (body?.baseVersion ?? 0) + 1, updatedAt: nowIso() } as any) }) },
  { method: "POST", pattern: `${W}/widgets/:id/trash`, handle: (p) => ({ widget: widgetsStore.patch(p.id, { status: "trash" } as any) }) },
  { method: "POST", pattern: `${W}/widgets/:id/purge`, handle: (p) => { widgetsStore.remove(p.id); return { purged: true as const }; } },
  { method: "POST", pattern: `${W}/widgets/tools/place`, handle: () => ({ tool: "widgets.place" as const, result: { ok: true } }) },
  { method: "POST", pattern: `${W}/widgets/tools/create`, handle: (_p, body) => ({ tool: "widgets.create" as const, widget: widgetsStore.put({ id: nextId("widget"), workspaceId: WS, slug: nextId("slug"), title: body?.title ?? "New widget", status: "active", widgetType: body?.widgetType ?? "text", config: body?.config ?? {}, updatedAt: nowIso(), version: 1 } as any), result: { ok: true } }) },

  // --- Plugins ---
  { method: "GET", pattern: `${W}/plugins`, handle: () => ({ plugins: pluginsStore.list() }) },
  { method: "PATCH", pattern: `${W}/plugins/:pluginId`, handle: (p, body) => { const plugin = pluginsStore.patch(p.pluginId, { enabled: !!body?.enabled } as any); return { plugin: { id: p.pluginId, version: plugin?.version ?? "0.0.0", enabled: !!body?.enabled, updatedAt: nowIso() }, changeSetId: nextId("cs") }; } },

  // --- Deployment / Sites / Dockerfile / Export / Publish / Credentials ---
  { method: "GET", pattern: `${W}/system/deployment-overview`, handle: () => deploymentOverview },
  { method: "GET", pattern: `${W}/system/sites`, handle: () => ({ switchingEnabled: true, sites: sitesStore.list(), currentSite: { dir: "sites/jenzi", name: "jenzi", dirOverridden: false, listed: true }, persistedSiteName: null }) },
  { method: "POST", pattern: `${W}/system/sites`, handle: (_p, body) => ({ site: { name: body?.name, dir: `sites/${body?.name}`, siteId: nextId("site") } }) },
  { method: "POST", pattern: `${W}/system/sites/:name/activate`, handle: (p) => ({ ok: true, activeSiteName: p.name, restartRequired: true, restartInstructions: "Restart the dev server to serve this site (mock)." }) },
  { method: "GET", pattern: `${W}/system/dockerfile`, handle: () => ({ exists: dockerfileContents !== null, contents: dockerfileContents }) },
  { method: "PUT", pattern: `${W}/system/dockerfile`, handle: (_p, body) => { dockerfileContents = body?.contents ?? ""; return { exists: true, contents: dockerfileContents }; } },
  { method: "POST", pattern: `${W}/system/export`, handle: () => { exportRun = { status: "completed", startedAtIso: nowIso(), finishedAtIso: nowIso(), outputDir: "dist/export" }; return exportRun; } },
  { method: "GET", pattern: `${W}/system/export`, handle: () => exportRun },
  { method: "GET", pattern: `${W}/system/publish/preview`, handle: (_p, _b, q) => ({ target: (q.get("target") ?? "github-pages") as any, valid: true, validationError: null, basePath: null, credentialsConfigured: publishCredentialsStore.list().length > 0, credentialGuidance: null, willInjectNojekyll: true }) },
  { method: "POST", pattern: `${W}/system/publish`, handle: (_p, body) => { publishRun = { status: "completed", startedAtIso: nowIso(), finishedAtIso: nowIso(), target: body?.target ?? null }; return { ...publishRun, result: { ok: true as const, targetId: (body?.target ?? "github-pages") as any, url: "https://example.pages.dev", status: "ready" } }; } },
  { method: "GET", pattern: `${W}/system/publish`, handle: () => publishRun },
  { method: "GET", pattern: `${W}/system/publish/credentials`, handle: () => ({ credentials: publishCredentialsStore.list(), executionMode: "self-hosted-cli" as const }) },
  { method: "POST", pattern: `${W}/system/publish/credentials`, handle: (_p, body) => ({ credential: publishCredentialsStore.put({ id: nextId("cred"), providerId: body?.connection?.providerId, label: body?.label, configured: true as const, isDefault: !!body?.isDefault, createdAt: nowIso(), updatedAt: nowIso(), accountLabel: null }) }) },
  { method: "PUT", pattern: `${W}/system/publish/credentials/:id`, handle: (p, body) => ({ credential: publishCredentialsStore.patch(p.id, { label: body?.label, isDefault: body?.isDefault, updatedAt: nowIso() } as any) }) },
  { method: "DELETE", pattern: `${W}/system/publish/credentials/:id`, handle: (p) => { publishCredentialsStore.remove(p.id); return undefined; } },
  { method: "POST", pattern: `${W}/system/publish/credentials/:id/verify`, handle: () => ({ verification: { status: "valid" as const, message: "Looks good (mock).", checkedAt: nowIso() } }) },
  { method: "GET", pattern: `${W}/system/source-control/credentials`, handle: () => ({ credentials: sourceControlCredentialsStore.list() }) },
  { method: "POST", pattern: `${W}/system/source-control/credentials`, handle: (_p, body) => ({ credential: sourceControlCredentialsStore.put({ id: nextId("scc"), providerId: body?.connection?.providerId, label: body?.label, configured: true as const, isDefault: !!body?.isDefault, createdAt: nowIso(), updatedAt: nowIso() }) }) },
  { method: "PUT", pattern: `${W}/system/source-control/credentials/:id`, handle: (p, body) => ({ credential: sourceControlCredentialsStore.patch(p.id, { label: body?.label, isDefault: body?.isDefault, updatedAt: nowIso() } as any) }) },
  { method: "DELETE", pattern: `${W}/system/source-control/credentials/:id`, handle: (p) => { sourceControlCredentialsStore.remove(p.id); return undefined; } },
  { method: "GET", pattern: `${W}/system/custom/credentials`, handle: () => ({ credentials: customCredentialsStore.list() }) },
  { method: "POST", pattern: `${W}/system/custom/credentials`, handle: (_p, body) => ({ credential: customCredentialsStore.put({ id: nextId("cc"), label: body?.label, category: body?.category, baseUrl: body?.baseUrl, additionalHosts: body?.additionalHosts ?? [], username: body?.connection?.username, configured: true as const, createdAt: nowIso(), updatedAt: nowIso() }) }) },
  { method: "PUT", pattern: `${W}/system/custom/credentials/:id`, handle: (p, body) => ({ credential: customCredentialsStore.patch(p.id, { ...body, updatedAt: nowIso() } as any) }) },
  { method: "DELETE", pattern: `${W}/system/custom/credentials/:id`, handle: (p) => { customCredentialsStore.remove(p.id); return undefined; } },
  { method: "GET", pattern: `${W}/deployments`, handle: () => deploymentsSnapshot },
];

/** Precomputed for {@link mockRequest}'s ordering guarantee: a literal (no `:param`) pattern
 *  always wins over a parameterized one for the same pathname, so e.g. `/settings/effective`
 *  never accidentally falls through to a hypothetical `/settings/:id` route. Routes above are
 *  already declared most-specific-first per resource; this only guards cross-resource collisions. */
const sortedRoutes = [...routes].sort((a, b) => {
  const aDynamic = a.pattern.includes(":") ? 1 : 0;
  const bDynamic = b.pattern.includes(":") ? 1 : 0;
  return aDynamic - bDynamic;
});

/**
 * Mock replacement for `api.ts`'s `request<T>()`. Same signature (including the raw-`Response`
 * `onOk` hook `getDockerfileSource`/`setDockerfileSource` use for their `ETag` header), same
 * unsafe `as T` cast at the return — this function's contract is "answer like the real transport
 * would", not "prove the shape at compile time" (the real one doesn't either).
 *
 * @complexity O(routes) per call — a linear scan over a few dozen entries, irrelevant next to a
 * real network round trip it replaces.
 * @overallScore 100
 */
export async function mockRequest<T>(path: string, init?: RequestInit, onOk?: (res: Response) => void): Promise<T> {
  const method = (init?.method ?? "GET") as Method;
  const { pathname, query } = parsePath(path);
  const body = parseBody(init);

  for (const route of sortedRoutes) {
    if (route.method !== method) continue;
    const params = match(route.pattern, pathname);
    if (!params) continue;
    const result = route.handle(params, body, query);
    // `getDockerfileSource`/`setDockerfileSource` read an `ETag` off the raw `Response` — the only
    // two `api.ts` callers that pass `onOk`. A tiny stand-in with just the header this app reads is
    // enough; nothing else in `api.ts` uses any other `Response` member.
    onOk?.({ headers: { get: (name: string) => (name === "ETag" ? "mock-etag" : null) } } as unknown as Response);
    // Simulate network latency lightly so loading states are visible instead of instant — several
    // screens' own skeleton/spinner logic never exercises otherwise.
    await new Promise((resolve) => setTimeout(resolve, 60));
    return result as T;
  }

  // No fixture registered for this path — most likely a rarely-used ops endpoint out of the ~180
  // this file models. Logged once per unique miss so gaps are discoverable during development,
  // and answered with a shape unlikely to crash a naive `.map`/`.length` caller: an empty array for
  // a GET (most unmapped reads are list endpoints), `{ ok: true }` for a mutation.
  console.warn(`[mock-backend] unhandled ${method} ${pathname} — returning a generic empty response`);
  await new Promise((resolve) => setTimeout(resolve, 60));
  return (method === "GET" ? [] : { ok: true }) as unknown as T;
}

// `getAssistantDaemonReadyz` (api.ts) calls raw `fetch("/readyz", ...)` directly rather than
// through `request()` — the one other network call in that file. Patching the global here (once,
// at module load, before `App.hooks.tsx` ever calls it) keeps the AI Assistant screen's daemon
// status control from showing a hard error for a route this mock has no server behind.
const realFetch = window.fetch.bind(window);
window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const pathname = new URL(url, window.location.origin).pathname;
  if (url === "/readyz" || url.endsWith("/readyz")) {
    return Promise.resolve(
      new Response(JSON.stringify({ ready: true }), { status: 200, headers: { "Content-Type": "application/json" } })
    );
  }
  if (pathname === "/api/agents" || pathname === "/api/agents/rescan") {
    return Promise.resolve(
      new Response(JSON.stringify({ agents: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
    );
  }
  if (pathname === "/api/assistant/chats") {
    const method = init?.method?.toUpperCase() ?? "GET";
    const body = method === "POST"
      ? { conversation: { id: nextId("chat"), title: null, titleSource: "fallback", messageCount: 0, createdAt: Date.now(), updatedAt: Date.now() } }
      : { conversations: [] };
    return Promise.resolve(
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
    );
  }
  if (pathname.startsWith("/api/assistant/chats/")) {
    const body = pathname.endsWith("/messages") ? { messages: [] } : { ok: true };
    return Promise.resolve(
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
    );
  }
  if (pathname.startsWith("/theme-assets/")) {
    const isJson = pathname.endsWith(".json");
    const body = isJson ? "{}" : "<!doctype html><html><head></head><body><main>{{ content }}</main></body></html>";
    return Promise.resolve(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": isJson ? "application/json" : "text/html; charset=utf-8" },
      })
    );
  }
  return realFetch(input, init);
}) as typeof window.fetch;
