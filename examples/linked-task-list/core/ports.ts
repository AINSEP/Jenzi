// core/ is shared by the web and phone faces, so it never names a platform global or package.
// Each face implements them in its own src/adapters.ts and passes them in. The starter uses HttpClient;
// add a face adapter for storage or navigation when the app needs one.

/** An injected fetch-like client. The face owns the platform fetch and the timeout. */
export type HttpResponse = { ok: boolean; status: number; json: () => Promise<unknown> };
export type HttpClient = (url: string, init: {
  method: 'GET' | 'POST'; headers?: Readonly<Record<string, string>>; body?: string; timeoutMs: number;
}) => Promise<HttpResponse>;

/** Async key-value storage: browser storage on the web, a native store on the phone. */
export type KeyValueStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

/** Where the app should go, by intent. Each face maps an intent to its own router or screen. */
export type BoardIntent = { screen: 'board' } | { screen: 'boardItem'; itemId: string };
export type AppIntent = BoardIntent;

/** Intent-level navigation. The face owns URLs, history, the back button and resume. */
export type Navigator = {
  navigate(intent: AppIntent): void;
  replace(intent: AppIntent): void;
  back(): void;
  current(): AppIntent | null;
  subscribe(listener: (intent: AppIntent) => void): () => void;
};

/** Typed field errors shared by the form and the trusted host. */
export type BoardFieldErrors = Readonly<Partial<Record<'title', string>>>;

/** What one idempotent Board submit can return. Transport failures reject; outcomes resolve. */
export type BoardSubmitResult =
  | { status: 'committed'; itemId: string; revision: number }
  | { status: 'invalid'; fields: BoardFieldErrors; formError?: string }
  | { status: 'denied'; reason: 'forbidden' | 'not-found' }
  | { status: 'conflict'; message: string };

/** The narrow Board host port: one submit per caller-held request key, so a retry can replay it. */
export type BoardHostPort = {
  submit(input: { key: string; title: string }): Promise<BoardSubmitResult>;
};
