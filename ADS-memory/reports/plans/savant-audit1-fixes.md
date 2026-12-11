# Savant audit request 1: four real error-handling fixes (2026-12-11)

Leads, not proof: confirm each at the current code.

## 1. Errors made generic or recorded twice

### 1.1 Observability UI discards the server’s error, code and incident id
`apps/shell/src/composition/slices/observability.tsx:9`

**Bug:** The request helper throws a fixed `ApiError` for every non-OK response and never reads the JSON refusal, so a typed 4xx/5xx message, its `code`, and any `errorId` are replaced by generic copy.

**Why it matters:** The owner cannot tell a bad workspace id from a permission refusal or a real incident, and has no reference to report.

```diff
--- a/apps/shell/src/composition/slices/observability.tsx
+++ b/apps/shell/src/composition/slices/observability.tsx
@@
-  async request<T>({ path }: { path: string }, options?: { init?: RequestInit }) {
-    const response = await fetch('/api/admin/v1' + path, options?.init);
-    if (!response.ok) throw new ApiError('Jenzi could not read local observability. Try refreshing.', response.status);
-    return await response.json() as T;
-  },
+  async request<T>({ path }: { path: string }, options?: { init?: RequestInit }) {
+    const response = await fetch('/api/admin/v1' + path, options?.init);
+    const body: unknown = await response.json().catch(() => null);
+    if (!response.ok) {
+      const refusal = body && typeof body === 'object' ? body as Record<string, unknown> : {};
+      throw new ApiError(typeof refusal.error === 'string' ? refusal.error : 'Jenzi could not read local observability. Try refreshing.',
+        response.status, typeof refusal.code === 'string' ? refusal.code : undefined,
+        typeof refusal.errorId === 'string' ? refusal.errorId : undefined);
+    }
+    return body as T;
+  },
```

### 1.2 App Admin UI replaces non-400 refusals with generic copy
`features/app-backend/src/react/hooks.ts:19`

**Bug:** `send` preserves the server message only for HTTP 400. A 403, 409 or 422 refusal becomes “App Admin could not finish the request.” and its code is lost.

**Why it matters:** For example, setting up an owner when one already exists is a 409; the owner sees a generic failure instead of “This app already has an owner.”

```diff
--- a/features/app-backend/src/react/hooks.ts
+++ b/features/app-backend/src/react/hooks.ts
@@
-    throw new Error(response.status === 400 && typeof refusal?.error === 'string' ? refusal.error : 'App Admin could not finish the request.');
+    throw new AdminRequestError(typeof refusal?.error === 'string' ? refusal.error : 'App Admin could not finish the request.',
+      response.status, typeof refusal?.code === 'string' ? refusal.code : undefined,
+      typeof refusal?.errorId === 'string' ? refusal.errorId : undefined);
@@
 class OwnerSignInRequired extends Error {
   constructor() { super('Invalid username or password.'); }
 }
+
+class AdminRequestError extends Error {
+  constructor(message: string, readonly status: number, readonly code?: string, readonly errorId?: string) { super(message); }
+}
```

### 1.3 App Admin server catch records the failure but returns a 500 without an id
`apps/shell/server/composition/slices/app-backend.ts:108`

**Bug:** The outer catch records the error and then answers with fixed 500 text. It does not return the incident id, and a route-layer report can be recorded again here.

**Why it matters:** A 5xx from App Admin gives the owner no reference to report, and the same failure may be recorded twice.

```diff
--- a/apps/shell/server/composition/slices/app-backend.ts
+++ b/apps/shell/server/composition/slices/app-backend.ts
@@
-import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
+import { NOOP_OPERATION_TRACKER, type ErrorReporter } from '@jini-ai/core/errors/reporter';
@@
-      } catch (error) {
-        reporter.record({ error, step: 'Handle private app Admin', operation: 'jenzi.app-backend' });
-        if (out.headersSent) out.destroy();
-        else await answer(500, 'App Admin could not finish the request.');
-      }
+      } catch (error) {
+        const failed = reporter.describe({ error, step: 'Handle private app Admin', scope: 'shell',
+          operation: 'jenzi.app-backend', tracker: NOOP_OPERATION_TRACKER,
+          fallback: { message: 'App Admin could not finish the request.', action: 'Try the request again.' },
+        }, { audience: 'signed-in' });
+        const errorId = failed.receipt?.errorId;
+        if (out.headersSent) out.destroy();
+        else await sendWebResponse({ res: out, response: jsonResponse({ status: 500,
+          body: { error: 'App Admin could not finish the request.' + (errorId ? ` Reference: ${errorId}.` : ''), errorId } }) });
+      }
```

## 2. Props and options dropped between layers

### 2.1 Conversation list wrapper drops its `hooks` prop
`features/chat/src/react/kit.tsx:15`

**Bug:** The wrapper accepts `hooks`, renames it to `_hooks`, and always passes `defaultConversationListHooks` to the real `ConversationList`.

**Why it matters:** Host-specific conversation-list behavior is silently replaced by defaults, so the dock can show the wrong list behavior even though the caller supplied hooks.

```diff
--- a/features/chat/src/react/kit.tsx
+++ b/features/chat/src/react/kit.tsx
@@
-    ConversationList: ({ hooks: _hooks, ...props }: KitConversationListProps) =>
-      <ConversationList {...props} hooks={defaultConversationListHooks} />,
+    ConversationList: ({ hooks, ...props }: KitConversationListProps) =>
+      <ConversationList {...props} hooks={hooks ?? defaultConversationListHooks} />,
```

