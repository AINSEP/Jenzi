// core/ is shared by the web and phone faces, so it never names a platform global or package.
// Each face implements them in its own src/adapters.ts and passes them in. The starter uses HttpClient;
// add a face adapter for storage or navigation when the app needs one.

/** An injected fetch-like client. The face owns the platform fetch and the timeout. */
export type HttpResponse = { ok: boolean; status: number; json: () => Promise<unknown> };
export type HttpClient = (input: {
  url: string;
  method: 'GET' | 'POST'; headers?: Readonly<Record<string, string>>; body?: string; timeoutMs: number;
}) => Promise<HttpResponse>;

/** Async key-value storage: browser storage on the web, a native store on the phone. */
export type KeyValueStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

/** Where the app should go, by intent. Each face maps an intent to its own router or screen. */
export type AppIntent = { screen: 'board' };
export type Navigator = { navigate(intent: AppIntent): void; back(): void };
